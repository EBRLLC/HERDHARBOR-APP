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
 const initial={pedigrees:[{id:"p",sourceDataUrl:"image-A"},{id:"q",sourceDataUrl:"image-B"}],pedigreeDrafts:[]};
 const stored=new Map(options.conflict?[["p",{dataUrl:"different"}]]:[]);let live=initial,writes=0,commits=0;
 const fn=new Function("initial","stored","options","hooks",`
 let state=initial,accountEpoch=0,lastSavedRaw="saved";
 const canonicalStateStore={getRaw:()=>lastSavedRaw};
 const currentRoute="animals",renderPedigrees=()=>{},toast=()=>{},console={warn:()=>{}};
 const getPedigreeAttachment=async key=>stored.get(key);
 const addPedigreeAttachment=async(key,doc)=>{hooks.write();if(options.race){stored.set(key,{dataUrl:"other tab"});throw Error("ConstraintError");}if(options.failSecond&&key==="q")throw Error("write failed");stored.set(key,doc);if(options.switch){accountEpoch++;state={pedigrees:[],pedigreeDrafts:[]};hooks.replace(state);}};
 const window={HerdHarborApp:{commitState(next){hooks.commit();if(options.failCommit)return false;state=next;hooks.replace(next);return true;}}};
 ${extract("  async function migratePedigreeAttachments()","  async function requestDurableDeviceStorage()")}
 return migratePedigreeAttachments;`)(initial,stored,options,{write:()=>writes++,commit:()=>commits++,replace:x=>live=x});
 return {initial,stored,run:fn,live:()=>live,counts:()=>({writes,commits})};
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
 const fn=new Function("initial","options","hooks","structuredClone",`
 let state=initial,accountEpoch=0,lastSavedRaw="saved";
 const defaultState={settings:{}},canonicalStateStore={getRaw:()=>lastSavedRaw},confirm=()=>true,allowsAnimalTransition=()=>true,toast=()=>{};
 const window={HerdHarborApp:{commitState(next){hooks.commit();if(options.fail)return false;state=next;hooks.replace(next);return true;}}};
 const migratePedigreeAttachments=async()=>hooks.migrate(),applyTheme=()=>{},applySidebarState=()=>{},showApp=()=>hooks.ui();
 ${extract("  async function importData(","  async function clearData()")}
 return ()=>importData({target:{files:[{text:async()=>{if(options.switch){accountEpoch++;state={profile:{operationName:"Other"},animals:[]};hooks.replace(state);}return JSON.stringify({profile:{operationName:"After"},animals:[],pedigrees:[{id:"p",sourceDataUrl:"image"}]});}}],value:"file"}});
 `)(initial,options,{replace:x=>live=x,commit:()=>commits++,migrate:()=>migrations++,ui:()=>ui++},structuredClone);
 return {initial,run:fn,live:()=>live,counts:()=>({commits,migrations,ui})};
};
test("backup storage failure retains original state and never starts attachment migration",async()=>{const f=restore({fail:true});await f.run();assert.equal(f.live(),f.initial);assert.equal(f.counts().migrations,0);assert.equal(f.counts().ui,0);});
test("backup account switch before file parsing completes blocks restore",async()=>{const f=restore({switch:true});await f.run();assert.equal(f.live().profile.operationName,"Other");assert.equal(f.counts().commits,0);});
test("successful restore commits original inline bytes before migrating attachments",async()=>{const f=restore();await f.run();assert.equal(f.live().profile.operationName,"After");assert.equal(f.live().pedigrees[0].sourceDataUrl,"image");assert.equal(f.counts().commits,1);assert.equal(f.counts().migrations,1);});
