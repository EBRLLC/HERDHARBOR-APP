(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.HerdHarborCloudRecordOutboxWorker = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "1.0";
  const RELEASE = "1.8.4";
  const DEFAULT_WRITER_VERSION = "record-cas-v1";
  const DEFAULT_NAMESPACE = "legacy-state";
  const DEFAULT_MAX_GROUPS = 100;
  const DEFAULT_TASK_BATCH_MIN_RECORDS = 3;
  const DEFAULT_BASE_BACKOFF_MS = 2000;
  const DEFAULT_MAX_BACKOFF_MS = 5 * 60 * 1000;

  function cloneJson(value, fallback = null) {
    try { return JSON.parse(JSON.stringify(value)); } catch { return fallback; }
  }

  function requiredText(value, label, maxLength = 200) {
    const text = String(value == null ? "" : value).trim();
    if (!text) throw new TypeError(`${label} is required.`);
    if (text.length > maxLength) throw new TypeError(`${label} is too long.`);
    return text;
  }

  function logicalKey(mutation) {
    return `${String(mutation?.domain || "")}\u0000${String(mutation?.recordId || "")}`;
  }

  function sameLogicalRecord(left, right) {
    return logicalKey(left) === logicalKey(right);
  }

  function mutationRevision(mutation) {
    const value = Number(mutation?.localRevision || 0);
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  }

  function parseTime(value) {
    const time = Date.parse(String(value || ""));
    return Number.isFinite(time) ? time : 0;
  }

  function groupPendingMutations(outbox, nowMs, maxGroups = DEFAULT_MAX_GROUPS) {
    const groups = new Map();
    const blocked = new Map((Array.isArray(outbox) ? outbox : []).filter(m => m?.retryState === "conflict").map(m => [logicalKey(m),mutationRevision(m)]));
    for (const mutation of Array.isArray(outbox) ? outbox : []) {
      if (!mutation?.mutationId || !mutation?.domain || !mutation?.recordId) continue;
      if (mutationRevision(mutation) <= (blocked.get(logicalKey(mutation)) ?? -1)) continue;
      const nextRetryAt = parseTime(mutation.nextRetryAt);
      if (nextRetryAt > nowMs) continue;
      const key = logicalKey(mutation);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(mutation);
    }

    return [...groups.values()]
      .map((entries) => {
        entries.sort((left, right) =>
          mutationRevision(left) - mutationRevision(right) ||
          String(left.mutationId).localeCompare(String(right.mutationId))
        );
        return {
          entries,
          latest: entries[entries.length - 1],
          mutationIds: entries.map((entry) => String(entry.mutationId))
        };
      })
      .sort((left, right) =>
        mutationRevision(left.latest) - mutationRevision(right.latest) ||
        logicalKey(left.latest).localeCompare(logicalKey(right.latest))
      )
      .slice(0, Math.max(1, Number(maxGroups) || DEFAULT_MAX_GROUPS));
  }

  function taskBurstCandidate(group) {
    const latest = group?.latest;
    if (!latest || group?.repairOrderConflict === true) return false;
    const recordId = String(latest.recordId || "");
    return String(latest.domain || "") === "tasks" &&
      Boolean(recordId) &&
      !recordId.startsWith("$");
  }

  function coalesceTaskBurstGroups(groups, minimumRecords = DEFAULT_TASK_BATCH_MIN_RECORDS) {
    const list = Array.isArray(groups) ? groups : [];
    const candidates = list.filter(taskBurstCandidate);
    if (candidates.length < Math.max(3, Number(minimumRecords) || DEFAULT_TASK_BATCH_MIN_RECORDS)) {
      return list;
    }

    const candidateSet = new Set(candidates);
    const latest = [...candidates]
      .map((group) => group.latest)
      .sort((left, right) =>
        mutationRevision(left) - mutationRevision(right) ||
        logicalKey(left).localeCompare(logicalKey(right))
      )
      .at(-1);

    const batch = {
      taskBurst: true,
      originalGroups: candidates,
      entries: candidates.flatMap((group) => group.entries || []),
      latest,
      mutationIds: candidates.flatMap((group) => group.mutationIds || [])
    };

    const result = [];
    let inserted = false;
    for (const group of list) {
      if (!candidateSet.has(group)) {
        result.push(group);
        continue;
      }
      if (!inserted) {
        result.push(batch);
        inserted = true;
      }
    }
    return result;
  }

  function classifyFailure(error) {
    const code = String(error?.code || "");
    const message = String(error?.message || "").toLowerCase();
    if (code === "HH_SYNC_CONFLICT" || code === "HH_SYNC_CONFLICT_RETRY") return "cas_conflict";
    if (/auth|required|jwt|session|401|403/.test(`${code} ${message}`)) return "auth";
    if (/timeout|timed out|abort/.test(`${code} ${message}`)) return "timeout";
    if (/offline|network|fetch|connection|failed to fetch/.test(`${code} ${message}`)) return "network";
    if (/recovery|stage|writer|required|manifest/.test(`${code} ${message}`)) return "migration_stage";
    if (/invalid|payload|checksum|serialize/.test(`${code} ${message}`)) return "local_payload";
    if (/5\d\d|server|provider/.test(`${code} ${message}`)) return "provider";
    return "provider";
  }

  function retryDelayMs(retryCount, base = DEFAULT_BASE_BACKOFF_MS, max = DEFAULT_MAX_BACKOFF_MS) {
    const attempts = Math.max(0, Number(retryCount || 0));
    return Math.min(max, base * (2 ** Math.min(attempts, 8)));
  }

  function rowVersion(row) {
    const value = Number(row?.record_version ?? row?.recordVersion ?? 0);
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
  }

  function rowDeleted(row) {
    return Boolean(row?.deleted_at ?? row?.deletedAt);
  }

  function rowChecksum(row) {
    return String(row?.payload_checksum ?? row?.payloadChecksum ?? "");
  }

  function rowId(row) {
    return String(row?.record_id ?? row?.recordId ?? "");
  }

  function rowNamespace(row) {
    return String(row?.namespace || "");
  }

  function logicalIdentity(normalizer, row) {
    const payload = row?.payload;
    if (payload?.kind === "root_value") return { domain: String(payload.key || ""), recordId: "$section" };
    if (payload?.kind === "array_manifest") return { domain: String(payload.key || ""), recordId: "$order" };
    if (payload?.kind === "array_item") {
      const id = normalizer.logicalIdentityValue(payload.value);
      return id ? { domain: String(payload.key || ""), recordId: id } : null;
    }
    return null;
  }

  function create(options = {}) {
    const stateStore = options.stateStore;
    const recordStore = options.recordStore;
    const normalizer = options.normalizer;
    const baselineStore = options.baselineStore;
    // The baseline and record store are constructed for one authenticated
    // account. Never infer their identity again from a mutable browser marker.
    const workerOwnerId = String(options.ownerId || stateStore?.activeOwnerId?.() || "");
    if (!workerOwnerId) throw new TypeError("A normalized worker owner is required.");
    const namespace = String(options.namespace || normalizer?.namespace || DEFAULT_NAMESPACE);
    const writerVersion = String(options.writerVersion || DEFAULT_WRITER_VERSION);
    const online = typeof options.online === "function"
      ? options.online
      : () => typeof navigator === "undefined" ? true : navigator.onLine !== false;
    const now = typeof options.now === "function" ? options.now : () => new Date().toISOString();
    const maxGroups = Math.max(1, Number(options.maxGroups || DEFAULT_MAX_GROUPS));
    const baseBackoffMs = Math.max(100, Number(options.baseBackoffMs || DEFAULT_BASE_BACKOFF_MS));
    const maxBackoffMs = Math.max(baseBackoffMs, Number(options.maxBackoffMs || DEFAULT_MAX_BACKOFF_MS));
    const readAuthoritativeLegacySnapshot = typeof options.readAuthoritativeLegacySnapshot === "function"
      ? options.readAuthoritativeLegacySnapshot
      : null;

    if (!stateStore?.getOutbox || !stateStore?.acknowledgeMutations || !stateStore?.markMutationRetry) {
      throw new TypeError("A canonical HerdHarbor state store is required.");
    }
    if (!recordStore?.get || !recordStore?.list || !recordStore?.getManifest || !recordStore?.applyRecordMutation || !recordStore?.applyRecordMutationsAtomic) {
      throw new TypeError("A normalized record store with record CAS and atomic logical groups is required.");
    }
    if (!normalizer?.planLogicalMutation || !normalizer?.mergeNormalizedPayload || !normalizer?.checksumValue || !normalizer?.mapLegacySnapshot) {
      throw new TypeError("The normalized state mapper is incomplete.");
    }
    if (!baselineStore?.list || !baselineStore?.get || !baselineStore?.put || !baselineStore?.replace || !baselineStore?.getMeta) {
      throw new TypeError("A durable normalized record baseline is required.");
    }

    async function rememberLogicalVersion(row) {
      const identity = logicalIdentity(normalizer, row);
      const version = rowVersion(row);
      if (!identity || !version) return false;
      checkReviewOwner(workerOwnerId);
      return Boolean(stateStore.setRecordVersion?.(identity.domain, identity.recordId, version, workerOwnerId));
    }

    // Serialize baseline mutation and record drains for the same account.
    // Web Locks also coordinate supported same-origin tabs; the queue is the
    // fallback on browsers without that API.
    let workerTail = Promise.resolve();
    function exclusive(operation) {
      const owner = workerOwnerId;
      const run = async () => {
        checkReviewOwner(owner);
        const execute = () => { checkReviewOwner(owner); return operation(); };
        if (typeof navigator !== "undefined" && navigator.locks?.request) {
          return navigator.locks.request("herdharbor-normalized-worker:" + owner, execute);
        }
        return execute();
      };
      const result = workerTail.then(run, run);
      workerTail = result.catch(() => {});
      return result;
    }

    const manifestGeneration = manifest => {
      const value = manifest?.sync_generation ?? manifest?.syncGeneration;
      return value !== null && value !== undefined && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
    };
    const manifestStage = manifest => String(manifest?.cutover_stage ?? manifest?.cutoverStage ?? "");
    const comparableChecksum = snapshot => normalizer.checksumValue(stateStore.cloudComparableState(snapshot || {}));
    const baselineBlocked = (reason, pending = 0) => ({ ok: false, skipped: true, reason, pending });

    // A new baseline is not an ancestor until this exact cloud snapshot has
    // been adopted on the device. In particular, an interrupted IDB replace
    // must never enable record CAS against an unadopted remote generation.
    async function confirmBaselineAdoption({ generation, checksum, adopt = null } = {}) {
      const owner = workerOwnerId;
      checkReviewOwner(owner);
      const meta = await baselineStore.getMeta(namespace);
      checkReviewOwner(owner);
      if (!meta || meta.generation !== generation || meta.checksum !== checksum ||
          (!meta.primed && !meta.adoptionChecksum))
        return baselineBlocked("baseline-adoption-mismatch");
      const pending = stateStore.getOutbox(owner);
      const revision = stateStore.getRevision(owner);
      if (pending.length || (!meta.primed && revision !== meta.adoptionRevision))
        return baselineBlocked("baseline-adoption-pending", pending.length);
      let raw = stateStore.getRaw();
      const current = () => {
        checkReviewOwner(owner);
        return stateStore.getRevision(owner) === revision && stateStore.getRaw() === raw && stateStore.getOutbox(owner).length === 0;
      };
      if (!current()) return baselineBlocked("baseline-adoption-pending", stateStore.getOutbox(owner).length);
      const rows = await baselineStore.list(namespace);
      if (!current()) return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      // Validate the actual rows BEFORE invoking the installer. A completed
      // record drain can advance rows while the old checkpoint metadata still
      // exists. Its old read must not overwrite the newer device snapshot.
      const reconstructed = normalizer.reassembleAuthoritativeSnapshotWithMetadata(rows);
      const adoptedChecksum = comparableChecksum(reconstructed.snapshot);
      if (reconstructed.checksum !== meta.checksum ||
          (!meta.primed && adoptedChecksum !== meta.adoptionChecksum))
        return baselineBlocked("baseline-adoption-mismatch");
      if (adopt !== null) {
        if (typeof adopt !== "function" || adopt() !== true) return baselineBlocked("baseline-adoption-deferred");
        checkReviewOwner(owner);
        raw = stateStore.getRaw();
      }
      if (!current() || comparableChecksum(stateStore.getState()) !== adoptedChecksum)
        return baselineBlocked("baseline-adoption-pending", stateStore.getOutbox(owner).length);
      if (meta.primed && !meta.adoptionChecksum) return { ok: true, skipped: true, reason: "already-primed" };
      for (const row of rows) {
        const identity = logicalIdentity(normalizer, row);
        const version = rowVersion(row);
        if (identity && version) stateStore.setRecordVersion?.(identity.domain, identity.recordId, version, owner);
      }
      if (!current()) return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      await baselineStore.setMeta(namespace, { ...meta, primed: true, adoptionChecksum: "", adoptionRevision: null });
      // If storage changed during the asynchronous metadata transaction,
      // quarantine the candidate instead of blessing unknown local edits.
      if (!current()) {
        await baselineStore.setMeta(namespace, { ...meta, primed: false });
        return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      }
      return { ok: true, skipped: false, reason: "baseline-adopted" };
    }

    async function primeBaseline({ force = false, verifiedRead = null } = {}) {
      const owner = workerOwnerId;
      checkReviewOwner(owner);
      const meta = await baselineStore.getMeta(namespace);
      checkReviewOwner(owner);
      if (meta?.primed && !meta.adoptionChecksum && !force) return { ok: true, skipped: true, reason: "already-primed", meta };
      const pending = stateStore.getOutbox(owner);
      if (pending.length) return baselineBlocked(force ? "pending-local-mutations" : "baseline-recovery-required", pending.length);
      if (!force && meta?.adoptionChecksum) return confirmBaselineAdoption({ generation: meta.generation, checksum: meta.checksum });
      const revision = stateStore.getRevision(owner);
      const raw = stateStore.getRaw();
      const current = () => {
        checkReviewOwner(owner);
        return stateStore.getRevision(owner) === revision && stateStore.getRaw() === raw && stateStore.getOutbox(owner).length === 0;
      };

      const manifest = await recordStore.getManifest();
      if (!current()) return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      const generation = manifestGeneration(manifest);
      if (!manifest || generation === null) return baselineBlocked("manifest-missing");
      const rows = await recordStore.list(namespace, { includeDeleted: true });
      if (!current()) return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      const finalManifest = await recordStore.getManifest();
      if (!current()) return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      if (manifestGeneration(finalManifest) !== generation || manifestStage(finalManifest) !== manifestStage(manifest))
        return baselineBlocked("baseline-generation-changed");

      const reconstructed = normalizer.reassembleAuthoritativeSnapshotWithMetadata(rows);
      const checksum = reconstructed.checksum;
      const adoptionChecksum = comparableChecksum(reconstructed.snapshot);
      if (verifiedRead && (verifiedRead.source !== "normalized" || verifiedRead.fallback === true ||
          verifiedRead.generation !== generation || verifiedRead.checksum !== checksum))
        return baselineBlocked("baseline-verified-read-changed");
      const localMatches = comparableChecksum(stateStore.getState()) === adoptionChecksum;
      // Only a verified read destined for hydration/refresh may stage an
      // unmatched snapshot. Ordinary writes cannot manufacture a new ancestor.
      if (!localMatches && !verifiedRead) return baselineBlocked("baseline-local-mismatch");
      if (!current()) return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      await baselineStore.replace(namespace, rows, {
        primed: false,
        generation,
        stage: manifestStage(manifest),
        checksum,
        adoptionChecksum,
        adoptionRevision: revision,
        updatedAt: now()
      });
      if (!current()) return baselineBlocked("baseline-local-state-changed", stateStore.getOutbox(owner).length);
      if (!localMatches) return { ok: true, skipped: false, adoptionPending: true, rows: rows.length, manifest, generation, checksum };
      const adopted = await confirmBaselineAdoption({ generation, checksum });
      if (!adopted.ok) return adopted;
      return { ok: true, skipped: false, rows: rows.length, manifest, generation, checksum };
    }

    function normalizedResultRow(operation, result, at) {
      const source = operation.row || {};
      return {
        namespace: rowNamespace(source) || namespace,
        record_id: rowId(source),
        payload: cloneJson(source.payload, {}),
        payload_checksum: rowChecksum(source),
        record_version: Number(result?.record_version ?? result?.recordVersion),
        deleted_at: operation.type === "delete" ? (result?.deleted_at || at) : null
      };
    }

    async function persistConfirmed(operation, result) {
      const at = now();
      const row = normalizedResultRow(operation, result, at);
      if (!Number.isSafeInteger(row.record_version) || row.record_version < 1) {
        throw new Error("Confirmed normalized write did not return a valid record version.");
      }
      await baselineStore.put(row);
      await rememberLogicalVersion(row);
      return row;
    }

    async function acceptRemoteAsCommitted(operation, remote) {
      await baselineStore.put(remote);
      await rememberLogicalVersion(remote);
      return { ok: true, idempotent: true, remote };
    }

    async function updateLocalAfterCompatibleMerge(operation, mutation, processedRevision, submittedOperation) {
      if (operation.role !== "primary" || operation.row?.payload?.kind === "array_manifest") return false;
      checkReviewOwner(mutation.ownerId);
      const newer = stateStore.getOutbox(mutation.ownerId).some((entry) =>
        entry.domain === mutation.domain && mutationRevision(entry) > processedRevision &&
        (sameLogicalRecord(entry, mutation) || entry.recordId === "$section" || mutation.recordId === "$section")
      );
      const expectedRaw = stateStore.getRaw?.();
      const current = stateStore.getState?.();
      if (!current) throw new Error("Local workspace is unavailable after compatible merge.");
      const recordId = rowId(operation.row);
      let adoptedPayload = operation.row.payload;
      const currentRow = normalizer.mapLegacySnapshot(current).records.find(row => row.record_id === recordId);
      if (!currentRow || !submittedOperation?.row?.payload) throw Object.assign(new Error("Compatible merge predecessor is unavailable locally."), { code: "HH_SYNC_CONFLICT_RETRY" });
      if (newer || rowChecksum(currentRow) !== rowChecksum(submittedOperation.row)) {
        // A newer edit is based on the submitted local value, not the
        // merged remote value. Rebase it before advancing the CAS baseline.
        const rebased = normalizer.mergeNormalizedPayload(submittedOperation.row.payload, currentRow.payload, adoptedPayload);
        if (!rebased?.ok) throw Object.assign(new Error("Newer local edits require conflict reconciliation before the merge baseline can advance."), { code: "HH_SYNC_CONFLICT_RETRY" });
        adoptedPayload = rebased.value;
      }
      const next = normalizer.applyNormalizedPayloadToSnapshot(current, recordId, adoptedPayload);
      const replacement = stateStore.replaceRaw?.(JSON.stringify(next), {
        source: "cloud",
        reason: "record-cas-compatible-merge",
        ownerId: mutation.ownerId,
        expectedRaw,
        notify: true
      });
      if (!replacement?.ok) throw replacement?.error || new Error("Compatible merge could not update the local workspace.");
      return true;
    }

    function atomicInput(operation, expectedVersion) {
      return {
        namespace,
        recordId: rowId(operation.row),
        payload: operation.type === "delete" ? null : operation.row.payload,
        payloadChecksum: operation.type === "delete" ? null : rowChecksum(operation.row),
        expectedVersion,
        deleted: operation.type === "delete"
      };
    }

    function sameBaselineContent(remote, baseline) {
      if (!remote || !baseline) return false;
      const remoteDeleted = rowDeleted(remote);
      const baselineDeleted = rowDeleted(baseline);
      if (remoteDeleted !== baselineDeleted) return false;
      if (remoteDeleted) return true;
      const remoteChecksum = rowChecksum(remote);
      const baselineChecksum = rowChecksum(baseline);
      return Boolean(remoteChecksum && baselineChecksum && remoteChecksum === baselineChecksum);
    }

    async function refreshVersionOnlyBaseline(remote) {
      await baselineStore.put(remote);
      await rememberLogicalVersion(remote);
      return remote;
    }

    async function reconcileConflict(operation, mutation, processedRevision) {
      const recordId = rowId(operation.row);
      const remote = await recordStore.get(namespace, recordId, { includeDeleted: true });
      const baseline = await baselineStore.get(namespace, recordId);

      if (!remote) {
        return { ok: false, conflict: true, fields: ["$record_missing"] };
      }

      if (operation.type === "delete") {
        if (rowDeleted(remote)) return acceptRemoteAsCommitted(operation, remote);
        return { ok: false, conflict: true, fields: ["$delete"] };
      }

      if (rowDeleted(remote)) {
        return { ok: false, conflict: true, fields: ["$record_deleted"] };
      }

      if (rowChecksum(remote) && rowChecksum(remote) === rowChecksum(operation.row)) {
        return acceptRemoteAsCommitted(operation, remote);
      }

      if (sameBaselineContent(remote, baseline) && rowVersion(remote) !== rowVersion(baseline)) {
        await refreshVersionOnlyBaseline(remote);
        try {
          const retry = await recordStore.applyRecordMutation({
            namespace,
            recordId,
            payload: operation.type === "delete" ? null : operation.row.payload,
            payloadChecksum: operation.type === "delete" ? null : rowChecksum(operation.row),
            expectedVersion: rowVersion(remote),
            deleted: operation.type === "delete",
            writerVersion
          });
          const confirmedRow = await persistConfirmed(operation, retry);
          return { ok: true, versionRefreshed: true, row: confirmedRow };
        } catch (error) {
          if (String(error?.code || "") === "HH_SYNC_CONFLICT") {
            return { ok: false, retry: true, fields: ["$concurrent_retry"] };
          }
          throw error;
        }
      }

      if (!baseline?.payload || rowDeleted(baseline)) {
        return { ok: false, conflict: true, fields: ["$baseline"] };
      }

      const merged = normalizer.mergeNormalizedPayload(
        baseline.payload,
        operation.row.payload,
        remote.payload
      );
      if (!merged.ok) {
        return { ok: false, conflict: true, fields: [...merged.conflicts] };
      }

      const mergedChecksum = normalizer.checksumValue(merged.value);
      const retry = await recordStore.applyRecordMutation({
        namespace,
        recordId,
        payload: merged.value,
        payloadChecksum: mergedChecksum,
        expectedVersion: rowVersion(remote),
        deleted: false,
        writerVersion
      });
      const mergedOperation = {
        ...operation,
        row: {
          ...operation.row,
          payload: merged.value,
          payload_checksum: mergedChecksum
        }
      };
      // Keep the pre-merge baseline until the device can adopt the merged
      // payload. If the local write fails after remote commit, a later CAS
      // retry must still reconcile against that original common ancestor.
      await updateLocalAfterCompatibleMerge(mergedOperation, mutation, processedRevision, operation);
      const confirmedRow = await persistConfirmed(mergedOperation, retry);
      return { ok: true, merged: true, row: confirmedRow };
    }

    async function applyOperation(operation, mutation, processedRevision) {
      const recordId = rowId(operation.row);
      const baseline = await baselineStore.get(namespace, recordId);
      if (operation.type === "put" && rowDeleted(baseline) && !(operation.role === "primary" && mutation.restoreVersion && mutation.restoreVersion === rowVersion(baseline))) {
        return { ok: false, conflict: true, fields: ["$record_deleted"] };
      }

      const expectedVersion = rowVersion(baseline);
      try {
        const result = await recordStore.applyRecordMutation({
          namespace,
          recordId,
          payload: operation.type === "delete" ? null : operation.row.payload,
          payloadChecksum: operation.type === "delete" ? null : rowChecksum(operation.row),
          expectedVersion,
          deleted: operation.type === "delete",
          writerVersion
        });
        const row = await persistConfirmed(operation, result);
        return { ok: true, row };
      } catch (error) {
        if (String(error?.code || "") !== "HH_SYNC_CONFLICT") throw error;
        return reconcileConflict(operation, mutation, processedRevision);
      }
    }

    async function persistAtomicResults(entries, response) {
      const results = Array.isArray(response?.operations) ? response.operations : [];
      if (results.length !== entries.length) {
        throw Object.assign(new Error("Atomic normalized write returned an incomplete result set."), {
          code: "HH_SYNC_ATOMIC_RESULT_INCOMPLETE"
        });
      }
      const byId = new Map(results.map((result) => [String(result?.record_id ?? result?.recordId ?? ""), result]));
      for (const entry of entries) {
        const result = byId.get(rowId(entry.operation.row));
        if (!result) {
          throw Object.assign(new Error("Atomic normalized write omitted a committed record."), {
            code: "HH_SYNC_ATOMIC_RESULT_INCOMPLETE"
          });
        }
        await persistConfirmed(entry.operation, result);
      }
    }

    async function reconcileAtomicOperation(operation) {
      const recordId = rowId(operation.row);
      const remote = await recordStore.get(namespace, recordId, { includeDeleted: true });
      const baseline = await baselineStore.get(namespace, recordId);

      if (!remote) {
        if (operation.type === "put" && !baseline) {
          return { ok: true, operation, input: atomicInput(operation, null), merged: false };
        }
        return { ok: false, conflict: true, fields: ["$record_missing"] };
      }

      if (operation.type === "delete") {
        if (rowDeleted(remote)) {
          await acceptRemoteAsCommitted(operation, remote);
          return { ok: true, committed: true, operation, merged: false };
        }
        if (!baseline || rowVersion(remote) !== rowVersion(baseline)) {
          return { ok: false, conflict: true, fields: ["$delete"] };
        }
        return { ok: true, operation, input: atomicInput(operation, rowVersion(remote)), merged: false };
      }

      if (rowDeleted(remote)) {
        return { ok: false, conflict: true, fields: ["$record_deleted"] };
      }

      if (rowChecksum(remote) && rowChecksum(remote) === rowChecksum(operation.row)) {
        await acceptRemoteAsCommitted(operation, remote);
        return { ok: true, committed: true, operation, merged: false };
      }

      if (!baseline) {
        return { ok: false, conflict: true, fields: ["$create"] };
      }
      if (!baseline.payload || rowDeleted(baseline)) {
        return { ok: false, conflict: true, fields: ["$baseline"] };
      }

      if (rowVersion(remote) === rowVersion(baseline)) {
        return { ok: true, operation, input: atomicInput(operation, rowVersion(remote)), merged: false };
      }

      if (sameBaselineContent(remote, baseline)) {
        await refreshVersionOnlyBaseline(remote);
        return {
          ok: true,
          operation,
          input: atomicInput(operation, rowVersion(remote)),
          merged: false,
          versionRefreshed: true
        };
      }

      const merged = normalizer.mergeNormalizedPayload(
        baseline.payload,
        operation.row.payload,
        remote.payload
      );
      if (!merged.ok) {
        return { ok: false, conflict: true, fields: [...merged.conflicts] };
      }

      const mergedChecksum = normalizer.checksumValue(merged.value);
      const mergedOperation = {
        ...operation,
        row: {
          ...operation.row,
          payload: merged.value,
          payload_checksum: mergedChecksum
        }
      };
      return {
        ok: true,
        operation: mergedOperation,
        submittedOperation: operation,
        input: atomicInput(mergedOperation, rowVersion(remote)),
        merged: true
      };
    }

    async function applyAtomicOperations(operations, mutation, processedRevision) {
      const initialEntries = [];
      for (const operation of operations) {
        const baseline = await baselineStore.get(namespace, rowId(operation.row));
        if (operation.type === "put" && rowDeleted(baseline) && !(operation.role === "primary" && mutation.restoreVersion && mutation.restoreVersion === rowVersion(baseline))) {
          return { ok: false, conflict: true, fields: ["$record_deleted"] };
        }
        initialEntries.push({
          operation,
          input: atomicInput(operation, rowVersion(baseline)),
          merged: false
        });
      }

      try {
        const response = await recordStore.applyRecordMutationsAtomic({
          operations: initialEntries.map((entry) => entry.input),
          writerVersion
        });
        await persistAtomicResults(initialEntries, response);
        return { ok: true, atomic: true };
      } catch (error) {
        if (String(error?.code || "") !== "HH_SYNC_CONFLICT") throw error;
      }

      const retryEntries = [];
      for (const operation of operations) {
        const reconciled = await reconcileAtomicOperation(operation);
        if (!reconciled.ok) return reconciled;
        if (!reconciled.committed) retryEntries.push(reconciled);
      }

      if (retryEntries.length) {
        let response;
        try {
          response = await recordStore.applyRecordMutationsAtomic({
            operations: retryEntries.map((entry) => entry.input),
            writerVersion
          });
        } catch (error) {
          if (String(error?.code || "") === "HH_SYNC_CONFLICT") {
            return { ok: false, retry: true, fields: ["$concurrent_retry"] };
          }
          throw error;
        }
        for (const entry of retryEntries) {
          if (entry.merged) {
            await updateLocalAfterCompatibleMerge(entry.operation, mutation, processedRevision, entry.submittedOperation);
          }
        }
        await persistAtomicResults(retryEntries, response);
      }

      return { ok: true, atomic: true, reconciled: true };
    }

    async function processTaskBurstGroup(group) {
      const ownerId = group.latest.ownerId;
      const batchRecordIds = new Set(
        group.originalGroups.map((entry) => String(entry.latest.recordId || ""))
      );
      const currentNowMs = Date.parse(now());
      const unsafePendingTaskMutation = stateStore.getOutbox(ownerId).some((entry) => {
        if (String(entry?.domain || "") !== "tasks") return false;
        const recordId = String(entry?.recordId || "");
        const retryState = String(entry?.retryState || "");
        const nextRetryAt = parseTime(entry?.nextRetryAt);
        return (
          !recordId ||
          recordId.startsWith("$") ||
          !batchRecordIds.has(recordId) ||
          retryState === "conflict" ||
          nextRetryAt > (Number.isFinite(currentNowMs) ? currentNowMs : Date.now())
        );
      });
      if (unsafePendingTaskMutation) {
        return {
          ok: false,
          fallbackSequential: true,
          fields: ["$batch_isolation"]
        };
      }

      const currentState = stateStore.getState?.();
      if (!currentState || typeof currentState !== "object") {
        throw Object.assign(new Error("Local state is unavailable for normalized task batching."), {
          code: "HH_SYNC_LOCAL_STATE_MISSING"
        });
      }

      const baselineRows = await baselineStore.list(namespace);
      const syntheticMutation = {
        ...group.latest,
        domain: "tasks",
        recordId: "$section",
        operation: "update"
      };
      const plan = normalizer.planLogicalMutation(currentState, baselineRows, syntheticMutation);
      if (Array.isArray(plan.conflictFields) && plan.conflictFields.length) {
        return { ok: false, fallbackSequential: true, fields: [...plan.conflictFields] };
      }

      if (!Array.isArray(plan.operations) || plan.operations.length === 0) {
        stateStore.acknowledgeMutations(group.mutationIds, ownerId);
        return {
          ok: true,
          batched: true,
          acknowledged: group.mutationIds.length,
          operations: 0,
          logicalRecords: group.originalGroups.length
        };
      }

      const membershipChange = group.originalGroups.some((entry) =>
        ["create", "delete"].includes(String(entry.latest.operation || ""))
      );
      for (const operation of plan.operations) {
        const payload = operation?.row?.payload;
        if (payload?.kind === "array_item") {
          const logicalId = String(normalizer.logicalIdentityValue(payload.value) || "");
          if (!batchRecordIds.has(logicalId)) {
            return {
              ok: false,
              fallbackSequential: true,
              fields: ["$batch_scope"]
            };
          }
          continue;
        }
        if (payload?.kind === "array_manifest" && membershipChange) continue;
        return {
          ok: false,
          fallbackSequential: true,
          fields: ["$batch_scope"]
        };
      }

      const entries = [];
      for (const operation of plan.operations) {
        const baseline = await baselineStore.get(namespace, rowId(operation.row));
        if (operation.type === "put" && rowDeleted(baseline)) {
          return { ok: false, fallbackSequential: true, fields: ["$record_deleted"] };
        }
        entries.push({
          operation,
          input: atomicInput(operation, rowVersion(baseline)),
          merged: false
        });
      }

      let response;
      try {
        response = await recordStore.applyRecordMutationsAtomic({
          operations: entries.map((entry) => entry.input),
          writerVersion
        });
      } catch (error) {
        if (String(error?.code || "") === "HH_SYNC_CONFLICT") {
          return { ok: false, fallbackSequential: true, fields: ["$batch_cas"] };
        }
        throw error;
      }

      await persistAtomicResults(entries, response);
      stateStore.acknowledgeMutations(group.mutationIds, ownerId);

      return {
        ok: true,
        batched: true,
        acknowledged: group.mutationIds.length,
        operations: plan.operations.length,
        logicalRecords: group.originalGroups.length,
        snapshotManifestDeferred: plan.snapshotManifestChanged
      };
    }

    function acknowledgeCommittedRevision(mutation, processedRevision) {
      const committedIds = stateStore.getOutbox(mutation.ownerId)
        .filter((entry) =>
          sameLogicalRecord(entry, mutation) &&
          mutationRevision(entry) <= processedRevision
        )
        .map((entry) => String(entry.mutationId));
      if (committedIds.length) {
        stateStore.acknowledgeMutations(committedIds, mutation.ownerId);
      }
      return committedIds;
    }

    function repairableOrderConflictGroups(outbox, stage, limit) {
      if (!readAuthoritativeLegacySnapshot || !["shadow", "dual_write"].includes(String(stage || ""))) return [];
      const rows = Array.isArray(outbox) ? outbox : [];
      const latestByDomain = new Map();

      for (const mutation of rows) {
        if (
          String(mutation?.retryState || "") !== "conflict" ||
          String(mutation?.recordId || "") !== "$order" ||
          !mutation?.domain ||
          !mutation?.mutationId
        ) continue;

        const revision = mutationRevision(mutation);
        const newerSameOrder = rows.some((entry) =>
          sameLogicalRecord(entry, mutation) && mutationRevision(entry) > revision
        );
        if (newerSameOrder) continue;

        const key = String(mutation.domain);
        const previous = latestByDomain.get(key);
        if (!previous || mutationRevision(previous) < revision) latestByDomain.set(key, mutation);
      }

      return [...latestByDomain.values()]
        .sort((left, right) =>
          mutationRevision(left) - mutationRevision(right) ||
          String(left.domain).localeCompare(String(right.domain))
        )
        .slice(0, Math.max(1, Number(limit) || DEFAULT_MAX_GROUPS))
        .map((mutation) => ({
          entries: [mutation],
          latest: mutation,
          mutationIds: [String(mutation.mutationId)],
          repairOrderConflict: true
        }));
    }

    async function processGroup(group, stage) {
      const mutation = group.latest;
      const processedRevision = mutationRevision(mutation);
      const currentState = stateStore.getState?.();
      if (!currentState || typeof currentState !== "object") {
        throw Object.assign(new Error("Local state is unavailable for normalized planning."), { code: "HH_SYNC_LOCAL_STATE_MISSING" });
      }

      let planningState = currentState;
      let planningMutation = mutation;
      if (group.repairOrderConflict === true) {
        const legacyRead = await readAuthoritativeLegacySnapshot();
        const authoritativeState = legacyRead?.snapshot || legacyRead;
        if (!authoritativeState || typeof authoritativeState !== "object" || Array.isArray(authoritativeState)) {
          throw Object.assign(new Error("Authoritative legacy snapshot is unavailable for array conflict repair."), {
            code: "HH_SYNC_LEGACY_AUTHORITY_REQUIRED"
          });
        }

        const localChecksum = String(normalizer.mapLegacySnapshot(currentState)?.checksum || "");
        const authoritativeChecksum = String(normalizer.mapLegacySnapshot(authoritativeState)?.checksum || "");
        if (!localChecksum || localChecksum !== authoritativeChecksum) {
          return {
            ok: false,
            conflict: true,
            repairDeferred: true,
            domain: mutation.domain,
            recordId: mutation.recordId,
            fields: ["$order.authority_mismatch"]
          };
        }

        planningState = authoritativeState;
        planningMutation = {
          ...mutation,
          recordId: "$section",
          operation: "update"
        };
      }

      const baselineRows = await baselineStore.list(namespace);
      const plan = normalizer.planLogicalMutation(planningState, baselineRows, planningMutation);

      if (Array.isArray(plan.conflictFields) && plan.conflictFields.length) {
        // A later order-only edit can become eligible while its earlier
        // membership write is in retry/backoff. Retain the order mutation
        // and retry it once its dependencies can commit; never publish
        // references to missing records or acknowledge the edit early.
        if (plan.conflictFields.includes("$order.pending_members") &&
            stateStore.getOutbox(mutation.ownerId).some(entry =>
              entry.domain === mutation.domain && entry.recordId !== "$order" &&
              entry.retryState !== "conflict")) {
          throw Object.assign(new Error("Normalized order is waiting for membership writes."), {
            code: "HH_SYNC_CONFLICT_RETRY"
          });
        }
        stateStore.markMutationRetry(mutation.mutationId, {
          retryState: "conflict",
          lastErrorClass: "cas_conflict",
          conflictFields: plan.conflictFields,
          nextRetryAt: null,
          lastAttemptAt: now()
        }, mutation.ownerId);
        return {
          ok: false,
          conflict: true,
          domain: mutation.domain,
          recordId: mutation.recordId,
          fields: [...plan.conflictFields]
        };
      }

      if (!plan.operations.length) {
        const acknowledgedIds = acknowledgeCommittedRevision(mutation, processedRevision);
        return { ok: true, acknowledged: acknowledgedIds.length, noop: true };
      }

      if (plan.operations.length > 1) {
        const result = await applyAtomicOperations(plan.operations, mutation, processedRevision);
        if (!result.ok) {
          if (result.retry) {
            throw Object.assign(new Error("Normalized record group changed again during conflict reconciliation."), {
              code: "HH_SYNC_CONFLICT_RETRY"
            });
          }
          stateStore.markMutationRetry(mutation.mutationId, {
            retryState: "conflict",
            lastErrorClass: "cas_conflict",
            conflictFields: result.fields,
            nextRetryAt: null,
            lastAttemptAt: now()
          }, mutation.ownerId);
          return {
            ok: false,
            conflict: true,
            domain: mutation.domain,
            recordId: mutation.recordId,
            fields: result.fields
          };
        }
      } else {
        const result = await applyOperation(plan.operations[0], mutation, processedRevision);
        if (!result.ok) {
          if (result.retry) {
            throw Object.assign(new Error("Normalized record changed again during version-drift reconciliation."), {
              code: "HH_SYNC_CONFLICT_RETRY"
            });
          }
          stateStore.markMutationRetry(mutation.mutationId, {
            retryState: "conflict",
            lastErrorClass: "cas_conflict",
            conflictFields: result.fields,
            nextRetryAt: null,
            lastAttemptAt: now()
          }, mutation.ownerId);
          return {
            ok: false,
            conflict: true,
            domain: mutation.domain,
            recordId: mutation.recordId,
            fields: result.fields
          };
        }
      }

      const latestOutbox = stateStore.getOutbox(mutation.ownerId);
      const newer = latestOutbox.some((entry) =>
        sameLogicalRecord(entry, mutation) && mutationRevision(entry) > processedRevision
      );
      const acknowledgedIds = acknowledgeCommittedRevision(mutation, processedRevision);

      return {
        ok: true,
        acknowledged: acknowledgedIds.length,
        newerPending: newer,
        operations: plan.operations.length,
        repairedOrderConflict: group.repairOrderConflict === true,
        snapshotManifestDeferred: plan.snapshotManifestChanged
      };
    }

    function checkReviewOwner(ownerId) {
      options.assertCurrent?.();
      if (!ownerId || ownerId !== workerOwnerId || stateStore.activeOwnerId() !== workerOwnerId) throw Object.assign(new Error("Account changed. Complete verified account activation before synchronization."), { code: "HH_SYNC_ACCOUNT_CHANGED" });
    }

    // Reconstruct only the affected collection. A manifest is an ordering
    // index, never the value of a customer record.
    function collection(rows,domain,verify) {
      const index = rows.find(r=>!rowDeleted(r) && r.payload?.key===domain && r.payload?.kind==="array_manifest");
      const ids = index?.payload.item_record_ids;
      if (!Array.isArray(ids) || new Set(ids).size !== ids.length)
        throw new Error("Incomplete collection index. Refresh before reviewing.");
      const byKey = new Map(rows.map(r=>[rowId(r),r]));
      const items = ids.map(id=>byKey.get(id));
      if (items.some(r=>!r || rowDeleted(r) || r.payload?.key!==domain || r.payload.kind!=="array_item"))
        throw new Error("Incomplete collection. Refresh before reviewing.");
      const records = [...items,index];
      if (verify && records.some(r=>!rowVersion(r) || rowChecksum(r)!==normalizer.checksumValue(r.payload)))
        throw new Error("Cloud collection could not be verified.");
      return {ids, records, values:items.map(r=>r.payload.value),
        version:JSON.stringify(records.map(r=>[rowId(r),rowVersion(r)]))};
    }

    function mergeCollection(review, choice) {
      const {device,server,original} = review.collection;
      const keyed = side=>Object.fromEntries(side.ids.map((id,i)=>["item:"+id,side.values[i]]));
      const local = keyed(device), cloud = keyed(server), base = keyed(original);
      // A reorder alone is never permission to remove another device's additions.
      if (review.recordId==="$order") {
        for (const key of Object.keys(cloud)) if (!(key in local)) local[key]=cloud[key];
      }
      const merged = normalizer.threeWayMergeJson(base,local,cloud,"$",choice).value;
      const preferred = choice==="cloud" ? server : device;
      const keys = new Set([...preferred.ids,...server.ids,...device.ids]);
      return [...keys].filter(k=>Object.hasOwn(merged,"item:"+k)).map(k=>merged["item:"+k]);
    }

    async function reviewConflict(ownerId, mutationId) {
      checkReviewOwner(ownerId);
      const mutation = stateStore.getOutbox(ownerId).find(m=>m.mutationId===mutationId && m.retryState==="conflict");
      if (!mutation) throw new Error("This conflict has changed. Reopen sync review.");
      const {domain,recordId} = mutation;
      const revision = stateStore.getRevision(ownerId);
      const current = stateStore.getState();
      const baseline = await baselineStore.list(namespace);
      checkReviewOwner(ownerId);
      const matches = row => {
        const id = logicalIdentity(normalizer,row);
        return id?.domain === domain && id.recordId === recordId;
      };
      const base = baseline.find(matches);
      const mapped = normalizer.mapLegacySnapshot(current).records;
      if ((recordId==="$order" || recordId==="$section") && Array.isArray(current[domain])) {
        const remoteRows = await recordStore.list(namespace,{includeDeleted:true});
        checkReviewOwner(ownerId);
        if (revision!==stateStore.getRevision(ownerId)) throw new Error("Local changes detected. Reopen review.");
        const device = collection(mapped,domain,false);
        const server = collection(remoteRows,domain,true);
        const original = collection(baseline,domain,false);
        return {ownerId,mutationId,domain,recordId,revision,version:server.version,
          key:rowId(server.records.at(-1)), collection:{device,server,original},
          local:device.values,cloud:server.values,base:original.values,name:domain+" records and order"};
      }
      const local = mapped.find(matches);
      const key = rowId(local || base);
      if (!key) throw new Error("Record identity unavailable. Your edits are protected.");
      const remote = await recordStore.get(namespace,key,{includeDeleted:true});
      checkReviewOwner(ownerId);
      if (!remote || !rowVersion(remote) || (!rowDeleted(remote) && (!matches(remote) ||
          normalizer.checksumValue(remote.payload) !== rowChecksum(remote))))
        throw new Error("Cloud identity or version could not be verified. Reconnect before reviewing.");
      if (revision !== stateStore.getRevision(ownerId)) throw new Error("Local changes detected. Reopen sync review.");
      let membership = null;
      if (recordId !== "$section" && (rowDeleted(remote) || !local || !base)) {
        const index = baseline.find(row => row.payload?.kind === "array_manifest" && row.payload.key === domain) ||
          normalizer.mapLegacySnapshot(current).records.find(row => row.payload?.kind === "array_manifest" && row.payload.key === domain);
        if (index) membership = await recordStore.get(namespace,rowId(index),{includeDeleted:true});
        checkReviewOwner(ownerId);
        if (!membership || rowDeleted(membership) || !rowVersion(membership) ||
            normalizer.checksumValue(membership.payload)!==rowChecksum(membership) ||
            membership.payload.item_record_ids.includes(key) === rowDeleted(remote))
          throw new Error("Record membership changed. Refresh and review again.");
      }
      const value = row => !row || rowDeleted(row) ? undefined : row.payload?.value;
      const left = value(local), right = value(remote);
      return {mutationId, ownerId, domain, recordId, revision, key, version:rowVersion(remote),
        local:left, cloud:right, base:value(base), remote, membership, fields:mutation.lastConflictFields || [],
        name:left?.name || right?.name || left?.title || right?.title || left?.litterName || right?.litterName || domain};
    }

    async function resolveConflict(review, choice) {
      if (!["local","cloud"].includes(choice)) throw new Error("Select the device or cloud value.");
      const {ownerId,mutationId,domain,recordId} = review;
      const fresh = await reviewConflict(ownerId,mutationId);
      checkReviewOwner(ownerId);
      if (fresh.revision !== review.revision || fresh.version !== review.version ||
          fresh.key !== review.key || fresh.domain !== domain || fresh.recordId !== recordId ||
          JSON.stringify(fresh.local)!==JSON.stringify(review.local) || JSON.stringify(fresh.cloud)!==JSON.stringify(review.cloud))
        throw new Error("The record changed. Review the new values first.");
      // Preserve the complete pre-choice device snapshot independently of
      // the outbox. Browser recovery storage is account-scoped and bounded.
      if (options.preserveReview) {
        const preserved = await options.preserveReview(ownerId, JSON.stringify(stateStore.getState()));
        checkReviewOwner(ownerId);
        if (preserved !== true) throw new Error("Could not preserve a recovery snapshot. No conflict choice was applied.");
        if (stateStore.getRevision(ownerId) !== fresh.revision)
          throw new Error("Local changes detected during backup. Reopen review.");
      }
      const next = stateStore.getState();
      let value = fresh[choice];
      if (fresh.base !== undefined && fresh.local !== undefined && fresh.cloud !== undefined)
        value = normalizer.threeWayMergeJson(fresh.base,fresh.local,fresh.cloud,"$",choice).value;
      if (fresh.collection) {
        next[domain] = mergeCollection(fresh,choice);
      } else if (recordId === "$section") {
        if (value === undefined) delete next[domain]; else next[domain] = value;
      } else {
        const rows = next[domain];
        if (!Array.isArray(rows)) throw new Error("This collection is unavailable.");
        const index = rows.findIndex(item=>normalizer.logicalIdentityValue(item)===recordId);
        if (value === undefined) {
          if (index>=0) rows.splice(index,1);
        } else {
          if (normalizer.logicalIdentityValue(value)!==recordId) throw new Error("The selected record identity differs.");
          if (index<0) rows.push(value); else rows[index]=value;
        }
      }
      // Order is intentional: an interruption leaves a blocked mutation until
      // both the selected local value and reviewed CAS baseline are durable.
      if (options.commitReview ? !options.commitReview(next) : !stateStore.commit(next,{source:"local",reason:"conflict-review"}).ok)
        throw new Error("Could not save your choice. The conflict is still protected.");
      const revision = stateStore.getRevision(ownerId);
      if (fresh.membership) await baselineStore.put(fresh.membership);
      if (fresh.collection) {
        for (const row of fresh.collection.server.records) await baselineStore.put(row);
      } else await baselineStore.put(fresh.remote);
      checkReviewOwner(ownerId);
      if (stateStore.getRevision(ownerId)!==revision || !stateStore.resumeConflict(mutationId,ownerId,
          !fresh.collection && rowDeleted(fresh.remote) && value !== undefined ? fresh.version : null))
        throw new Error("Review interrupted. Reopen the conflict to continue.");
      return true;
    }

    async function drain(options = {}) {
      if (!online()) {
        return { ok: true, skipped: true, reason: "offline", processed: 0, succeeded: 0, failed: 0, conflicts: 0 };
      }

      const owner = options.ownerId || workerOwnerId;
      checkReviewOwner(owner);
      // A clean read needs no mutation baseline. This allows a verified
      // refresh to recover an abandoned staged baseline without authorizing
      // a write. Any pending edit still requires a trustworthy ancestor.
      if (!stateStore.getOutbox(owner).length) {
        // Preserve normal shadow/dual-write initialization on an unchanged
        // workspace. A failed clean prime does not authorize any mutation,
        // but can be followed by a verified authoritative read.
        await primeBaseline();
        checkReviewOwner(owner);
        const manifest = await recordStore.getManifest();
        checkReviewOwner(owner);
        if (!stateStore.getOutbox(owner).length) {
          const stage = manifestStage(manifest);
          const enabled = ["shadow", "dual_write", "normalized"].includes(stage);
          return { ok: enabled, skipped: !enabled, reason: enabled ? null : "stage-disabled", stage, processed: 0, succeeded: 0, failed: 0, conflicts: 0, pending: 0 };
        }
      }
      const primed = await primeBaseline();
      if (!primed.ok) return { ...primed, processed: 0, succeeded: 0, failed: 0, conflicts: 0 };

      const manifest = primed.manifest || await recordStore.getManifest();
      const stage = String(manifest?.cutover_stage ?? manifest?.cutoverStage ?? (await baselineStore.getMeta(namespace))?.stage ?? "");
      if (!["shadow", "dual_write", "normalized"].includes(stage)) {
        return { ok: true, skipped: true, reason: "stage-disabled", stage, processed: 0, succeeded: 0, failed: 0, conflicts: 0 };
      }

      const currentState = stateStore.getState?.();
      if (!currentState || typeof currentState !== "object") {
        return { ok: false, skipped: true, reason: "local-state-missing", processed: 0, succeeded: 0, failed: 0, conflicts: 0 };
      }

      const nowMs = Date.parse(now());
      checkReviewOwner(owner);
      const pendingOutbox = stateStore.getOutbox(owner);
      // Older clients could queue cloud deletes from the device-only reset.
      // A blank snapshot plus deletes cannot be safely drained automatically.
      // Preserve the queue and require explicit recovery instead.
      if ((!currentState.profile || !String(currentState.profile.operationName || "").trim()) &&
          (pendingOutbox.some(entry => entry.domain === "profile" && entry.operation === "delete") ||
           (Object.keys(currentState).length === 0 && pendingOutbox.some(entry => entry.operation === "delete")))) {
        return { ok: false, skipped: true, reason: "local-reset-recovery-required", stage, processed: 0, succeeded: 0, failed: 0, conflicts: 0, pending: pendingOutbox.length };
      }
      const groupLimit = options.maxGroups || maxGroups;
      const repairGroups = repairableOrderConflictGroups(pendingOutbox, stage, groupLimit);
      const plannedGroups = [
        ...repairGroups,
        ...groupPendingMutations(
          pendingOutbox,
          Number.isFinite(nowMs) ? nowMs : Date.now(),
          groupLimit
        )
      ].slice(0, Math.max(1, Number(groupLimit) || DEFAULT_MAX_GROUPS));
      const groups = coalesceTaskBurstGroups(plannedGroups);
      const summary = {
        ok: true,
        skipped: false,
        stage,
        processed: 0,
        succeeded: 0,
        failed: 0,
        conflicts: 0,
        results: []
      };

      async function processStandardGroup(group) {
        try {
          const result = await processGroup(group, stage);
          summary.results.push({
            domain: group.latest.domain,
            recordId: group.latest.recordId,
            ...result
          });
          if (result.ok) summary.succeeded += 1;
          else {
            summary.failed += 1;
            if (result.conflict) summary.conflicts += 1;
          }
        } catch (error) {
          const errorClass = classifyFailure(error);
          const retryCount = Number(group.latest.retryCount || 0);
          const delay = retryDelayMs(retryCount, baseBackoffMs, maxBackoffMs);
          const nextRetryAt = new Date((Number.isFinite(nowMs) ? nowMs : Date.now()) + delay).toISOString();
          stateStore.markMutationRetry(group.latest.mutationId, {
            retryState: "retry",
            lastErrorClass: errorClass,
            nextRetryAt,
            lastAttemptAt: now()
          }, group.latest.ownerId);
          summary.failed += 1;
          summary.results.push({
            ok: false,
            domain: group.latest.domain,
            recordId: group.latest.recordId,
            errorClass,
            retryAt: nextRetryAt
          });
        }
      }

      for (const group of groups) {
        summary.processed += 1;

        if (!group.taskBurst) {
          await processStandardGroup(group);
          continue;
        }

        try {
          const result = await processTaskBurstGroup(group);
          if (result.fallbackSequential) {
            summary.processed += Math.max(0, group.originalGroups.length - 1);
            for (const originalGroup of group.originalGroups) {
              await processStandardGroup(originalGroup);
            }
            continue;
          }

          summary.results.push({
            domain: "tasks",
            recordId: "$section",
            ...result
          });
          if (result.ok) summary.succeeded += group.originalGroups.length;
          else summary.failed += group.originalGroups.length;
        } catch (error) {
          const errorClass = classifyFailure(error);
          const retryAtBase = Number.isFinite(nowMs) ? nowMs : Date.now();
          for (const originalGroup of group.originalGroups) {
            const retryCount = Number(originalGroup.latest.retryCount || 0);
            const delay = retryDelayMs(retryCount, baseBackoffMs, maxBackoffMs);
            const nextRetryAt = new Date(retryAtBase + delay).toISOString();
            stateStore.markMutationRetry(originalGroup.latest.mutationId, {
              retryState: "retry",
              lastErrorClass: errorClass,
              nextRetryAt,
              lastAttemptAt: now()
            }, originalGroup.latest.ownerId);
          }
          summary.failed += group.originalGroups.length;
          summary.results.push({
            ok: false,
            domain: "tasks",
            recordId: "$section",
            batched: true,
            errorClass
          });
        }
      }

      checkReviewOwner(owner);
      summary.pending = stateStore.getOutbox(owner).length;
      summary.ok = summary.failed === 0;
      return summary;
    }

    return Object.freeze({
      version: VERSION,
      release: RELEASE,
      writerVersion,
      namespace,
      primeBaseline: options => exclusive(() => primeBaseline(options)),
      confirmBaselineAdoption: options => exclusive(() => confirmBaselineAdoption(options)),
      reviewConflict,
      resolveConflict: (review, choice) => exclusive(() => resolveConflict(review, choice)),
      drain: options => exclusive(() => drain(options)),
      classifyFailure,
      retryDelayMs
    });
  }

  return Object.freeze({
    version: VERSION,
    release: RELEASE,
    defaultWriterVersion: DEFAULT_WRITER_VERSION,
    groupPendingMutations,
    coalesceTaskBurstGroups,
    classifyFailure,
    retryDelayMs,
    create
  });
});
