"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const vm=require("node:vm");
const {spawn,spawnSync}=require("node:child_process");
const {transformSync}=require("esbuild");
const root=path.join(__dirname,"..");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
const migration=read("supabase/v2.0.5-transfer-capacity-acceptance.sql");
const edge=read("supabase/functions/animal-transfer/index.ts");
const fn="public.herdharbor_direct_transfer_accept_checked";
const signature="(uuid,uuid,integer,integer,text,bigint,timestamptz,jsonb)";
const enabled=process.env.HH_RECOVERY_POSTGRES_CI==="1";
test("transfer capacity is service-role only and uses the serialized canonical receipt transaction",()=>{
  assert.match(migration,/security invoker/i);
  assert.match(migration,/pg_advisory_xact_lock/);
  assert.match(migration,/sync_generation.*into v_stage,v_generation/s);
  assert.match(migration,/revoke all on function .* from public,anon,authenticated/);
  assert.match(migration,/grant execute on function .* to service_role/);
  assert.match(edge,/admin\.rpc\("herdharbor_direct_transfer_accept_checked"/);
  assert.match(edge,/p_imported_receipts:imported/);
  assert.doesNotMatch(edge,/\.update\(\{\s*status:\s*"accepted"/);
});

function capacityHarness({stage="normalized",records=[],legacy=null,limit=5}={}){
  const context={console,fetch:async()=>({ok:true,json:async()=>({maxActiveAnimals:limit})}),
    Deno:{env:{get:()=>""}}};
  vm.createContext(context);
  vm.runInContext(read("breeding-scheduling-v2.0.3.js"),context);
  vm.runInContext(read("herdharbor-membership-v1.6.1.js"),context);
  const start=edge.indexOf("async function readCapacity("),end=edge.indexOf("async function authoritativeTransferAnimals",start);
  assert.ok(start>=0&&end>start);
  const cleanDeclaration=edge.split("\n").find(line=>line.startsWith("const clean = "));
  assert.ok(cleanDeclaration,"Edge sanitizer declaration missing");
  vm.runInContext(transformSync(cleanDeclaration+"\n"+edge.slice(start,end),{loader:"ts",format:"cjs"}).code+
    "\nglobalThis.readCapacity=readCapacity;",context);
  const admin={from(table){
    const builder={select:()=>builder,eq:()=>builder,in:()=>builder,order:()=>builder,
      range:async(start,end)=>({data:records.slice(start,end+1),error:null}),
      maybeSingle:async()=>({data:table==="herdharbor_sync_manifest"?{cutover_stage:stage,sync_generation:7}:legacy,error:null})};
    return builder;
  }};
  return ()=>context.readCapacity(admin,"recipient","token","https://staging.invalid");
}
const manifest=(key,ids)=>({record_id:"manifest-"+key,payload:{kind:"array_manifest",key,item_record_ids:ids},deleted_at:null});
const item=(key,id,value,deleted=false)=>({record_id:id,payload:{kind:"array_item",key,value},deleted_at:deleted?"2026-12-26":null});
const receipt={id:"receipt",direction:"Received",channel:"HerdHarbor Direct",serverTransferId:"server-receipt",animalIds:["subject"]};
test("normalized receipt alone never releases allowance; confirmed subject or tombstone does",async()=>{
  const base=[manifest("transfers",["t"]),item("transfers","t",receipt)];
  const missing=await capacityHarness({records:base})();
  assert.equal(missing.p_independent_count,0);
  assert.equal(missing.p_imported_receipts.length,0);
  const live=await capacityHarness({records:[...base,manifest("animals",["a"]),item("animals","a",{id:"subject",status:"Active"})]})();
  assert.equal(live.p_independent_count,1);
  assert.equal(live.p_imported_receipts[0].id,"server-receipt");
  assert.equal(live.p_imported_receipts[0].count,1);
  const deleted=await capacityHarness({records:[...base,manifest("animals",[]),item("animals","a",{id:"subject"},true)]})();
  assert.equal(deleted.p_independent_count,0);
  assert.equal(deleted.p_imported_receipts[0].id,"server-receipt");
});
test("normalized capacity rejects missing, duplicate or orphan array membership",async()=>{
  for(const records of [
    [item("animals","a",{id:"subject"})],
    [manifest("animals",["a","missing"]),item("animals","a",{id:"subject"})],
    [manifest("animals",["a","a"]),item("animals","a",{id:"subject"}),item("animals","b",{id:"other"})],
    [manifest("animals",["a"]),item("animals","b",{id:"other"})]
  ]) await assert.rejects(capacityHarness({records})(),/cloud membership record|synchronization repair/i);
});
test("legacy atomic receipt and unlimited policy preserve compatibility",async()=>{
  const legacy=await capacityHarness({stage:"legacy",legacy:{updated_at:"2026-12-26T10:00:00Z",
    app_state:{animals:[],transfers:[receipt]}}})();
  assert.equal(legacy.p_independent_count,0);
  assert.equal(legacy.p_legacy_updated_at,"2026-12-26T10:00:00Z");
  assert.equal(legacy.p_imported_receipts[0].count,1);
  const unlimited=await capacityHarness({limit:null})();
  assert.equal(unlimited.p_limit,null);
});
test("disposable PostgreSQL serializes competing acceptance requests and preserves recovery",{
  skip:!enabled
},async()=>{
  // Never create databases on hosted or customer systems.
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGDATABASE,"herdharbor_s19_restore");
  assert.equal(process.env.PGUSER,"postgres");
  const db="hh205_capacity_"+crypto.randomUUID().replaceAll("-","");
  const adminEnv=process.env;
  const testEnv={...process.env,PGDATABASE:db};
  function psql(sql,env=testEnv){
    const r=spawnSync("psql",["-X","-v","ON_ERROR_STOP=1","-Atq"],{input:sql,encoding:"utf8",env,timeout:30000});
    assert.equal(r.error,undefined,r.error?.message);
    assert.equal(r.status,0,r.stderr?.slice(0,5000));
    return r.stdout.trim();
  }
  function concurrent(sql){
    return new Promise((resolve,reject)=>{
      const p=spawn("psql",["-X","-v","ON_ERROR_STOP=1","-Atq"],{env:testEnv,stdio:["pipe","pipe","pipe"]});
      let out="",err="";
      p.stdout.on("data",c=>out+=c);p.stderr.on("data",c=>err+=c);
      p.on("error",reject);p.on("close",code=>code===0?resolve(out.trim()):reject(new Error(err)));
      p.stdin.end(sql);
    });
  }
  const buyer="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000002";
  const ids=Array.from({length:4},(_,i)=>"00000000-0000-4000-8000-00000000001"+i);
  const call=(id,{owner=buyer,count=4,limit=5,stage="normalized",generation=7,legacy="null",imported=[]}={})=>
    "select "+fn+"('"+id+"','"+owner+"',"+(limit??"null")+","+(count??"null")+",'"+stage+"',"+generation+","+legacy+",'"+JSON.stringify(imported)+"'::jsonb)";
  psql("create database "+db+";",adminEnv);
  try{
    psql("DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF; END $$;"+
      "create table public.herdharbor_direct_animal_transfers(id uuid primary key,recipient_id uuid not null,status text not null,subject_count int not null,expires_at timestamptz,accepted_at timestamptz,updated_at timestamptz);"+
      "create table public.herdharbor_sync_manifest(user_id uuid primary key,cutover_stage text,sync_generation bigint);"+
      "create table public.herdharbor_user_data(user_id uuid primary key,updated_at timestamptz);"+
      migration+
      "insert into public.herdharbor_sync_manifest values('"+buyer+"','normalized',7);"+
      "insert into public.herdharbor_direct_animal_transfers select id,'"+buyer+"','pending',1,case when id='"+ids[3]+"' then now()-interval '1 minute' else now()+interval '1 hour' end,null,now() from unnest(array["+ids.map(id=>"'"+id+"'::uuid").join(",")+"]) id;");
    const replies=await Promise.all(ids.slice(0,2).map(id=>concurrent("begin;"+call(id)+";select pg_sleep(0.35);commit;")));
    const parsed=replies.map(out=>JSON.parse(out.split("\n").find(l=>l.startsWith("{"))));
    assert.deepEqual(parsed.map(r=>r.status).sort(),["accepted","capacity"]);
    const winner=parsed[0].status==="accepted"?ids[0]:ids[1],loser=winner===ids[0]?ids[1]:ids[0];
    const one=(id,opts)=>JSON.parse(psql(call(id,opts)+";"));
    assert.equal(one(winner,{count:5}).existing,true);
    assert.equal(one(loser,{imported:[{id:winner,count:2}]}).status,"capacity");
    assert.equal(one(loser,{owner:other}).status,"not_found");
    assert.equal(one(loser,{generation:6}).status,"state_changed");
    assert.equal(one(loser,{imported:[{id:winner,count:1}]}).status,"accepted");
    assert.equal(one(ids[3],{limit:null,count:null}).status,"not_pending");
    assert.equal(one(ids[2],{limit:null,count:null}).status,"accepted");
    for(const role of ["anon","authenticated","service_role"]){
      assert.equal(psql("select has_function_privilege('"+role+"','"+fn+signature+"','EXECUTE');"),role==="service_role"?"t":"f");
    }
  } finally{
    psql("drop database "+db+";",adminEnv);
  }
});
