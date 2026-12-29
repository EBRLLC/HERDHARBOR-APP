"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const StateStore = require("../herdharbor-state-store-v1.8.4.js");
const Normalizer = require("../cloud-state-normalizer-v1.8.3.js");
const Baseline = require("../cloud-record-baseline-v1.8.4.js");
const Worker = require("../cloud-record-outbox-worker-v1.8.4.js");
const AccountBoundary = require("../account-boundary-core-v1.8.4.js");

const OWNER_KEY = "herdharbor_active_user_v1";
const STATE_KEY = "herdharbor_pre_alpha_v1";
const USER_ID = "11111111-1111-1111-1111-111111111111";

class MemoryStorage {
  constructor(seed = {}) {
    this.values = new Map(Object.entries(seed).map(([key, value]) => [String(key), String(value)]));
  }
  getItem(key) { return this.values.has(String(key)) ? this.values.get(String(key)) : null; }
  setItem(key, value) { this.values.set(String(key), String(value)); }
  removeItem(key) { this.values.delete(String(key)); }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function cloudKey(namespace, recordId) {
  return `${namespace}\u0000${recordId}`;
}

function normalizedRows(state, version = 1) {
  return Normalizer.mapLegacySnapshot(state).records.map((record) => ({
    ...clone(record),
    record_version: version,
    deleted_at: null
  }));
}

function conflictError() {
  return Object.assign(new Error("HH_SYNC_CONFLICT"), { code: "HH_SYNC_CONFLICT" });
}

class FakeRecordStore {
  constructor(state, clock) {
    this.clock = clock;
    this.rows = new Map(normalizedRows(state).map((row) => [cloudKey(row.namespace, row.record_id), row]));
    this.manifest = {
      schema_version: Normalizer.formatVersion,
      cutover_stage: "shadow",
      sync_generation: 0,
      metadata: {}
    };
    this.calls = [];
    this.groupCalls = [];
    this.beforeApply = null;
    this.failAfterCommit = new Set();
    this.failBeforeCommit = new Map();
  }

  async list(namespace, options = {}) {
    return [...this.rows.values()]
      .filter((row) => row.namespace === namespace && (options.includeDeleted || !row.deleted_at))
      .map(clone)
      .sort((a, b) => a.record_id.localeCompare(b.record_id));
  }

  async get(namespace, recordId, options = {}) {
    const row = this.rows.get(cloudKey(namespace, recordId));
    if (!row || (!options.includeDeleted && row.deleted_at)) return null;
    return clone(row);
  }

  async getManifest() {
    return clone(this.manifest);
  }

  async applyRecordMutation(input) {
    this.calls.push(clone(input));
    if (typeof this.beforeApply === "function") {
      const hook = this.beforeApply;
      this.beforeApply = null;
      await hook(input);
    }
    const failBefore = this.failBeforeCommit.get(input.recordId);
    if (failBefore) {
      this.failBeforeCommit.delete(input.recordId);
      throw failBefore;
    }

    const key = cloudKey(input.namespace, input.recordId);
    const current = this.rows.get(key) || null;
    let next;

    if (input.deleted) {
      if (!current || current.record_version !== input.expectedVersion) throw conflictError();
      next = {
        ...current,
        deleted_at: this.clock.iso(),
        record_version: current.record_version + 1
      };
    } else if (input.expectedVersion == null) {
      if (current) throw conflictError();
      next = {
        namespace: input.namespace,
        record_id: input.recordId,
        payload: clone(input.payload),
        payload_checksum: input.payloadChecksum,
        record_version: 1,
        deleted_at: null
      };
    } else {
      if (!current || current.record_version !== input.expectedVersion) throw conflictError();
      next = {
        ...current,
        payload: clone(input.payload),
        payload_checksum: input.payloadChecksum,
        deleted_at: null,
        record_version: current.record_version + 1
      };
    }

    this.rows.set(key, next);
    this.manifest.sync_generation += 1;

    if (this.failAfterCommit.has(input.recordId)) {
      this.failAfterCommit.delete(input.recordId);
      throw Object.assign(new Error("network response lost"), { code: "network_error" });
    }

    return {
      ok: true,
      record_id: input.recordId,
      record_version: next.record_version,
      deleted: Boolean(next.deleted_at),
      generation: this.manifest.sync_generation
    };
  }

  async applyRecordMutationsAtomic({ operations = [] } = {}) {
    this.groupCalls.push(clone(operations));
    const rowsBefore = new Map([...this.rows.entries()].map(([key, row]) => [key, clone(row)]));
    const generationBefore = this.manifest.sync_generation;
    const results = [];
    try {
      for (const operation of operations) {
        results.push(await this.applyRecordMutation(operation));
      }
      this.manifest.sync_generation = generationBefore + 1;
      return {
        ok: true,
        generation: this.manifest.sync_generation,
        operations: results
      };
    } catch (error) {
      this.rows = rowsBefore;
      this.manifest.sync_generation = generationBefore;
      throw error;
    }
  }

  rowForLogical(domain, logicalId, includeDeleted = true) {
    for (const row of this.rows.values()) {
      if (!includeDeleted && row.deleted_at) continue;
      const payload = row.payload;
      if (payload?.key !== domain) continue;
      if (payload.kind === "root_value" && logicalId === "$section") return row;
      if (payload.kind === "array_manifest" && logicalId === "$order") return row;
      if (payload.kind === "array_item" && Normalizer.logicalIdentityValue(payload.value) === logicalId) return row;
    }
    return null;
  }

  remoteEdit(domain, logicalId, mutate) {
    const row = this.rowForLogical(domain, logicalId);
    assert.ok(row, `remote row for ${domain}/${logicalId}`);
    const payload = clone(row.payload);
    mutate(payload);
    row.payload = payload;
    row.payload_checksum = Normalizer.checksumValue(payload);
    row.deleted_at = null;
    row.record_version += 1;
    this.manifest.sync_generation += 1;
    return clone(row);
  }

  remoteDelete(domain, logicalId) {
    const row = this.rowForLogical(domain, logicalId);
    assert.ok(row, `remote row for ${domain}/${logicalId}`);
    row.deleted_at = this.clock.iso();
    row.record_version += 1;
    this.manifest.sync_generation += 1;
    return clone(row);
  }
}

function makeClock(start = Date.parse("2026-09-25T12:00:00.000Z")) {
  let value = start;
  return {
    iso: () => new Date(value).toISOString(),
    advance: (ms) => { value += ms; },
    value: () => value
  };
}

async function createHarness(initialState, options = {}) {
  const clock = options.clock || makeClock();
  const storage = options.storage || new MemoryStorage({
    [OWNER_KEY]: USER_ID,
    [STATE_KEY]: JSON.stringify(initialState)
  });
  const stateStore = StateStore.create({
    storage,
    indexedDB: null,
    now: clock.iso
  });
  const recordStore = options.recordStore || new FakeRecordStore(initialState, clock);
  const baselineRows = options.baselineRows || new Map();
  const baselineMetas = options.baselineMetas || new Map();
  const baselineStore = Baseline.createMemoryStore({
    ownerId: USER_ID,
    rows: baselineRows,
    metas: baselineMetas
  });
  let online = options.online !== false;
  const worker = Worker.create({
    ownerId: USER_ID,
    assertCurrent: options.assertCurrent,
    stateStore,
    recordStore,
    normalizer: Normalizer,
    baselineStore,
    online: () => online,
    now: clock.iso,
    baseBackoffMs: 100,
    maxBackoffMs: 1000,
    readAuthoritativeLegacySnapshot: options.readAuthoritativeLegacySnapshot || null
  });
  if (options.prime !== false) {
    const primed = await worker.primeBaseline();
    assert.equal(primed.ok, true);
  }

  return {
    clock,
    storage,
    stateStore,
    recordStore,
    baselineStore,
    baselineRows,
    baselineMetas,
    worker,
    setOnline(value) { online = Boolean(value); },
    save(nextState) {
      const result = stateStore.commit(clone(nextState), { source: "local", reason: "test-edit" });
      assert.equal(result.ok, true);
      return result;
    },
    state() { return stateStore.getState(); },
    outbox() { return stateStore.getOutbox(USER_ID); }
  };
}

function animalState(overrides = {}) {
  return {
    animals: [
      { id: "a1", name: "Judy", weight: 3.1 },
      { id: "a2", name: "Jack", weight: 3.5 }
    ],
    litters: [{ id: "l1", name: "Litter 1", born: "2026-09-01" }],
    tasks: [{ id: "t1", title: "Check nest", done: false }],
    settings: { theme: "system" },
    ...overrides
  };
}

test("single-record update writes only that normalized item and acknowledges after cloud commit", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals[0].name = "Judy Updated";
  h.save(next);

  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(result.succeeded, 1);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.calls.length, 1);
  assert.equal(h.recordStore.calls[0].recordId, h.recordStore.rowForLogical("animals", "a1").record_id);
  assert.equal(h.recordStore.calls[0].payload.value.name, "Judy Updated");
  assert.equal(h.recordStore.calls[0].expectedVersion, 1);
  assert.equal(h.recordStore.calls.some((call) => call.recordId === Normalizer.snapshotManifestId), false);
});

test("create writes the new item before the array manifest and leaves unrelated records untouched", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals.push({ id: "a3", name: "Annie", weight: 2.9 });
  h.save(next);

  await h.worker.drain();

  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.calls.length, 2);
  assert.equal(h.recordStore.calls[0].payload.kind, "array_item");
  assert.equal(h.recordStore.calls[0].payload.value.id, "a3");
  assert.equal(h.recordStore.calls[1].payload.kind, "array_manifest");
  assert.equal(h.recordStore.calls.some((call) => call.payload?.key === "litters"), false);
  assert.equal(h.recordStore.calls.some((call) => call.recordId === Normalizer.snapshotManifestId), false);
});

test("delete updates the array manifest before tombstoning the removed item", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals = next.animals.filter((animal) => animal.id !== "a2");
  h.save(next);

  await h.worker.drain();

  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.calls.length, 2);
  assert.equal(h.recordStore.calls[0].payload.kind, "array_manifest");
  assert.equal(h.recordStore.calls[1].deleted, true);
  const deleted = h.recordStore.rowForLogical("animals", "a2");
  assert.ok(deleted.deleted_at);
});

test("create plus manifest CAS is atomic when another device changes array membership", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals.push({ id: "a3", name: "Local Annie", weight: 2.9 });
  h.save(next);

  const remoteState = clone(initial);
  remoteState.animals.push({ id: "a4", name: "Remote Bonnie", weight: 3.1 });
  const remoteMapped = Normalizer.mapLegacySnapshot(remoteState);
  const remoteItem = remoteMapped.records.find((row) => row.payload?.kind === "array_item" && row.payload?.value?.id === "a4");
  const remoteManifest = remoteMapped.records.find((row) => row.payload?.kind === "array_manifest" && row.payload?.key === "animals");
  assert.ok(remoteItem);
  assert.ok(remoteManifest);

  h.recordStore.rows.set(cloudKey(remoteItem.namespace, remoteItem.record_id), {
    ...clone(remoteItem),
    record_version: 1,
    deleted_at: null
  });
  const currentManifest = h.recordStore.rowForLogical("animals", "$order");
  currentManifest.payload = clone(remoteManifest.payload);
  currentManifest.payload_checksum = remoteManifest.payload_checksum;
  currentManifest.record_version += 1;
  h.recordStore.manifest.sync_generation += 1;

  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.groupCalls.length, 2, "first atomic CAS should abort and one reconciled atomic retry should commit");
  const finalManifest = h.recordStore.rowForLogical("animals", "$order");
  const localItem = h.recordStore.rowForLogical("animals", "a3");
  assert.ok(localItem, "local create must commit on the reconciled retry");
  assert.ok(finalManifest.payload.item_record_ids.includes(remoteItem.record_id), "remote member must be preserved");
  assert.ok(finalManifest.payload.item_record_ids.includes(localItem.record_id), "local member must be added");
});

test("delete conflict cannot partially remove array membership", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals = next.animals.filter((animal) => animal.id !== "a2");
  h.save(next);

  h.recordStore.remoteEdit("animals", "a2", (payload) => {
    payload.value.weight = 4.4;
  });

  const result = await h.worker.drain();

  assert.equal(result.ok, false);
  assert.equal(result.conflicts, 1);
  const remoteAnimal = h.recordStore.rowForLogical("animals", "a2");
  const manifest = h.recordStore.rowForLogical("animals", "$order");
  assert.equal(Boolean(remoteAnimal.deleted_at), false, "remote edit must remain active");
  assert.ok(manifest.payload.item_record_ids.includes(remoteAnimal.record_id), "failed delete must leave membership intact");
  assert.equal(h.outbox().length, 1);
  assert.equal(h.outbox()[0].retryState, "conflict");
  assert.ok(h.outbox()[0].lastConflictFields.includes("$delete"));
});

test("offline create and update survive restart and synchronize after reconnect", async () => {
  const initial = animalState();
  const h = await createHarness(initial, { online: false });
  const next = clone(initial);
  next.animals[0].weight = 3.3;
  next.tasks.push({ id: "t2", title: "Weigh litter", done: false });
  h.save(next);

  const offline = await h.worker.drain();
  assert.equal(offline.reason, "offline");
  assert.equal(h.outbox().length, 2);

  const restarted = await createHarness(initial, {
    clock: h.clock,
    storage: h.storage,
    recordStore: h.recordStore,
    baselineRows: h.baselineRows,
    baselineMetas: h.baselineMetas,
    online: true
  });

  assert.equal(restarted.outbox().length, 2);
  const synced = await restarted.worker.drain();
  assert.equal(synced.succeeded, 2);
  assert.equal(restarted.outbox().length, 0);
  assert.equal(restarted.recordStore.rowForLogical("animals", "a1").payload.value.weight, 3.3);
  assert.equal(restarted.recordStore.rowForLogical("tasks", "t2").payload.value.title, "Weigh litter");
});

test("lost response is idempotent across app restart and does not write the record twice", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals[0].name = "Judy Network";
  h.save(next);

  const recordId = h.recordStore.rowForLogical("animals", "a1").record_id;
  h.recordStore.failAfterCommit.add(recordId);
  const first = await h.worker.drain();

  assert.equal(first.failed, 1);
  assert.equal(h.outbox().length, 1);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").record_version, 2);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.name, "Judy Network");

  h.clock.advance(1000);
  const restarted = await createHarness(initial, {
    clock: h.clock,
    storage: h.storage,
    recordStore: h.recordStore,
    baselineRows: h.baselineRows,
    baselineMetas: h.baselineMetas
  });
  const second = await restarted.worker.drain();

  assert.equal(second.ok, true);
  assert.equal(restarted.outbox().length, 0);
  assert.equal(restarted.recordStore.rowForLogical("animals", "a1").record_version, 2, "idempotent retry must not advance the already-committed row again");
  assert.equal(restarted.recordStore.calls.length, 2);
});

test("CAS conflict safely auto-merges different fields on the same record and updates local state", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const local = clone(initial);
  local.animals[0].name = "Local Judy";
  h.save(local);

  h.recordStore.remoteEdit("animals", "a1", (payload) => {
    payload.value.weight = 3.8;
  });

  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(h.outbox().length, 0);
  const cloud = h.recordStore.rowForLogical("animals", "a1");
  assert.equal(cloud.record_version, 3);
  assert.equal(cloud.payload.value.name, "Local Judy");
  assert.equal(cloud.payload.value.weight, 3.8);
  assert.equal(h.state().animals[0].name, "Local Judy");
  assert.equal(h.state().animals[0].weight, 3.8);
});

test("incompatible same-field conflict is scoped while unrelated record still synchronizes", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const local = clone(initial);
  local.animals[0].name = "Local Judy";
  local.animals[1].weight = 4.0;
  h.save(local);

  h.recordStore.remoteEdit("animals", "a1", (payload) => {
    payload.value.name = "Remote Judy";
  });

  const result = await h.worker.drain();

  assert.equal(result.failed, 1);
  assert.equal(result.conflicts, 1);
  assert.equal(result.succeeded, 1);
  assert.equal(h.recordStore.rowForLogical("animals", "a2").payload.value.weight, 4.0);

  const pending = h.outbox();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].recordId, "a1");
  assert.equal(pending[0].retryState, "conflict");
  assert.ok(pending[0].lastConflictFields.includes("$.value.name"));

  const callCount = h.recordStore.calls.length;
  const second = await h.worker.drain();
  assert.equal(second.processed, 0, "quarantined conflict must not be hammered on every drain");
  assert.equal(h.recordStore.calls.length, callCount);
});

test("resolved newer save retires an older quarantined conflict", async () => {
  const initial = animalState();
  const h = await createHarness(initial);

  const local = clone(initial);
  local.animals[0].name = "Local Judy";
  h.save(local);

  h.recordStore.remoteEdit("animals", "a1", (payload) => {
    payload.value.name = "Remote Judy";
  });

  const first = await h.worker.drain();
  assert.equal(first.conflicts, 1);
  assert.equal(h.outbox().length, 1);
  assert.equal(h.outbox()[0].retryState, "conflict");

  const resolved = h.state();
  resolved.animals[0].name = "Remote Judy";
  h.save(resolved);
  assert.equal(h.outbox().length, 2);

  const second = await h.worker.drain();
  assert.equal(second.ok, true);
  assert.equal(second.pending, 0);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.name, "Remote Judy");
});

test("edits in two domains synchronize independently", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals[0].weight = 3.6;
  next.litters[0].name = "Litter One Updated";
  h.save(next);

  const result = await h.worker.drain();

  assert.equal(result.succeeded, 2);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 3.6);
  assert.equal(h.recordStore.rowForLogical("litters", "l1").payload.value.name, "Litter One Updated");
});

test("remote tombstone blocks a stale-device update from resurrecting a deleted record", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const local = clone(initial);
  local.animals[0].weight = 4.2;
  h.save(local);

  h.recordStore.remoteDelete("animals", "a1");
  const result = await h.worker.drain();

  assert.equal(result.conflicts, 1);
  const cloud = h.recordStore.rowForLogical("animals", "a1");
  assert.ok(cloud.deleted_at);
  assert.notEqual(cloud.payload.value.weight, 4.2);
  const pending = h.outbox();
  assert.equal(pending.length, 1);
  assert.ok(pending[0].lastConflictFields.includes("$record_deleted"));
});

test("newer local edit created while a response is in flight is never accidentally acknowledged", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const first = clone(initial);
  first.animals[0].weight = 3.2;
  h.save(first);

  h.recordStore.beforeApply = async (input) => {
    if (input.payload?.kind !== "array_item" || input.payload.value.id !== "a1") return;
    const later = clone(first);
    later.animals[0].weight = 3.9;
    h.save(later);
  };

  const result = await h.worker.drain();

  assert.equal(result.succeeded, 1);
  const pending = h.outbox();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].recordId, "a1");
  assert.equal(h.state().animals[0].weight, 3.9);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 3.2);

  const second = await h.worker.drain();
  assert.equal(second.ok, true);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 3.9);
});

test("safe backoff delays repeated provider retries without blocking another logical record", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals[0].weight = 3.7;
  next.animals[1].weight = 3.9;
  h.save(next);

  const a1RecordId = h.recordStore.rowForLogical("animals", "a1").record_id;
  h.recordStore.failBeforeCommit.set(
    a1RecordId,
    Object.assign(new Error("Failed to fetch"), { code: "network_error" })
  );

  const first = await h.worker.drain();
  assert.equal(first.failed, 1);
  assert.equal(first.succeeded, 1);
  assert.equal(h.recordStore.rowForLogical("animals", "a2").payload.value.weight, 3.9);
  assert.equal(h.outbox().length, 1);

  const callsAfterFirst = h.recordStore.calls.length;
  const immediate = await h.worker.drain();
  assert.equal(immediate.processed, 0);
  assert.equal(h.recordStore.calls.length, callsAfterFirst);

  h.clock.advance(1000);
  const retried = await h.worker.drain();
  assert.equal(retried.succeeded, 1);
  assert.equal(h.outbox().length, 0);
});

test("forced baseline refresh is refused while local mutations are pending", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals[0].weight = 3.4;
  h.save(next);

  const result = await h.worker.primeBaseline({ force: true });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "pending-local-mutations");
  assert.equal(h.outbox().length, 1);
});

test("stable-ID array reorder emits a durable order mutation and synchronizes only the array manifest", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals = [next.animals[1], next.animals[0]];
  h.save(next);

  assert.equal(h.outbox().length, 1);
  assert.equal(h.outbox()[0].domain, "animals");
  assert.equal(h.outbox()[0].recordId, "$order");

  await h.worker.drain();

  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.calls.length, 1);
  assert.equal(h.recordStore.calls[0].payload.kind, "array_manifest");
});

test("draining an already-acknowledged mutation is a no-op", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.tasks[0].done = true;
  h.save(next);

  await h.worker.drain();
  const calls = h.recordStore.calls.length;
  const second = await h.worker.drain();

  assert.equal(second.processed, 0);
  assert.equal(h.recordStore.calls.length, calls);
});


test("later local membership intent preserves a remote-only member learned through manifest reconciliation", async () => {
  const initial = animalState();
  const h = await createHarness(initial);

  // Device A creates a3 locally.
  const local = clone(initial);
  local.animals.push({ id: "a3", name: "Local A3", weight: 2.8 });
  h.save(local);

  // Device B creates a4 directly in normalized cloud and advances the array manifest.
  const remoteState = clone(initial);
  remoteState.animals.push({ id: "a4", name: "Remote A4", weight: 3.0 });
  const remoteMapped = Normalizer.mapLegacySnapshot(remoteState);
  const remoteA4 = remoteMapped.records.find((row) => row.payload?.kind === "array_item" && row.payload.value?.id === "a4");
  const remoteManifest = remoteMapped.records.find((row) => row.payload?.kind === "array_manifest" && row.payload.key === "animals");
  assert.ok(remoteA4);
  assert.ok(remoteManifest);

  h.recordStore.rows.set(cloudKey(remoteA4.namespace, remoteA4.record_id), {
    ...clone(remoteA4),
    record_version: 1,
    deleted_at: null
  });
  const currentManifest = h.recordStore.rowForLogical("animals", "$order");
  currentManifest.payload = clone(remoteManifest.payload);
  currentManifest.payload_checksum = remoteManifest.payload_checksum;
  currentManifest.record_version += 1;
  h.recordStore.manifest.sync_generation += 1;

  const first = await h.worker.drain();
  assert.equal(first.ok, true);
  assert.equal(h.outbox().length, 0);
  const mergedManifest = h.recordStore.rowForLogical("animals", "$order");
  const a4Id = remoteA4.record_id;
  assert.ok(mergedManifest.payload.item_record_ids.includes(a4Id));

  // Device A still does not have a4 in its legacy snapshot, then creates a5.
  const later = h.state();
  later.animals.push({ id: "a5", name: "Local A5", weight: 3.2 });
  h.save(later);
  const second = await h.worker.drain();
  assert.equal(second.ok, true);

  const finalManifest = h.recordStore.rowForLogical("animals", "$order");
  const finalState = Normalizer.mapLegacySnapshot({
    animals: [{ id: "a5", name: "Local A5", weight: 3.2 }]
  });
  const a5Id = finalState.records.find((row) => row.payload?.kind === "array_item" && row.payload.value?.id === "a5").record_id;
  assert.ok(finalManifest.payload.item_record_ids.includes(a4Id), "remote-only a4 must remain referenced");
  assert.ok(finalManifest.payload.item_record_ids.includes(a5Id), "new local a5 must be added");
});

test("reorder is quarantined when the confirmed manifest contains unseen remote members", async () => {
  const initial = animalState();
  const h = await createHarness(initial);

  const remoteState = clone(initial);
  remoteState.animals.push({ id: "a4", name: "Remote A4", weight: 3.0 });
  const remoteMapped = Normalizer.mapLegacySnapshot(remoteState);
  const remoteA4 = remoteMapped.records.find((row) => row.payload?.kind === "array_item" && row.payload.value?.id === "a4");
  const remoteManifest = remoteMapped.records.find((row) => row.payload?.kind === "array_manifest" && row.payload.key === "animals");
  h.recordStore.rows.set(cloudKey(remoteA4.namespace, remoteA4.record_id), {
    ...clone(remoteA4),
    record_version: 1,
    deleted_at: null
  });

  // Simulate the durable baseline having learned the remote manifest while the
  // legacy local snapshot has not yet materialized a4.
  const baselineManifest = await h.baselineStore.get(Normalizer.namespace, h.recordStore.rowForLogical("animals", "$order").record_id);
  await h.baselineStore.put({
    ...baselineManifest,
    payload: clone(remoteManifest.payload),
    payload_checksum: remoteManifest.payload_checksum,
    record_version: baselineManifest.record_version + 1
  });

  const reordered = h.state();
  reordered.animals = [reordered.animals[1], reordered.animals[0]];
  h.save(reordered);
  const result = await h.worker.drain();

  assert.equal(result.conflicts, 1);
  const pending = h.outbox();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].recordId, "$order");
  assert.ok(pending[0].lastConflictFields.includes("$order.remote_members"));
});


test("recovery-in-progress is classified as a migration-stage retry", () => {
  assert.equal(
    Worker.classifyFailure(Object.assign(new Error("HH_SYNC_RECOVERY_IN_PROGRESS"), { code: "HH_SYNC_RECOVERY_IN_PROGRESS" })),
    "migration_stage"
  );
});


test("capped array rollover commits create manifest and tombstone as one atomic section", async () => {
  const initial = animalState({
    activity: [
      { id: "x1", type: "one" },
      { id: "x2", type: "two" },
      { id: "x3", type: "three" }
    ]
  });
  const h = await createHarness(initial);
  const next = clone(initial);
  next.activity = [
    { id: "x4", type: "four" },
    { id: "x1", type: "one" },
    { id: "x2", type: "two" }
  ];

  h.save(next);
  assert.equal(h.outbox().length, 1);
  assert.equal(h.outbox()[0].recordId, "$section");

  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(result.pending, 0);
  assert.equal(h.recordStore.groupCalls.length, 1);
  assert.equal(h.recordStore.groupCalls[0].length, 3);

  const added = h.recordStore.rowForLogical("activity", "x4");
  const removed = h.recordStore.rowForLogical("activity", "x3");
  const manifest = h.recordStore.rowForLogical("activity", "$order");
  assert.ok(added && !added.deleted_at);
  assert.ok(removed?.deleted_at);
  assert.ok(manifest.payload.item_record_ids.includes(added.record_id));
  assert.ok(!manifest.payload.item_record_ids.includes(removed.record_id));
});

test("shadow repair safely heals an old quarantined order conflict from matching legacy authority", async () => {
  const initial = animalState({
    activity: [
      { id: "x1", type: "one" },
      { id: "x2", type: "two" },
      { id: "x3", type: "three" }
    ]
  });
  const authoritative = clone(initial);
  authoritative.activity = [
    { id: "x4", type: "four" },
    { id: "x1", type: "one" },
    { id: "x2", type: "two" }
  ];

  const h = await createHarness(initial, {
    readAuthoritativeLegacySnapshot: async () => ({ snapshot: clone(authoritative) })
  });

  h.recordStore.remoteDelete("activity", "x3");
  h.stateStore.replaceRaw(JSON.stringify(authoritative), { source: "cloud", notify: false });

  h.storage.setItem(
    `herdharbor_state_outbox_v1_${USER_ID}`,
    JSON.stringify([{
      mutationId: "old-order-conflict",
      ownerId: USER_ID,
      domain: "activity",
      recordId: "$order",
      operation: "update",
      expectedCloudVersion: 1,
      localRevision: 1,
      createdAt: h.clock.iso(),
      retryState: "conflict",
      retryCount: 1,
      nextRetryAt: null,
      lastErrorClass: "cas_conflict",
      lastConflictFields: ["$order.remote_members"],
      lastAttemptAt: h.clock.iso()
    }])
  );

  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(result.succeeded, 1);
  assert.equal(result.pending, 0);
  assert.equal(result.results[0].repairedOrderConflict, true);
  assert.equal(h.outbox().length, 0);

  const added = h.recordStore.rowForLogical("activity", "x4");
  const removed = h.recordStore.rowForLogical("activity", "x3");
  const manifest = h.recordStore.rowForLogical("activity", "$order");
  assert.ok(added && !added.deleted_at);
  assert.ok(removed?.deleted_at);
  assert.ok(manifest.payload.item_record_ids.includes(added.record_id));
  assert.ok(!manifest.payload.item_record_ids.includes(removed.record_id));
});

test("shadow order repair refuses to use a stale local snapshot", async () => {
  const initial = animalState({
    activity: [
      { id: "x1", type: "one" },
      { id: "x2", type: "two" }
    ]
  });
  const authoritative = clone(initial);
  authoritative.activity.unshift({ id: "x3", type: "remote" });

  const h = await createHarness(initial, {
    readAuthoritativeLegacySnapshot: async () => ({ snapshot: clone(authoritative) })
  });

  h.storage.setItem(
    `herdharbor_state_outbox_v1_${USER_ID}`,
    JSON.stringify([{
      mutationId: "stale-order-conflict",
      ownerId: USER_ID,
      domain: "activity",
      recordId: "$order",
      operation: "update",
      expectedCloudVersion: 1,
      localRevision: 1,
      createdAt: h.clock.iso(),
      retryState: "conflict",
      retryCount: 1,
      nextRetryAt: null,
      lastErrorClass: "cas_conflict",
      lastConflictFields: ["$order.remote_members"],
      lastAttemptAt: h.clock.iso()
    }])
  );

  const result = await h.worker.drain();

  assert.equal(result.ok, false);
  assert.equal(result.conflicts, 1);
  assert.equal(result.pending, 1);
  assert.equal(result.results[0].repairDeferred, true);
  assert.ok(result.results[0].fields.includes("$order.authority_mismatch"));
  assert.equal(h.outbox().length, 1);
});


test("three or more task record mutations use one atomic Tasks-section RPC", async () => {
  const initial = animalState({
    tasks: [
      { id: "t1", title: "Task 1", done: false },
      { id: "t2", title: "Task 2", done: false },
      { id: "t3", title: "Task 3", done: false },
      { id: "t4", title: "Task 4", done: false }
    ]
  });
  const h = await createHarness(initial);
  const next = clone(initial);
  next.tasks.forEach((task) => { task.done = true; });
  h.save(next);

  assert.equal(h.outbox().filter((entry) => entry.domain === "tasks").length, 4);

  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(result.succeeded, 4);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.groupCalls.length, 1, "task burst should use one atomic group RPC");
  assert.equal(
    h.recordStore.groupCalls[0].filter((operation) => operation.payload?.kind === "array_item").length,
    4
  );
  for (const task of next.tasks) {
    assert.equal(h.recordStore.rowForLogical("tasks", task.id).payload.value.done, true);
  }
});

test("task batch CAS conflict falls back to existing per-record reconciliation", async () => {
  const initial = animalState({
    tasks: [
      { id: "t1", title: "Task 1", done: false },
      { id: "t2", title: "Task 2", done: false },
      { id: "t3", title: "Task 3", done: false }
    ]
  });
  const h = await createHarness(initial);
  const next = clone(initial);
  next.tasks.forEach((task) => { task.done = true; });
  h.save(next);

  h.recordStore.remoteEdit("tasks", "t2", (payload) => {
    payload.value.title = "Remote Task 2";
  });

  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.groupCalls.length, 1, "only the optimistic batch attempt should use the group RPC");
  assert.equal(h.recordStore.rowForLogical("tasks", "t1").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t2").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t2").payload.value.title, "Remote Task 2");
  assert.equal(h.recordStore.rowForLogical("tasks", "t3").payload.value.done, true);
});


test("task burst does not sweep a quarantined task conflict into an unrelated batch", async () => {
  const initial = animalState({
    tasks: [
      { id: "t1", title: "Task 1", done: false },
      { id: "t2", title: "Task 2", done: false },
      { id: "t3", title: "Task 3", done: false },
      { id: "t4", title: "Task 4", done: false }
    ]
  });
  const h = await createHarness(initial);

  const first = clone(initial);
  first.tasks[3].title = "Local T4";
  h.save(first);
  h.recordStore.remoteEdit("tasks", "t4", (payload) => {
    payload.value.title = "Remote T4";
  });
  const conflict = await h.worker.drain();
  assert.equal(conflict.conflicts, 1);
  assert.equal(h.outbox().some((entry) => entry.recordId === "t4" && entry.retryState === "conflict"), true);

  const later = h.state();
  later.tasks[0].done = true;
  later.tasks[1].done = true;
  later.tasks[2].done = true;
  h.save(later);

  const result = await h.worker.drain();

  assert.equal(result.conflicts, 0);
  assert.equal(
    h.recordStore.groupCalls.length,
    0,
    "a quarantined task conflict must disable the section-batch fast path"
  );
  assert.equal(h.recordStore.rowForLogical("tasks", "t1").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t2").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t3").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t4").payload.value.title, "Remote T4");
  assert.equal(h.outbox().some((entry) => entry.recordId === "t4" && entry.retryState === "conflict"), true);
});

test("task burst does not bypass retry backoff for another task mutation", async () => {
  const initial = animalState({
    tasks: [
      { id: "t1", title: "Task 1", done: false },
      { id: "t2", title: "Task 2", done: false },
      { id: "t3", title: "Task 3", done: false },
      { id: "t4", title: "Task 4", done: false }
    ]
  });
  const h = await createHarness(initial);

  const t4RecordId = h.recordStore.rowForLogical("tasks", "t4").record_id;
  h.recordStore.failBeforeCommit.set(
    t4RecordId,
    Object.assign(new Error("Failed to fetch"), { code: "network_error" })
  );

  const first = clone(initial);
  first.tasks[3].done = true;
  h.save(first);
  const failed = await h.worker.drain();
  assert.equal(failed.failed, 1);
  assert.equal(h.outbox().some((entry) => entry.recordId === "t4" && entry.retryState === "retry"), true);

  const later = h.state();
  later.tasks[0].done = true;
  later.tasks[1].done = true;
  later.tasks[2].done = true;
  h.save(later);

  const callsBefore = h.recordStore.groupCalls.length;
  const result = await h.worker.drain();

  assert.equal(result.ok, true);
  assert.equal(
    h.recordStore.groupCalls.length,
    callsBefore,
    "a task still in retry backoff must not be pulled into a section batch"
  );
  assert.equal(h.recordStore.rowForLogical("tasks", "t1").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t2").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t3").payload.value.done, true);
  assert.equal(h.recordStore.rowForLogical("tasks", "t4").payload.value.done, false);
  assert.equal(h.outbox().some((entry) => entry.recordId === "t4"), true);
});


test("coalesced offline litter creation and edits write both records and index atomically after restart", async () => {
  const initial = animalState();
  const h = await createHarness(initial, { online: false });
  const added = clone(initial);
  added.litters.push({ id: "l2", bornAlive: 3, lostBeforeWeaning: 0 });
  h.save(added);
  const edited = clone(added);
  edited.litters[1].lostBeforeWeaning = 3;
  h.save(edited);
  assert.deepEqual(h.outbox().filter(m => m.recordId === "l2").map(m => m.operation), ["create", "update"]);
  const restarted = await createHarness(initial, {
    clock: h.clock, storage: h.storage, recordStore: h.recordStore,
    baselineRows: h.baselineRows, baselineMetas: h.baselineMetas, online: true
  });
  const synced = await restarted.worker.drain();
  assert.equal(synced.failed, 0);
  assert.equal(restarted.outbox().length, 0);
  assert.equal(restarted.recordStore.groupCalls.length, 1);
  assert.equal(restarted.recordStore.groupCalls[0].length, 2);
  const rows = await restarted.recordStore.list(Normalizer.namespace);
  const reconstructed = Normalizer.reassembleAuthoritativeSnapshotWithMetadata(rows);
  assert.deepEqual(reconstructed.snapshot, edited);
});

test("two coalesced new litters keep each intermediate cloud snapshot valid", async () => {
  const initial = animalState();
  const h = await createHarness(initial, { online: false });
  const added = clone(initial);
  added.litters.push({ id: "l2", bornAlive: 3 }, { id: "l3", bornAlive: 2 });
  h.save(added);
  const edited = clone(added);
  edited.litters[1].lostBeforeWeaning = 3;
  edited.litters[2].lostBeforeWeaning = 2;
  h.save(edited);
  const apply = h.recordStore.applyRecordMutationsAtomic.bind(h.recordStore);
  let verified = 0;
  h.recordStore.applyRecordMutationsAtomic = async input => {
    const result = await apply(input);
    Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace));
    verified++;
    return result;
  };
  h.setOnline(true);
  const synced = await h.worker.drain();
  assert.equal(synced.failed, 0);
  assert.equal(h.outbox().length, 0);
  assert.equal(verified, 2);
  assert.deepEqual(Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)).snapshot, edited);
});


test("order waits for a failed creation and retries without publishing a missing member", async () => {
  const initial = animalState({ litters: [{ id: "l1" }, { id: "l0" }] });
  const h = await createHarness(initial, { online: false });
  const added = clone(initial);
  added.litters.push({ id: "l2", bornAlive: 3 });
  h.save(added);
  const reordered = clone(added);
  reordered.litters = [reordered.litters[1], reordered.litters[2], reordered.litters[0]];
  h.save(reordered);
  const item = Normalizer.mapLegacySnapshot(reordered).records.find(row => row.payload?.value?.id === "l2");
  h.recordStore.failBeforeCommit.set(item.record_id, Object.assign(new Error("Failed to fetch"), { code: "network_error" }));
  h.setOnline(true);
  const first = await h.worker.drain();
  assert.equal(first.failed, 2);
  assert.equal(first.conflicts, 0);
  assert.equal(h.outbox().length, 2);
  assert.ok(h.outbox().every(m => m.retryState === "retry"));
  assert.deepEqual(Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)).snapshot, initial);
  h.clock.advance(1000);
  const second = await h.worker.drain();
  assert.equal(second.failed, 0);
  assert.equal(h.outbox().length, 0);
  assert.deepEqual(Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)).snapshot, reordered);
});

test("order-only plan cannot reference an orphan, tombstone, or not-yet-uploaded item", () => {
  const initial = { litters: [{ id: "l1" }] };
  const local = { litters: [{ id: "l2" }, { id: "l1" }] };
  const original = Normalizer.mapLegacySnapshot(initial).records;
  const item = Normalizer.mapLegacySnapshot(local).records.find(row => row.payload?.value?.id === "l2");
  for (const extra of [[], [item], [{ ...item, deleted_at: "2026-12-26T00:00:00Z" }]]) {
    const plan = Normalizer.planLogicalMutation(local, [...original, ...extra], { domain: "litters", recordId: "$order", operation: "update" });
    assert.equal(plan.operations.length, 0);
    assert.deepEqual(plan.conflictFields, ["$order.pending_members"]);
  }
});


test("legacy blank local reset deletes remain quarantined without remote writes", async () => {
  const h = await createHarness(animalState({ profile: { operationName: "Synthetic operation" } }));
  const generation = h.recordStore.manifest.sync_generation;
  h.save({});
  const pending = h.outbox().map(entry => entry.mutationId);
  assert.ok(pending.length > 0);
  const result = await h.worker.drain();
  assert.equal(result.reason, "local-reset-recovery-required");
  assert.equal(result.ok, false);
  assert.equal(result.processed, 0);
  assert.deepEqual(h.outbox().map(entry => entry.mutationId), pending);
  assert.equal(h.recordStore.manifest.sync_generation, generation);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").deleted_at, null);
  assert.equal(h.recordStore.rowForLogical("profile", "$section").deleted_at, null);
});


test("compatible merge retries after local replacement failure without losing the remote edit", async () => {
  const initial = animalState();
  const h = await createHarness(initial);
  const next = clone(initial);
  next.animals[0].name = "Local name";
  h.save(next);
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
  const set = h.storage.setItem.bind(h.storage);
  let blocked = true;
  h.storage.setItem = (key, value) => {
    if (blocked && key === STATE_KEY) throw new Error("synthetic local storage write failure");
    set(key, value);
  };
  const first = await h.worker.drain();
  assert.equal(first.ok, false);
  assert.equal(h.outbox().length, 1);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 4.4);
  assert.equal(h.state().animals[0].weight, 3.1);
  blocked = false;
  h.clock.advance(2000);
  const second = await h.worker.drain();
  assert.equal(second.ok, true);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.state().animals[0].name, "Local name");
  assert.equal(h.state().animals[0].weight, 4.4);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.name, "Local name");
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 4.4);
});


test("Phase 04: a newer local revision is rebased on the compatible merged value before CAS baseline advancement", async () => {
  const h = await createHarness(animalState());
  h.recordStore.manifest.cutover_stage = "normalized";
  const local = h.state();
  local.animals[0].name = "Local Judy";
  h.save(local);
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
  h.recordStore.beforeApply = () => {
    h.recordStore.beforeApply = () => {
      const newer = h.state();
      newer.animals[0].name = "Later Judy";
      h.save(newer);
    };
  };
  const first = await h.worker.drain();
  assert.equal(first.ok, true);
  assert.equal(h.outbox().length, 1);
  assert.equal(h.state().animals[0].name, "Later Judy");
  assert.equal(h.state().animals[0].weight, 4.4);
  const second = await h.worker.drain();
  assert.equal(second.ok, true);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.name, "Later Judy");
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 4.4);
});

test("Phase 04: missing baseline with queued offline edits never primes from newer remote state", async () => {
  const h = await createHarness(animalState(), { prime: false });
  h.recordStore.manifest.cutover_stage = "normalized";
  const local = h.state();
  local.animals[0].name = "Offline Judy";
  h.save(local);
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
  const result = await h.worker.drain();
  assert.equal(result.ok, false);
  assert.equal(result.reason, "baseline-recovery-required");
  assert.equal(h.outbox().length, 1);
  assert.equal(h.recordStore.calls.length, 0);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 4.4);
  assert.equal(h.state().animals[0].name, "Offline Judy");
  assert.equal(await h.baselineStore.getMeta(Normalizer.namespace), null);
});

test("Phase 04: a local edit during forced baseline download preserves the historical ancestor", async () => {
  const h = await createHarness(animalState());
  h.recordStore.manifest.cutover_stage = "normalized";
  const list = h.recordStore.list.bind(h.recordStore);
  let intercepted = false;
  h.recordStore.list = async (...args) => {
    if (!intercepted) {
      intercepted = true;
      const local = h.state();
      local.animals[0].name = "Offline Judy";
      h.save(local);
      h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
    }
    return list(...args);
  };
  const prime = await h.worker.primeBaseline({ force: true });
  assert.equal(prime.ok, false);
  assert.equal(prime.reason, "baseline-local-state-changed");
  const historical = await h.baselineStore.get(Normalizer.namespace,h.recordStore.rowForLogical("animals","a1").record_id);
  assert.equal(historical.record_version, 1);
  const result = await h.worker.drain();
  assert.equal(result.ok, true);
  assert.equal(h.outbox().length, 0);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.name, "Offline Judy");
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 4.4);
});

test("Phase 04: a verified remote refresh stages but cannot use an unadopted baseline", async () => {
  const h = await createHarness(animalState());
  h.recordStore.manifest.cutover_stage = "normalized";
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
  const rows = await h.recordStore.list(Normalizer.namespace, { includeDeleted: true });
  const read = { ...Normalizer.reassembleAuthoritativeSnapshotWithMetadata(rows), source: "normalized", generation: h.recordStore.manifest.sync_generation };
  const prime = await h.worker.primeBaseline({ force: true, verifiedRead: read });
  assert.equal(prime.ok, true);
  assert.equal(prime.adoptionPending, true);
  assert.equal((await h.baselineStore.getMeta(Normalizer.namespace)).primed, false);
  const failed = await h.worker.confirmBaselineAdoption(read);
  assert.equal(failed.ok, false);
  const local = h.state();
  local.animals[0].name = "Edited before adoption";
  h.save(local);
  const result = await h.worker.drain();
  assert.equal(result.ok, false);
  assert.equal(h.outbox().length, 1);
  assert.equal(h.recordStore.calls.length, 0);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 4.4);
});

test("Phase 04: verified snapshot adoption activates the matching baseline and permits subsequent local edits", async () => {
  const h = await createHarness(animalState());
  h.recordStore.manifest.cutover_stage = "normalized";
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
  const read = { ...Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)), source: "normalized", generation: h.recordStore.manifest.sync_generation };
  assert.equal((await h.worker.primeBaseline({ force: true, verifiedRead: read })).adoptionPending, true);
  assert.equal(h.stateStore.replaceRaw(JSON.stringify(read.snapshot)).ok, true);
  assert.equal((await h.worker.confirmBaselineAdoption(read)).ok, true);
  assert.equal((await h.baselineStore.getMeta(Normalizer.namespace)).primed, true);
  const local = h.state();
  local.animals[0].name = "After adoption";
  h.save(local);
  assert.equal((await h.worker.drain()).ok, true);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.weight, 4.4);
  assert.equal(h.recordStore.rowForLogical("animals", "a1").payload.value.name, "After adoption");
});

test("Phase 04: remote generation change between read and baseline fetch blocks activation", async () => {
  const h = await createHarness(animalState());
  h.recordStore.manifest.cutover_stage = "normalized";
  const read = { ...Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)), source: "normalized", generation: h.recordStore.manifest.sync_generation };
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
  const prime = await h.worker.primeBaseline({ force: true, verifiedRead: read });
  assert.equal(prime.ok, false);
  assert.equal(prime.reason, "baseline-verified-read-changed");
  assert.equal((await h.baselineStore.getMeta(Normalizer.namespace)).generation, 0);
});


test("Phase 04: superseded staged candidate cannot install an older local snapshot", async () => {
  const h = await createHarness(animalState());
  h.recordStore.manifest.cutover_stage = "normalized";
  const read = async () => ({ ...Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)), source: "normalized", generation: h.recordStore.manifest.sync_generation });
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 4.4; });
  const older = await read();
  assert.equal((await h.worker.primeBaseline({ force: true, verifiedRead: older })).adoptionPending, true);
  h.recordStore.remoteEdit("animals", "a1", payload => { payload.value.weight = 5.1; });
  const newer = await read();
  assert.equal((await h.worker.primeBaseline({ force: true, verifiedRead: newer })).adoptionPending, true);
  let installs = 0;
  const install = candidate => () => { installs++; return h.stateStore.replaceRaw(JSON.stringify(candidate.snapshot)).ok; };
  assert.equal((await h.worker.confirmBaselineAdoption({ ...older, adopt: install(older) })).ok, false);
  assert.equal(installs, 0);
  assert.equal((await h.worker.confirmBaselineAdoption({ ...newer, adopt: install(newer) })).ok, true);
  assert.equal(installs, 1);
  assert.equal(h.state().animals[0].weight, 5.1);
  assert.equal((await h.worker.confirmBaselineAdoption({ ...older, adopt: install(older) })).ok, false);
  assert.equal(installs, 1);
  assert.equal(h.state().animals[0].weight, 5.1);
});
test("Phase 04: clean shadow initialization primes a matching baseline before subsequent edits", async () => {
  const h = await createHarness(animalState(), { prime: false });
  assert.equal((await h.worker.drain()).ok,true);
  assert.equal((await h.baselineStore.getMeta(Normalizer.namespace)).primed,true);
  const next=h.state();next.animals[0].weight=3.7;h.save(next);
  const result=await h.worker.drain();
  assert.equal(result.ok,true);assert.equal(h.outbox().length,0);
  assert.equal(h.recordStore.rowForLogical("animals","a1").payload.value.weight,3.7);
});


test("Phase 04: a stale verified read cannot install after a later successful drain changes baseline rows", async () => {
  const h = await createHarness(animalState());
  h.recordStore.manifest.cutover_stage = "normalized";
  const read = { ...Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)), source: "normalized", generation: h.recordStore.manifest.sync_generation };
  assert.equal((await h.worker.primeBaseline({ force: true, verifiedRead: read })).ok, true);
  const edit = h.state();
  edit.animals[0].name = "Saved after read";
  h.save(edit);
  assert.equal((await h.worker.drain()).ok, true);
  assert.equal(h.outbox().length, 0);
  let installs=0;
  const oldAdoption=await h.worker.confirmBaselineAdoption({...read,adopt:()=>{installs++;return h.stateStore.replaceRaw(JSON.stringify(read.snapshot)).ok;}});
  assert.equal(oldAdoption.ok,false);
  assert.equal(installs,0);
  assert.equal(h.state().animals[0].name,"Saved after read");
  assert.equal(h.recordStore.rowForLogical("animals","a1").payload.value.name,"Saved after read");
});


test("Phase 04: normalized hydration requires verified activation on first login", async () => {
  const storage = new MemoryStorage();
  const h = await createHarness(animalState(), { storage, prime: false });
  h.recordStore.manifest.cutover_stage = "normalized";
  const read = { ...Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)), source: "normalized", generation: h.recordStore.manifest.sync_generation };
  await assert.rejects(() => h.worker.primeBaseline({ force: true, verifiedRead: read }), /Account changed/);
  assert.equal(await h.baselineStore.getMeta(Normalizer.namespace), null);
  assert.equal(h.stateStore.getRaw(), "");
  const boundary = await AccountBoundary.applyPlan({authenticatedUserId: USER_ID, hasActiveState: false}, {
    lock: () => true, isCurrent: () => true,
    setOwner: id => { storage.setItem(OWNER_KEY,id); return true; },
    verifyOwner: id => storage.getItem(OWNER_KEY) === id
  });
  assert.equal(boundary.ok,true);
  const prime = await h.worker.primeBaseline({force:true,verifiedRead:read});
  assert.equal(prime.adoptionPending,true);
  assert.equal((await h.worker.confirmBaselineAdoption({...read,adopt:()=>h.stateStore.replaceRaw(JSON.stringify(read.snapshot),{ownerId:USER_ID}).ok})).ok,true);
  assert.equal(h.stateStore.activeOwnerId(),USER_ID);
  assert.equal(h.state().animals[0].name,"Judy");
});

test("Phase 04: account switch archives the former workspace before normalized adoption and stale workers cannot follow the owner", async () => {
  const previous = JSON.stringify({animals:[{id:"old",name:"Previous account"}]});
  const storage = new MemoryStorage({[OWNER_KEY]:"former-account",[STATE_KEY]:previous});
  const h = await createHarness(animalState(),{storage,prime:false});
  h.recordStore.manifest.cutover_stage="normalized";
  const read = {...Normalizer.reassembleAuthoritativeSnapshotWithMetadata(await h.recordStore.list(Normalizer.namespace)),source:"normalized",generation:h.recordStore.manifest.sync_generation};
  let installations=0;
  await assert.rejects(()=>h.worker.confirmBaselineAdoption({...read,adopt:()=>{installations++;return true;}}),/Account changed/);
  assert.equal(installations,0);
  assert.equal(storage.getItem(STATE_KEY),previous);
  let archived;
  const switched=await AccountBoundary.applyPlan({authenticatedUserId:USER_ID,activeOwnerId:"former-account",hasActiveState:true},{
    lock:()=>true,isCurrent:()=>true,preserve:owner=>{assert.equal(owner,"former-account");archived=storage.getItem(STATE_KEY);return true;},
    clearActive:()=>{storage.removeItem(STATE_KEY);return true;},
    setOwner:id=>{storage.setItem(OWNER_KEY,id);return true;},verifyOwner:id=>storage.getItem(OWNER_KEY)===id
  });
  assert.equal(switched.ok,true);assert.equal(archived,previous);
  assert.equal((await h.worker.primeBaseline({force:true,verifiedRead:read})).adoptionPending,true);
  assert.equal((await h.worker.confirmBaselineAdoption({...read,adopt:()=>h.stateStore.replaceRaw(JSON.stringify(read.snapshot),{ownerId:USER_ID}).ok})).ok,true);
  storage.setItem(OWNER_KEY,"third-account");storage.setItem(STATE_KEY,previous);
  await assert.rejects(()=>h.worker.drain(),/Account changed/);
  await assert.rejects(()=>h.worker.confirmBaselineAdoption({...read,adopt:()=>{installations++;return true;}}),/Account changed/);
  assert.equal(installations,0);assert.equal(storage.getItem(STATE_KEY),previous);assert.equal(h.recordStore.calls.length,0);
});

test("Phase 04: normalized snapshot installer cannot relabel an unowned or foreign workspace",()=>{
  const source=require("node:fs").readFileSync(path.join(__dirname,"..","herdharbor-cloud.js"),"utf8");
  const start=source.indexOf("  function setActiveUserData("),end=source.indexOf("  function clearActiveUserData(",start);
  const create=new Function("session","originalGetItem","localStorage","ACTIVE_OWNER_KEY","STORAGE_KEY","setInternalStorage","removeRedundantStateCache",source.slice(start,end)+"\nreturn setActiveUserData;");
  const storage=new MemoryStorage({[STATE_KEY]:"previous"});
  const writes=[];
  const install=create({user:{id:USER_ID}},{call:(_,key)=>storage.getItem(key)},storage,OWNER_KEY,STATE_KEY,(key,value)=>{writes.push(key);storage.setItem(key,value);},()=>{});
  for(const owner of [null,"other-account"]){
    if(owner===null)storage.removeItem(OWNER_KEY);else storage.setItem(OWNER_KEY,owner);
    for(const reason of ["normalized-authority-hydration","normalized-cloud-state-replace","normalized-authority-offline-copy","normalized-authority-protected-local"])
      assert.equal(install(USER_ID,'{"animals":[]}',reason,"previous"),false);
    assert.equal(storage.getItem(STATE_KEY),"previous");
  }
  assert.equal(writes.length,0);
  storage.setItem(OWNER_KEY,USER_ID);
  assert.equal(install(USER_ID,'{"animals":[]}',"normalized-authority-hydration","stale"),false);
  assert.equal(install(USER_ID,'{"animals":[]}',"normalized-authority-hydration","previous"),true);
  assert.deepEqual(writes,[STATE_KEY]);
  assert.equal(storage.getItem(OWNER_KEY),USER_ID);
});


test("Phase 04: normalized installer carries the authenticated owner and original predecessor into canonical replacement",()=>{
  const source=require("node:fs").readFileSync(path.join(__dirname,"..","herdharbor-cloud.js"),"utf8");
  const extract=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
  const create=new Function("session","originalGetItem","localStorage","ACTIVE_OWNER_KEY","STORAGE_KEY","canonicalStateStore","removeRedundantStateCache",
    extract("  function setInternalStorage(","  function removeInternalStorage(")+extract("  function setActiveUserData(","  function clearActiveUserData(")+"\nreturn setActiveUserData;");
  const original=JSON.stringify({animals:[{id:"a"}]});
  const incoming=JSON.stringify({animals:[{id:"remote"}]});
  const foreign=JSON.stringify({animals:[{id:"foreign"}]});
  for(const reason of ["normalized-authority-hydration","normalized-cloud-state-replace","normalized-authority-offline-copy","normalized-authority-protected-local"]){
    for(const changeOwner of [false,true]){
      const storage=new MemoryStorage({[OWNER_KEY]:USER_ID,[STATE_KEY]:original});
      const canonical=StateStore.create({storage,indexedDB:null});
      let calls=0;
      const wrapped={replaceRaw:(raw,opts)=>{
        calls++;assert.equal(opts.ownerId,USER_ID);assert.equal(opts.expectedRaw,original);
        if(changeOwner)storage.setItem(OWNER_KEY,"other");
        storage.setItem(STATE_KEY,foreign);
        return canonical.replaceRaw(raw,opts);
      }};
      const install=create({user:{id:USER_ID}},{call:(_,key)=>storage.getItem(key)},storage,OWNER_KEY,STATE_KEY,wrapped,()=>{});
      assert.equal(install(USER_ID,incoming,reason,original),false);
      assert.equal(calls,1);assert.equal(storage.getItem(STATE_KEY),foreign);
      assert.equal(storage.getItem(OWNER_KEY),changeOwner?"other":USER_ID);
    }
  }
});

test("Phase 04: hydration cannot reset its own single-flight tracking by retrying an account switch",()=>{
  const source=require("node:fs").readFileSync(path.join(__dirname,"..","herdharbor-cloud.js"),"utf8");
  const hydration=source.slice(source.indexOf("  async function hydrateUserDataOnce("),source.indexOf("  async function hydrateUserData(activeSession)"));
  assert.doesNotMatch(hydration,/ensureAuthenticatedAccountBoundary\s*\(/);
  assert.match(hydration,/hydration-account-owner-unverified/);
});
