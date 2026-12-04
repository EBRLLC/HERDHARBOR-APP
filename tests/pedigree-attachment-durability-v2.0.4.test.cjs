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
 const putPedigreeAttachment=async(key,doc)=>{hooks.write();if(options.failSecond&&key==="q")throw Error("write failed");stored.set(key,doc);if(options.switch){accountEpoch++;state={pedigrees:[],pedigreeDrafts:[]};hooks.replace(state);}};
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
