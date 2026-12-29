"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const integrity=require("../breeding-integrity-v2.0.3.js");
const source=fs.readFileSync(path.join(__dirname,"../herdharbor-app-runtime.js"),"utf8");
const start=source.indexOf("  async function savePedigreeImport("),end=source.indexOf("  async function openPedigreeRecord(",start);
const fixture=(options={})=>{
 const animals=[{id:"a",species:"Cat",sex:"Female",name:"Kit"},{id:"s",species:"Cat",sex:"Male",name:"Tom"},{id:"d",species:"Cat",sex:"Female",name:"Queen"},{id:"r",species:"Rabbit",sex:"Male",name:"Rabbit"}];
 const initial={animals,pedigrees:[],pedigreeDrafts:[],activity:[]};
 let state=initial,accountEpoch=0,lastSavedRaw="saved",sequence=0,account="A",writes=0,attachmentWrites=0,deleted=[],messages=[];
 const slots=[{key:"sire",sex:"Male",label:"Sire"},{key:"dam",sex:"Female",label:"Dam"}],relations=[["subject","sireId","sire"],["subject","damId","dam"]];
 const context={HerdHarborCloud:{getSession:()=>({user:{id:account}})},HerdHarborBreedingIntegrity203:integrity,HerdHarborApp:{commitState(next){writes++;if(options.fail)return false;state=next;return true;}}};
 const get=()=>state;
 const run=new Function("context","initial","slots","relations","options","getState","setState","getEpoch","getAccount","hooks", `
 let state=initial,accountEpoch=0,lastSavedRaw="saved";
 const window=context,canonicalStateStore={getRaw:()=>lastSavedRaw},PEDIGREE_SLOTS=slots,PEDIGREE_RELATIONS=relations;
 const uid=hooks.uid,normalizePedigreeValue=x=>String(x||"").toLowerCase().replace(/[^a-z0-9]/g,"");
 const allowsAnimalTransition=()=>true,putPedigreeAttachment=async(...args)=>{await hooks.put(...args);accountEpoch=getEpoch();state=getState();};
 const dialogForm={isConnected:true};
 const $=selector=>selector==="#pedigree-import-form"?dialogForm:null;
 const deletePedigreeAttachment=hooks.remove,toast=hooks.toast,closeModal=()=>{dialogForm.isConnected=false;},navigate=()=>{};
 ${source.slice(start,end)}
 return savePedigreeImport;`)(context,initial,slots,relations,options,get,()=>{},()=>accountEpoch,()=>account,{uid:p=>p+"-"+(++sequence),put:async()=>{attachmentWrites++;if(options.switch){accountEpoch++;account="B";state={animals:[],pedigrees:[]};}},remove:async id=>deleted.push(id),toast:m=>messages.push(m)});
 return {initial,get,stats:()=>({writes,attachmentWrites,deleted,messages}),run:(draft,sourceDocument)=>run({fd:{get:()=>""},subject:animals[0],draft,sourceDocument})};
};
const valid={sire:{existingId:"s"},dam:{existingId:"d"}};
test("reviewed manual pedigree saves all parent links through canonical commit",async()=>{const f=fixture();assert.equal(await f.run(valid),true);assert.equal(f.get().animals[0].sireId,"s");assert.equal(f.initial.animals[0].sireId,undefined);assert.equal(f.stats().writes,1);});
test("cross-species manual link never writes an attachment or state",async()=>{const f=fixture();assert.equal(await f.run({...valid,sire:{existingId:"r"}},{dataUrl:"photo"}),false);assert.equal(f.get(),f.initial);assert.equal(f.stats().writes,0);assert.equal(f.stats().attachmentWrites,0);});
test("manual pedigree failure cleans new attachment without rewriting state",async()=>{const f=fixture({fail:true});assert.equal(await f.run(valid,{dataUrl:"photo"}),false);assert.equal(f.get(),f.initial);assert.equal(f.stats().writes,1);assert.equal(f.stats().deleted.length,1);});
test("account transition during attachment write never restores the previous account",async()=>{const f=fixture({switch:true});assert.equal(await f.run(valid,{dataUrl:"photo"}),false);assert.equal(f.get().animals.length,0);assert.equal(f.stats().writes,0);assert.equal(f.stats().deleted.length,1);});
test("manual pedigree cannot silently replace existing ancestry",async()=>{const f=fixture();f.initial.animals[0].sireId="old";assert.equal(await f.run(valid),false);assert.equal(f.get().animals[0].sireId,"old");assert.equal(f.stats().writes,0);});

test("missing source attachment cannot silently complete an imported draft",async()=>{const f=fixture();assert.equal(await f.run(valid,{attachmentStored:true,dataUrl:""}),false);assert.equal(f.get(),f.initial);assert.equal(f.stats().writes,0);});
