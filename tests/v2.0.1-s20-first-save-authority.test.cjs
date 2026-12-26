"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "..", "herdharbor-cloud.js"), "utf8");
const start = src.indexOf("  async function syncNow() {");
const end = src.indexOf("    const raw = activeStateRaw();", start);
assert.ok(start > 0 && end > start, "normalized save switch must be extractable");
const initialSaveSource = src.slice(start, end) +
  "\n    return 'legacy-fallthrough';\n  }";

function harness(options = {}) {
  let authorized = options.authorized === true;
  let normalizedWrites = 0;
  let statusCalls = 0;
  let legacyMarkerCleared = 0;
  let legacySourceChecks = 0;
  let normalizedReadChecks = 0;
  let dirtyMarker = options.dirty === false ? null : "1";
  const states = [];
  const identity = "new-breeder-account";
  const getItem = { call(_storage, key) {
    if (key === "dirty-" + identity) return dirtyMarker;
    if (key === "version-" + identity) return options.legacyVersion || null;
    return null;
  }};
  const deps = [
    "session", "captureAccountOperation", "isAccountOperationCurrent", "pendingSync",
    "originalGetItem", "localStorage", "dirtyKey", "normalizedRolloutStage",
    "normalizedAuthorityActive", "refreshNormalizedAuthorityIfEligible", "setSyncState",
    "normalizedOutboxPending", "deferNormalizedDualWriteCleanup", "clearTimeout",
    "syncTimer", "syncDebounceStartedAt", "normalizedRollout", "versionKey",
    "getNormalizedSyncCohortStatus", "safeStorageRemove", "canonicalStateStore",
    "fetchCloudRecord", "activeStateRaw", "sameState", "recordVerifiedNormalizedSync", "console"
  ];
  const vals = [
    { user: { id: identity } }, ()=>({}), ()=>true, options.pending === true ? { rawValue:"{}" } : null,
    getItem, {}, id=>"dirty-"+id, ()=>options.localStage || "legacy",
    ()=>authorized, async()=>{
      if (options.refreshSuccess !== false) authorized = true;
      return authorized;
    }, (message,status)=>states.push({message,status}),
    ()=>false, ()=>{}, ()=>{}, null, 0,
    {
      syncNormalizedNow: async()=>{
        normalizedWrites++;
        return options.normalizedResult || {ok:true,reason:null};
      },
      refreshAuthoritative: async()=>{
        normalizedReadChecks++;
        return {ok:true,source:"normalized",snapshot:{profile:{operationName:"Test"},animals:[]}};
      }
    },
    id=>"version-"+id,
    async()=>{
      statusCalls++;
      if (options.statusError) throw new Error("offline");
      return options.serverStatus === undefined
        ? {stage:"normalized",schemaVerified:true}
        : options.serverStatus === null
          ? null
          : {schemaVerified:true,...options.serverStatus};
    },
    () => {legacyMarkerCleared++;dirtyMarker=null;},
    { getOutbox: () => options.noOutbox ? [] : [{mutationId:"first-edit"}] },
    async () => {
      legacySourceChecks++;
      if (options.legacySourceThrows) throw new Error("legacy source read failed");
      return options.legacyMissing
        ? { data: null, error: null }
        : options.legacySourceError
          ? { data: null, error: { message: "unavailable" } }
          : { data: { app_state: {}, updated_at: "2026-10-20T10:00:00Z" }, error: null };
    },
    () => JSON.stringify({profile:{operationName:"Test"},animals:[]}),
    () => options.matched === true,
    () => true,
    {warn:()=>{}}
  ];
  const execute = new Function(...deps, initialSaveSource + "\nreturn syncNow;")(...vals);
  return {
    execute, states,
    get stats(){return {statusCalls, normalizedWrites,legacyMarkerCleared,legacySourceChecks,normalizedReadChecks};}
  };
}

test("S20 cold normalized-only signup selects record CAS, never legacy, even for an early dirty edit", async()=>{
  const h=harness({dirty:true,localStage:"legacy",serverStatus:{stage:"normalized"}});
  const result=await h.execute();
  assert.equal(result,true);
  assert.equal(h.stats.statusCalls,1);
  assert.equal(h.stats.normalizedWrites,1);
  assert.equal(h.stats.legacyMarkerCleared,1);
  assert.match(h.states.at(-1).message,/Saved to cloud/);
});

test("S20 never interprets a missing authority RPC as permission for legacy full-state write",async()=>{
  const h=harness({statusError:true});
  assert.equal(await h.execute(),false);
  assert.equal(h.stats.normalizedWrites,0);
  assert.equal(h.stats.legacyMarkerCleared,0);
  assert.match(h.states.at(-1).message,/authority could not be verified/i);
});

test("S20 refuses first-save legacy fallback on unverified or malformed server status",async()=>{
  for (const serverStatus of [
    {stage:"legacy",schemaVerified:false},
    {stage:"normalized",schemaVerified:false},
    {stage:"unknown"}, null
  ]) {
    const h=harness({serverStatus});
    assert.equal(await h.execute(),false);
    assert.equal(h.stats.normalizedWrites,0);
    assert.match(h.states.at(-1).message,/authority could not be verified/i);
  }
});
test("S20 status normalizer requires an explicit server stage before schema can be trusted",()=>{
  assert.match(src,/schemaVerified: data\?\.schema_verified === true &&\s*\["legacy", "shadow", "dual_write", "normalized"\]\.includes\(String\(data\?\.stage \|\| ""\)\)/);
});
test("S20 normalized authority that cannot initialize stays fail-closed",async()=>{
  const h=harness({refreshSuccess:false});
  assert.equal(await h.execute(),false);
  assert.equal(h.stats.normalizedWrites,0);
  assert.match(h.states.at(-1).message,/Normalized record authority/);
});

test("S21 normalized authority loss never falls through to legacy full-snapshot writer",async()=>{
  const h=harness({
    serverStatus:{stage:"normalized"},
    normalizedResult:{ok:false,reason:"normalized-not-authoritative"},
    dirty:false
  });
  const result=await h.execute();
  assert.equal(result,false);
  assert.equal(h.stats.normalizedWrites,1);
  assert.equal(h.stats.legacyMarkerCleared,0);
  assert.match(h.states.at(-1).message,/authority changed/i);
});

test("S20 verified legacy stage can still preserve first legacy save",async()=>{
  const h=harness({serverStatus:{stage:"legacy"},localStage:"legacy"});
  assert.equal(await h.execute(),"legacy-fallthrough");
  assert.equal(h.stats.statusCalls,1);
  assert.equal(h.stats.normalizedWrites,0);
});

test("S22 first-save blocks creating a new legacy cloud row for an existing Auth-only account", async()=>{
  for (const options of [
    {legacyMissing:true},
    {legacySourceError:true},
    {legacySourceThrows:true}
  ]) {
    const h=harness({serverStatus:{stage:"legacy"},...options});
    assert.equal(await h.execute(),false);
    assert.equal(h.stats.normalizedWrites,0);
    assert.equal(h.stats.legacySourceChecks,1);
    assert.match(h.states.at(-1).message,/no verified cloud save baseline/i);
  }
});

test("S22 legacy-first-save fallback remains available only after an actual legacy snapshot is verified",async()=>{
  const h=harness({serverStatus:{stage:"legacy"},localStage:"legacy"});
  assert.equal(await h.execute(),"legacy-fallthrough");
  assert.equal(h.stats.legacySourceChecks,1);
});

test("S20 cached legacy CAS revision still requires current server authority confirmation",async()=>{
  const h=harness({serverStatus:{stage:"legacy"},legacyVersion:"2026-10-20T12:00:00Z"});
  assert.equal(await h.execute(),"legacy-fallthrough");
  assert.equal(h.stats.statusCalls,1);
});

test("S20 confirmed normalized save clears old dirty marker only after a successful record sync",async()=>{
  const h=harness({normalizedResult:{ok:false,reason:"record-conflict"}});
  assert.equal(await h.execute(),false);
  assert.equal(h.stats.normalizedWrites,1);
  assert.equal(h.stats.legacyMarkerCleared,0);
});

test("S20 never claims a normalized save for an unmatched legacy dirty marker", async()=>{
  const h=harness({noOutbox:true});
  const result=await h.execute();
  assert.equal(result,false);
  assert.equal(h.stats.normalizedWrites,0);
  assert.equal(h.stats.legacyMarkerCleared,0);
  assert.match(h.states.at(-1).message,/local recovery is required/i);
});

test("S20 a stranded legacy marker is cleared only after normalized readback matches an unchanged local snapshot", async () => {
  const h = harness({noOutbox:true,matched:true});
  assert.equal(await h.execute(),true);
  assert.equal(h.stats.normalizedReadChecks,1);
  assert.equal(h.stats.legacyMarkerCleared,2);
  assert.equal(h.stats.normalizedWrites,1);
  assert.match(h.states.at(-1).message,/Saved to cloud/);
});

test("an empty normalized drain alone never confirms an explicit cloud save",async()=>{
  const h=harness({dirty:false,noOutbox:true,normalizedResult:{ok:true,drain:{succeeded:0}}});
  assert.equal(await h.execute(),false);
  assert.equal(h.stats.normalizedReadChecks,1);
  assert.equal(h.stats.legacyMarkerCleared,0);
  assert.doesNotMatch(h.states.at(-1).message,/Saved to cloud/);
});
