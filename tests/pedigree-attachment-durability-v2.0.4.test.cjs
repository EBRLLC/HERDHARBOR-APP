"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const src=fs.readFileSync(path.join(__dirname,"../herdharbor-app-runtime.js"),"utf8");
const extract=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
test("IndexedDB request success cannot publish a pedigree before transaction completion",async()=>{
 const request={result:"ok"},tx={objectStore:()=>({})};let closed=0;
 const attachmentRequest=new Function("openAttachmentDb","ATTACHMENT_STORE",extract("  async function attachmentRequest(","  const putPedigreeAttachment")+"return attachmentRequest;")(async()=>({transaction:()=>tx,close:()=>closed++}),"attachments");
 let settled=false;const result=attachmentRequest("readwrite",()=>request).then(v=>{settled=true;return v;});
 await Promise.resolve();request.onsuccess?.();await Promise.resolve();
 assert.equal(settled,false);assert.equal(closed,0);
 tx.oncomplete();assert.equal(await result,"ok");assert.equal(closed,1);
});
test("transaction abort after successful request rejects the attachment write",async()=>{
 const request={result:"ok"},tx={objectStore:()=>({})};let closed=0;
 const attachmentRequest=new Function("openAttachmentDb","ATTACHMENT_STORE",extract("  async function attachmentRequest(","  const putPedigreeAttachment")+"return attachmentRequest;")(async()=>({transaction:()=>tx,close:()=>closed++}),"attachments");
 const result=attachmentRequest("readwrite",()=>request);
 await Promise.resolve();request.onsuccess?.();tx.error=Error("aborted after request");tx.onabort();
 await assert.rejects(result,/aborted after request/);assert.equal(closed,1);
});
const migration=(options={})=>{
 const initial={pedigrees:[{id:options.rawId||"p",sourceDataUrl:"image-A"},{id:"q",sourceDataUrl:"image-B"}],pedigreeDrafts:[]};
 const stored=new Map(options.conflict?[["p",{dataUrl:"different"}]]:[]);let live=initial,writes=0,commits=0;
 const fn=new Function("initial","stored","options","hooks",`
 let state=initial,accountEpoch=0,lastSavedRaw="saved";
 const canonicalStateStore={getRaw:()=>lastSavedRaw};
 const currentRoute="animals",renderPedigrees=()=>{},toast=()=>{},console={warn:()=>{}};
 const getPedigreeAttachment=async key=>stored.get(key);
 const addPedigreeAttachment=async(key,doc)=>{hooks.write();if(options.race){stored.set(key,{dataUrl:"other tab"});throw Error("ConstraintError");}if(options.failSecond&&key==="q")throw Error("write failed");stored.set(key,doc);if(options.switch){accountEpoch++;state={pedigrees:[],pedigreeDrafts:[]};hooks.replace(state);}};
 const window={HerdHarborApp:{commitState(next){hooks.commit();if(options.failCommit)return false;state=next;hooks.replace(next);return true;}}};
 ${extract("  async function migratePedigreeAttachments()","  async function requestDurableDeviceStorage()")}
 ${extract("  async function stateWithPedigreeAttachments()","  window.HerdHarborAttachments")}
 return {run:migratePedigreeAttachments,exportState:stateWithPedigreeAttachments};`)(initial,stored,options,{write:()=>writes++,commit:()=>commits++,replace:x=>live=x});
 return {initial,stored,...fn,live:()=>live,counts:()=>({writes,commits})};
};
test("migration commits metadata only after every source is durable",async()=>{const f=migration();assert.equal(await f.run(),true);assert.equal(f.initial.pedigrees[0].sourceDataUrl,"image-A");assert.equal(f.live().pedigrees[0].sourceDataUrl,"");assert.equal(f.stored.get("q").dataUrl,"image-B");assert.equal(f.counts().commits,1);});
test("migration failure preserves every inline attachment",async()=>{const f=migration({failSecond:true});assert.equal(await f.run(),false);assert.equal(f.live(),f.initial);assert.equal(f.initial.pedigrees[0].sourceDataUrl,"image-A");assert.equal(f.counts().commits,0);});
test("migration rejects conflicting existing attachment without overwriting it",async()=>{const f=migration({conflict:true});assert.equal(await f.run(),false);assert.equal(f.stored.get("p").dataUrl,"different");assert.equal(f.counts().writes,0);});
test("migration account switch does not mutate or restore previous account",async()=>{const f=migration({switch:true});assert.equal(await f.run(),false);assert.equal(f.initial.pedigrees[0].sourceDataUrl,"image-A");assert.equal(f.live().pedigrees.length,0);assert.equal(f.counts().commits,0);});
test("metadata commit rejection retains inline source",async()=>{const f=migration({failCommit:true});assert.equal(await f.run(),false);assert.equal(f.live(),f.initial);assert.equal(f.initial.pedigrees[0].sourceDataUrl,"image-A");});

test("legacy migration never overwrites another tab's newly created attachment",async()=>{const f=migration({race:true});assert.equal(await f.run(),false);assert.equal(f.stored.get("p").dataUrl,"other tab");assert.equal(f.live(),f.initial);});

const deletion=(options={})=>{
 const initial={pedigrees:[{id:"p",subjectAnimalId:"a"}],pedigreeDrafts:options.shared?[{id:"p"}]:[],activity:[]};
 let live=initial,deleted=0,commits=0;
 const fn=new Function("initial","options","hooks",`
 let state=initial,accountEpoch=0;
 const confirm=()=>true,uid=x=>x+"-1",animalName=()=>"Kit",renderPedigrees=()=>{};
 const deletePedigreeAttachment=async()=>hooks.remove(),window={HerdHarborApp:{commitState(next){hooks.commit();if(options.fail)return false;state=next;hooks.replace(next);return true;}}};
 ${extract("  async function deletePedigreeRecord(","  function readFileAsDataURL(")}
 return deletePedigreeRecord;`)(initial,options,{remove:()=>deleted++,commit:()=>commits++,replace:x=>live=x});
 return {initial,run:()=>fn("p"),live:()=>live,counts:()=>({deleted,commits})};
};
test("failed pedigree deletion retains its original source and record",async()=>{const f=deletion({fail:true});assert.equal(await f.run(),false);assert.equal(f.live(),f.initial);assert.equal(f.counts().deleted,0);});
test("successful pedigree deletion preserves a shared legacy attachment",async()=>{const f=deletion({shared:true});assert.equal(await f.run(),true);assert.equal(f.live().pedigrees.length,0);assert.equal(f.counts().deleted,0);});
test("successful pedigree deletion removes its unreferenced attachment",async()=>{const f=deletion();assert.equal(await f.run(),true);assert.equal(f.live().pedigrees.length,0);assert.equal(f.counts().deleted,1);});
const restore=(options={})=>{
 const initial={profile:{operationName:"Before"},animals:[],pedigrees:[]};let live=initial,commits=0,migrations=0,ui=0;
 const prompts=[],notices=[];
 const fn=new Function("initial","options","hooks","structuredClone","integrity",`
 let state=initial,accountEpoch=0,lastSavedRaw="saved";
 const defaultState={settings:{species:["Rabbit"]},animals:[],breedings:[],litters:[],pedigrees:[],health:[],tasks:[]},canonicalStateStore={getRaw:()=>lastSavedRaw},confirm=message=>{hooks.prompt(message);return !options.cancel;},
 allowsAnimalTransition=()=>!options.overLimit,toast=message=>hooks.notice(message);
 const saveState=()=>{hooks.commit();if(options.fail)return false;hooks.replace(state);return true;};
 const window={HerdHarborBreedingIntegrity203:integrity};
 const migratePedigreeAttachments=async()=>hooks.migrate(),applyTheme=()=>{},applySidebarState=()=>{},showApp=()=>hooks.ui();
 ${extract("  let dialogIntent =","  let symptomView")}
 ${extract("  function commitReplacementState(","  async function clearData()")}
 return ()=>importData({target:{files:[{text:async()=>{if(options.switch){accountEpoch++;state={profile:{operationName:"Other"},animals:[]};hooks.replace(state);}return JSON.stringify({profile:{operationName:"After"},animals:options.historical?[{id:"old",species:"Rabbit",sireId:"old",tag:"retained"}]:[],pedigrees:[{id:"p",sourceDataUrl:"image"}],...options.override});}}],value:"file"}});
 `)(initial,options,{replace:x=>live=x,commit:()=>commits++,migrate:()=>migrations++,ui:()=>ui++,prompt:v=>prompts.push(v),notice:v=>notices.push(v)},structuredClone,require("../breeding-integrity-v2.0.3.js"));
 return {initial,run:fn,live:()=>live,prompts,notices,counts:()=>({commits,migrations,ui})};
};
test("backup storage failure retains original state and never starts attachment migration",async()=>{const f=restore({fail:true});await f.run();assert.equal(f.live(),f.initial);assert.equal(f.counts().migrations,0);assert.equal(f.counts().ui,0);});
test("backup account switch before file parsing completes blocks restore",async()=>{const f=restore({switch:true});await f.run();assert.equal(f.live().profile.operationName,"Other");assert.equal(f.counts().commits,0);});
test("successful restore commits original inline bytes before migrating attachments",async()=>{const f=restore();await f.run();assert.equal(f.live().profile.operationName,"After");assert.equal(f.live().pedigrees[0].sourceDataUrl,"image");assert.equal(f.counts().commits,1);assert.equal(f.counts().migrations,1);});
test("migration keeps legacy ID bytes intact so document viewing and backup use the same key",async()=>{
 const f=migration({rawId:"  legacy-id  "});
 assert.equal(await f.run(),true);
 assert.equal(f.stored.has("legacy-id"),false);
 assert.equal(f.stored.get("  legacy-id  ").dataUrl,"image-A");
 assert.equal((await f.exportState()).pedigrees[0].sourceDataUrl,"image-A");
});
test("fresh-device restore preserves legacy issues with explicit warning and leaves the normal guard strict",async()=>{
 const f=restore({historical:true});await f.run();
 assert.match(f.prompts[0],/1 existing record issue/);
 assert.match(f.notices[0],/Review existing parent/);
 assert.deepEqual(f.live().animals,[{id:"old",species:"Rabbit",sireId:"old",tag:"retained"}]);
 const guard=require("../breeding-integrity-v2.0.3.js");
 assert.equal(guard.validateMutation(f.initial,f.live()).ok,false);
 assert.equal(guard.validateMutation(f.live(),{...f.live(),animals:[{...f.live().animals[0],sireId:""}]}).ok,true);
});
test("cancel and plan limit never write a historical backup",async()=>{
 for(const option of ["cancel","overLimit"]){
  const f=restore({historical:true,[option]:true});await f.run();
  assert.equal(f.live(),f.initial);assert.equal(f.counts().commits,0);
 }
});

test("malformed backup collections or settings do not prompt, overwrite, or begin migration",async()=>{
 for(const override of [{pedigrees:{}},{pedigrees:[null]},{tasks:"not a list"},{health:[17]},{breedings:null},{settings:[]},{settings:{species:{}}}]){
  const f=restore({override});
  await f.run();
  assert.equal(f.live(),f.initial,JSON.stringify(override));
  assert.deepEqual(f.counts(),{commits:0,migrations:0,ui:0});
  assert.equal(f.prompts.length,0);
  assert.match(f.notices[0],/Invalid backup.*No records were restored/);
 }
});

test("malformed pedigree collection leaves canonical storage and reload intact",async()=>{
 const {create}=require("../herdharbor-state-store-v1.8.4.js");
 const integrity=require("../breeding-integrity-v2.0.3.js");
 const saved=new Map(),localStorage={getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value),removeItem:key=>saved.delete(key)};
 const store=create({storage:localStorage,root:{}});
 const initial={profile:{operationName:"Existing farm"},settings:{},animals:[{id:"a"}],pedigrees:[]};
 assert.equal(store.commit(initial).ok,true);
 const before=store.getRaw();
 const harness=new Function("canonicalStateStore","integrity","localStorage",`
   const defaultState={profile:null,settings:{},animals:[],pedigrees:[]};
   let state=canonicalStateStore.getState(),lastSavedRaw=canonicalStateStore.getRaw(),accountEpoch=0,localStateLoadError=null;
   const STORAGE_KEY=canonicalStateStore.stateKey,notices=[],window={HerdHarborBreedingIntegrity203:integrity};
   const saveState=()=>canonicalStateStore.commit(state).ok,confirm=()=>true,allowsAnimalTransition=()=>true,toast=message=>notices.push(message);
   ${extract("  function loadState()","  let lastInheritanceInput")}
   ${extract("  let dialogIntent =","  let symptomView")}
 ${extract("  function commitReplacementState(","  async function clearData()")}
   return {notices,load:()=>loadState(),importData};
 `)(store,integrity,localStorage);
 await harness.importData({target:{value:"backup",files:[{text:async()=>JSON.stringify({profile:{operationName:"Broken farm"},animals:[],pedigrees:{}})}]}});
 assert.equal(store.getRaw(),before);
 assert.equal(harness.load().profile.operationName,"Existing farm");
 assert.match(harness.notices[0],/Invalid backup collection: pedigrees/);
});
