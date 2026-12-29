"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const stateStore = require("../herdharbor-state-store-v1.8.4.js");
const S=stateStore.stateKey,O="herdharbor_active_user_v1",J="herdharbor_state_txn_v1",Q="herdharbor_state_outbox_v1_test";
function setup() {
  const initial={profile:{operationName:"Test"},animals:[{id:"a",name:"A"},{id:"b",name:"B"}]};
  const data=new Map([[S,JSON.stringify(initial)],[O,"test"]]),blocked=new Set();
  const storage={getItem:k=>data.get(k)??null,setItem(k,v){if(blocked.has(k))throw Error("synthetic storage failure");data.set(k,String(v));},removeItem:k=>data.delete(k)};
  return {data,storage,blocked,store:stateStore.create({storage})};
}
test("persistent outbox failure retains first journal and blocks subsequent write and replacement",()=>{
  const x=setup(),a=x.store.getState();a.animals[0].name="A1";x.blocked.add(Q);
  const first=x.store.commit(a);assert.equal(first.ok,true);assert.equal(first.outboxRecoveryPending,true);
  const journal=x.data.get(J),raw=x.data.get(S),b=x.store.getState();b.animals[1].name="B1";
  assert.equal(x.store.hasRecoveryBlock(),true);assert.throws(()=>x.store.getOutbox());
  assert.equal(x.store.commit(b).ok,false);assert.equal(x.store.replaceRaw("{}").ok,false);
  assert.equal(x.data.get(J),journal);assert.equal(x.data.get(S),raw);
  x.blocked.delete(Q);const restarted=stateStore.create({storage:x.storage});
  assert.equal(restarted.getOutbox()[0].recordId,"a");assert.equal(restarted.hasRecoveryBlock(),false);
  assert.equal(restarted.commit(b).ok,true);assert.deepEqual(restarted.getOutbox().map(m=>m.recordId),["a","b"]);
});
test("malformed, wrong-owner and mismatched journals are preserved, not discarded",()=>{
  for(const mode of ["malformed","wrong-owner","mismatch"]){
    const x=setup();let journal="{invalid";
    if(mode!=="malformed"){x.blocked.add(Q);const a=x.store.getState();a.animals[0].name="A1";x.store.commit(a);const saved=JSON.parse(x.data.get(J));if(mode==="wrong-owner")saved.ownerId="other";else saved.nextChecksum="different";journal=JSON.stringify(saved);x.blocked.delete(Q);}
    x.data.set(J,journal);const raw=x.data.get(S);const restarted=stateStore.create({storage:x.storage});
    assert.equal(restarted.hasRecoveryBlock(),true);assert.throws(()=>restarted.load());assert.equal(restarted.replaceRaw("{}").ok,false);assert.equal(x.data.get(J),journal);assert.equal(x.data.get(S),raw);
  }
});
test("matching predecessor cannot retire a potentially live preparation in another tab",()=>{
  const x=setup(),raw=x.data.get(S);x.blocked.add(Q);const a=x.store.getState();a.animals[0].name="A1";x.store.commit(a);
  const journal=x.data.get(J);
  x.data.set(S,raw);x.data.delete("herdharbor_state_revision_v1_test");x.blocked.delete(Q);
  const restarted=stateStore.create({storage:x.storage});assert.equal(restarted.hasRecoveryBlock(),true);
  assert.throws(()=>restarted.getOutbox());assert.equal(restarted.replaceRaw("{}").ok,false);
  assert.equal(x.data.get(S),raw);assert.equal(x.data.get(J),journal);
});
test("invalid queue bytes and malformed entries fail closed without rewriting",()=>{
  for(const corrupt of ["{bad","null","{}",JSON.stringify([{mutationId:"x",ownerId:"other",domain:"animals",recordId:"a",operation:"update",localRevision:1}]),JSON.stringify([{domain:"animals"}])]){
    const x=setup(),raw=x.data.get(S);x.data.set(Q,corrupt);
    assert.equal(x.store.hasRecoveryBlock(),true);assert.throws(()=>x.store.getOutbox());assert.equal(x.store.commit({animals:[]}).ok,false);
    assert.equal(x.store.replaceRaw("{}").ok,false);assert.equal(x.data.get(Q),corrupt);assert.equal(x.data.get(S),raw);
  }
});
test("stale caller predecessor and mismatched owner cannot overwrite durable state",()=>{
  const x=setup(),raw=x.data.get(S),a=x.store.getState(),b=x.store.getState();a.animals[0].name="A1";b.animals[1].name="B1";
  assert.equal(x.store.commit(a,{expectedRaw:raw,ownerId:"test"}).ok,true);
  assert.equal(x.store.commit(b,{expectedRaw:raw,ownerId:"test"}).ok,false);
  assert.equal(x.store.commit(b,{ownerId:"other"}).ok,false);assert.equal(x.store.getState().animals[0].name,"A1");
});
test("clear API and invalid compatibility array never mutate workspace or queue",()=>{
  const x=setup(),raw=x.data.get(S);assert.equal(x.store.clear({source:"local"}).ok,false);assert.equal(x.store.replaceRaw("[]").ok,false);
  assert.equal(x.data.get(S),raw);assert.equal(x.store.getOutbox().length,0);
});
test("settings clear is disabled at UI and runtime; normal account deletion remains separate",()=>{
  const app=fs.readFileSync("herdharbor-app-runtime.js","utf8"),settings=fs.readFileSync("settings-runtime-v1.8.3.js","utf8");
  const clear=app.slice(app.indexOf("  async function clearData()"),app.indexOf("  window.HerdHarborApp = Object.freeze("));
  assert.match(clear,/return false/);assert.doesNotMatch(clear,/deleteDatabase|canonicalStateStore|saveState\(/);
  assert.match(settings,/id="clear-data" disabled/);assert.match(settings,/id="request-account-deletion"/);
  assert.match(app,/expectedRaw: lastSavedRaw/);
});
test("normalized worker refuses legacy local reset deletes before processing any group",async()=>{
  const worker=fs.readFileSync("cloud-record-outbox-worker-v1.8.4.js","utf8");
  const start=worker.indexOf("      const pendingOutbox = stateStore.getOutbox(owner);");
  const end=worker.indexOf("      const groupLimit",start);
  assert.ok(start>=0 && end>start,"owner-scoped reset guard must be extractable");
  const guard=new Function("stateStore","owner","currentState","stage",worker.slice(start,end)+"\nreturn null;");
  const stateStore={getOutbox:owner=>{assert.equal(owner,"test");return [{domain:"animals",operation:"delete"},{domain:"profile",operation:"delete"}];}};
  const blocked=guard(stateStore,"test",{},"normalized");
  assert.equal(blocked.reason,"local-reset-recovery-required");
  assert.equal(blocked.ok,false);
  assert.equal(blocked.pending,2);
  assert.equal(blocked.processed,0);
  assert.equal(guard(stateStore,"test",{profile:{operationName:"Test"}},"normalized"),null);
});


test("post-snapshot owner or workspace changes never report a save or notify cloud listeners",()=>{
  for(const target of [O,S,J]){
    const x=setup(),a=x.store.getState();a.animals[0].name="A1";let notifications=0;
    x.store.subscribe(()=>notifications++);
    const set=x.storage.setItem;
    x.storage.setItem=function(k,v){set.call(this,k,v);if(k===S)x.data.set(target,target===O?"other":target===S?JSON.stringify({animals:[{id:"other"}]}):"another journal");};
    const result=x.store.commit(a);
    assert.equal(result.ok,false);assert.equal(notifications,0);assert.ok(x.data.has(J));
    assert.equal(x.data.has(Q),false);
  }
});

test("cloud replacement with stale predecessor or owner is rejected",()=>{
  const x=setup(),raw=x.data.get(S),a=x.store.getState();a.animals[0].name="A1";
  assert.equal(x.store.commit(a).ok,true);
  assert.equal(x.store.replaceRaw(raw,{source:"cloud",expectedRaw:raw,ownerId:"test"}).ok,false);
  assert.equal(x.store.replaceRaw(raw,{source:"cloud",ownerId:"other"}).ok,false);
  assert.equal(x.store.getState().animals[0].name,"A1");
});

test("same-tab compatible merges adopt state and baseline without accepting external-tab replacements or overwriting drafts",()=>{
  const app=fs.readFileSync("herdharbor-app-runtime.js","utf8");
  const start=app.indexOf("  function materializeWorkspace("),end=app.indexOf("  let lastInheritanceInput",start);
  const intentStart=app.indexOf("  let dialogIntent ="),intentEnd=app.indexOf("  let symptomView",intentStart);
  assert.ok(intentStart>=0&&intentEnd>intentStart);
  const create=new Function("canonicalStateStore","window","document","defaultState","initial",app.slice(intentStart,intentEnd)+app.slice(start,end)+`
    let state=materializeWorkspace(JSON.parse(initial)),lastSavedRaw=initial,localStateLoadError=null,runtimeInitialized=false;
    return {onSameTabCloudReplacement,adoptSameTabCloudReplacement,get:()=>({state,lastSavedRaw}),intent:()=>dialogIntent,draft:()=>{state.animals[0].name="draft";},
      reorder:()=>{const {theme,...rest}=state.settings;state.settings={...rest,theme};},
      reorderAnimals:()=>{state.animals.reverse();},
      changeSetting:()=>{state.settings.theme="light";}};
  `);
  const initial={profile:{operationName:"Test"},animals:[{id:"a",name:"A"},{id:"b",name:"B"}],settings:{theme:"dark",sidebarCollapsed:false}},raw=JSON.stringify(initial);
  let activeRaw=raw,owner="test",modal=false;
  const store={getRaw:()=>activeRaw,activeOwnerId:()=>owner};
  const document={body:{classList:{contains:()=>modal}}},window={HerdHarborCloud:{getSession:()=>({user:{id:owner}})}};
  const defaults={animals:[],settings:{marketAnalyticsConsent:{},theme:"system",sidebarCollapsed:false}};
  const runtime=create(store,window,document,defaults,raw);
  const originalSettings=JSON.stringify(runtime.get().state.settings);
  runtime.reorder();
  assert.notEqual(JSON.stringify(runtime.get().state.settings),originalSettings,"fixture must actually reorder keys");
  const next=JSON.stringify({...initial,animals:[{id:"a",name:"Cloud A"},{id:"b",name:"B"}]});
  activeRaw=next;runtime.onSameTabCloudReplacement({source:"cloud",reason:"record-cas-compatible-merge",ownerId:"test",previousRaw:raw,rawValue:next});
  assert.equal(runtime.get().state.animals[0].name,"Cloud A");assert.equal(runtime.get().lastSavedRaw,next);
  assert.equal(runtime.intent(),1,"adoption cancels stale dialog intent");
  const third=JSON.stringify({...initial,animals:[{id:"a",name:"Cloud B"},{id:"b",name:"B"}]});
  modal=true;activeRaw=third;runtime.onSameTabCloudReplacement({source:"cloud",reason:"record-cas-compatible-merge",ownerId:"test",previousRaw:next,rawValue:third});
  assert.equal(runtime.get().lastSavedRaw,next);modal=false;assert.equal(runtime.adoptSameTabCloudReplacement(),true);assert.equal(runtime.get().lastSavedRaw,third);
  runtime.draft();activeRaw=next;runtime.onSameTabCloudReplacement({source:"cloud",reason:"record-cas-compatible-merge",ownerId:"test",previousRaw:third,rawValue:next});
  assert.equal(runtime.get().state.animals[0].name,"draft");assert.equal(runtime.get().lastSavedRaw,third);
  owner="other";assert.equal(runtime.adoptSameTabCloudReplacement(),false);

  owner="test";activeRaw=raw;
  const ordered=create(store,window,document,defaults,raw);
  ordered.reorderAnimals();activeRaw=next;
  ordered.onSameTabCloudReplacement({source:"cloud",reason:"record-cas-compatible-merge",ownerId:"test",previousRaw:raw,rawValue:next});
  assert.equal(ordered.get().lastSavedRaw,raw,"array order is a genuine edit");
  assert.equal(ordered.get().state.animals[0].id,"b");

  activeRaw=raw;
  const changed=create(store,window,document,defaults,raw);
  changed.changeSetting();activeRaw=next;
  changed.onSameTabCloudReplacement({source:"cloud",reason:"record-cas-compatible-merge",ownerId:"test",previousRaw:raw,rawValue:next});
  assert.equal(changed.get().lastSavedRaw,raw,"a changed setting is a genuine edit");
  assert.equal(changed.get().state.settings.theme,"light");
});
