"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {spawn,spawnSync}=require("node:child_process");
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


// Run only on the dedicated loopback CI database. Two separate sessions are
// required to prove that a blocked grouped writer does not own record locks.
test("Phase 05 concurrent grouped CAS and legacy writes use the manifest fence",{
 skip:process.env.HH_RECOVERY_POSTGRES_CI!=="1",timeout:60000
},async()=>{
 assert.ok(["127.0.0.1","localhost","::1"].includes(process.env.PGHOST),"isolated loopback PostgreSQL required");
 assert.equal(process.env.PGDATABASE,"herdharbor_s19_restore","dedicated CI database required");
 const schema="hh_phase05_ci_"+process.pid;
 const uid="00000000-0000-4000-8000-000000000053";
 const app=schema+"_group";
 const children=[];
 const ps=(sql,opts={})=>spawnSync("psql",["-X","-qAt","-v","ON_ERROR_STOP=1"],{
   input:sql,encoding:"utf8",timeout:8000,env:process.env,...opts
 });
 function ok(sql){
   const out=ps(sql);
   assert.equal(out.error,undefined,out.error?.message);
   assert.equal(out.status,0,[out.stderr,out.stdout].join("\n"));
   return out.stdout.trim();
 }
 const body=migration.replace(/^begin;\s*/im,"").replace(/\ncommit;\s*$/i,"")
   .replace(/^(?:revoke all|grant execute) on function .*;\s*$/gim,"")
   .replaceAll("public.",schema+".")
   .replaceAll("auth.uid()","nullif(current_setting('herdharbor.phase05_fixture_uid',true),'')::uuid")
   .replace("n.nspname = 'public'","n.nspname = '"+schema+"'");
 const setup=fixture.slice(0,fixture.indexOf("do $phase05$"))
   .replaceAll("create temp table ","create table "+schema+".")
   .replaceAll("pg_temp.",schema+".")
   .replace("-- HH_PHASE05_MIGRATION",()=>body);
 function session(label){
   const child=spawn("psql",["-X","-qAt","-v","ON_ERROR_STOP=1"],{
     env:{...process.env,PGAPPNAME:label},stdio:["pipe","pipe","pipe"]
   });
   const state={child,stdout:"",stderr:"",status:null,error:null,done:null};
   state.done=new Promise(resolve=>{
     child.on("error",err=>{state.error=err;resolve();});
     child.on("close",status=>{state.status=status;resolve();});
   });
   child.stdout.on("data",b=>{state.stdout+=b.toString();});
   child.stderr.on("data",b=>{state.stderr+=b.toString();});
   child.stdin.on("error",()=>{});
   children.push(state);return state;
 }
 async function waitFor(check,message){
   const end=Date.now()+12000;
   while(Date.now()<end){
     if(check())return;
     await new Promise(resolve=>setTimeout(resolve,100));
   }
   throw new Error(message);
 }
 try{
   ok("BEGIN; CREATE SCHEMA "+schema+"; "+setup+" COMMIT;");
   ok("INSERT INTO "+schema+".herdharbor_sync_manifest(user_id,cutover_stage,sync_generation,metadata) VALUES('"+uid+"','dual_write',3,'{\"normalized_writer_ready\":true,\"normalized_writer_version\":\"record-cas-v1\",\"legacy_recovery_lock\":false}'); INSERT INTO "+schema+".herdharbor_sync_records(user_id,namespace,record_id,payload,payload_checksum) VALUES('"+uid+"','legacy-state','a','{\"value\":1}','one'); INSERT INTO "+schema+".herdharbor_user_data(user_id,app_state) VALUES('"+uid+"','{}');");
   const holder=session(schema+"_holder");
   holder.child.stdin.write("SET statement_timeout='20s'; BEGIN; SELECT user_id FROM "+schema+".herdharbor_sync_manifest WHERE user_id='"+uid+"' FOR UPDATE; SELECT 'HH_PHASE05_READY';\n");
   await waitFor(()=>holder.stdout.includes("HH_PHASE05_READY"),"manifest holder did not acquire lock: "+holder.stderr);
   const group=session(app);
   group.child.stdin.end("SET statement_timeout='20s'; SELECT set_config('herdharbor.phase05_fixture_uid','"+uid+"',false); SELECT "+schema+".herdharbor_sync_apply_record_group_internal_v184('[{\"namespace\":\"legacy-state\",\"record_id\":\"a\",\"expected_version\":1,\"payload\":{\"value\":2},\"payload_checksum\":\"two\"}]','record-cas-v1');\n");
   await waitFor(()=>ok("SELECT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE a.application_name='"+app+"' AND a.wait_event_type='Lock' AND cardinality(pg_blocking_pids(a.pid))>0);")==="t","grouped CAS did not wait on manifest");
   // Under the old record-first ordering this NOWAIT probe fails: the
   // grouped writer owns the animal row while waiting for the manifest.
   ok("BEGIN; SELECT record_id FROM "+schema+".herdharbor_sync_records WHERE user_id='"+uid+"' AND record_id='a' FOR UPDATE NOWAIT; ROLLBACK;");
   const legacy=ps("SET statement_timeout='3s'; UPDATE "+schema+".herdharbor_user_data SET app_state='{\"stale\":true}' WHERE user_id='"+uid+"';");
   assert.equal(legacy.error,undefined,legacy.error?.message);
   assert.notEqual(legacy.status,0,"contended legacy write must fail closed");
   assert.match(legacy.stderr,/HH_SYNC_LEGACY_WRITE_RETRY/);
   assert.equal(ok("SELECT app_state::text FROM "+schema+".herdharbor_user_data WHERE user_id='"+uid+"';"),"{}");
   holder.child.stdin.end("COMMIT;\n");
   await holder.done;await group.done;
   assert.equal(holder.status,0,holder.stderr);
   assert.equal(group.status,0,group.stderr);
   assert.match(group.stdout,/"ok": true/);
   assert.equal(ok("SELECT payload->>'value' FROM "+schema+".herdharbor_sync_records WHERE user_id='"+uid+"' AND record_id='a';"),"2");
   assert.equal(ok("SELECT sync_generation FROM "+schema+".herdharbor_sync_manifest WHERE user_id='"+uid+"';"),"4");
 }finally{
   for(const state of children)if(state.status===null)state.child.kill("SIGTERM");
   await Promise.all(children.map(state=>state.done));
   const clean=ps("DROP SCHEMA IF EXISTS "+schema+" CASCADE;");
   assert.equal(clean.status,0,clean.stderr);
 }
});

test("Phase 05 single CAS and revision-only shadow batch use the same manifest-first contract",()=>{
 const single=definition("herdharbor_sync_apply_record_internal_v184");
 assert.ok(single.indexOf("for update;")>single.indexOf("from public.herdharbor_sync_manifest"));
 assert.ok(single.indexOf("for update;")<single.indexOf("update public.herdharbor_sync_records"));
 const batch=definition("herdharbor_sync_apply_batch");
 assert.match(batch,/for update nowait;[\s\S]*v_source_revision is distinct from v_live_revision/);
 assert.match(batch,/v_stage_changed or v_source_changed then 1/);
 const verify=definition("herdharbor_sync_mark_verified");
 assert.ok(verify.indexOf("for update nowait;")<verify.indexOf("v_verified_at := greatest(pg_catalog.clock_timestamp(), v_live_revision)"));
});
