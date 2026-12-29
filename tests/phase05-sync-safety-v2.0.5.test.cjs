"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
const migration=fs.readFileSync(path.join(__dirname,"../supabase/v2.0.5-phase05-sync-safety.sql"),"utf8");
const fixture=fs.readFileSync(path.join(__dirname,"../supabase/tests/phase05-sync-safety-fixture.sql"),"utf8");
function definition(name){
 const start=migration.indexOf("create or replace function public."+name+"(");
 const end=migration.indexOf("\n$$;",start);
 assert.ok(start>=0&&end>start);
 return migration.slice(start,end+4);
}
test("Phase 05 grouped CAS locks the manifest before touching any normalized record",()=>{
 const body=definition("herdharbor_sync_apply_record_group_internal_v184");
 const lock=body.indexOf("for update;");
 assert.ok(lock>body.indexOf("from public.herdharbor_sync_manifest"));
 assert.ok(lock<body.indexOf("for v_operation in"));
 assert.match(migration,/revoke all on function public\.herdharbor_sync_apply_record_group_internal_v184\(jsonb,text\) from public,anon,authenticated/);
});
test("Phase 05 normalized-only recovery fails before any lock or legacy write",()=>{
 const body=definition("herdharbor_sync_materialize_legacy_recovery");
 assert.ok(body.indexOf("HH_S20_NORMALIZED_ONLY_ROLLBACK_FORBIDDEN")<body.indexOf("update public.herdharbor_sync_manifest"));
 assert.ok(body.indexOf("HH_S20_NORMALIZED_ONLY_ROLLBACK_FORBIDDEN")<body.indexOf("insert into public.herdharbor_user_data"));
});
test("Phase 05 activation requires exact fresh legacy revision under nonblocking row locks",()=>{
 const body=definition("herdharbor_sync_activate_normalized_authority");
 assert.match(definition("herdharbor_block_legacy_write_after_normalized"),/for update nowait;[\s\S]*HH_SYNC_LEGACY_WRITE_RETRY/);
 assert.match(body,/for update nowait;[\s\S]*v_live_revision is distinct from v_source_revision/);
 assert.ok(body.indexOf("HH_SYNC_LEGACY_REVISION_CHANGED")<body.indexOf("update public.herdharbor_sync_manifest"));
 assert.match(definition("set_herdharbor_updated_at"),/greatest\(pg_catalog\.clock_timestamp\(\), old\.updated_at \+ interval '1 microsecond'\)/);
 assert.doesNotMatch(migration,/delete\s+from\s+public\.|truncate\s+table|drop\s+table/i);
});
function fixtureQuery(){
 const body=migration.replace(/^begin;\s*/im,"").replace(/\ncommit;\s*$/i,"")
  .replace(/^(?:revoke all|grant execute) on function .*;\s*$/gim,"")
  .replaceAll("public.","pg_temp.")
  .replaceAll("auth.uid()","nullif(current_setting('herdharbor.phase05_fixture_uid',true),'')::uuid")
  .replace("n.nspname = 'public'","n.oid = pg_catalog.pg_my_temp_schema()");
 return "BEGIN;\n"+fixture.replace("-- HH_PHASE05_MIGRATION",()=>body)+"\nROLLBACK;";
}
test("Phase 05 disposable PostgreSQL enforces recovery eligibility, atomic CAS and fresh cutover",{skip:process.env.HH_RECOVERY_POSTGRES_CI!=="1"},()=>{
 const run=spawnSync("psql",["-X","-v","ON_ERROR_STOP=1","-q"],{input:fixtureQuery(),encoding:"utf8",timeout:45000,env:process.env});
 assert.equal(run.error,undefined,run.error?.message);
 assert.equal(run.status,0,[run.stderr,run.stdout].join("\n").slice(0,6000));
});
