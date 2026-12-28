"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../herdharbor-app-runtime.js"),"utf8");
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const cache=slice("  let lastInheritanceInput = null;","  function scheduleLoadedGenetics()");
const save=slice("  function saveState(","  function openAttachmentDb()");
function fixture(options={}){
 const counts={rabbit:0,cavy:0,dog:0,cat:0,writes:0},logs=[];
 const model={possiblePairsForLocus(){},crossLocus(){},LOCI:{B:{}}};
 const rabbit={reconcile(){counts.rabbit++;return {changed:0};}};
 const engine=k=>({reconcile(state){counts[k]++;return {state,changed:0};}});
 const win={HerdHarborBreedingIntelligenceCore:model,HerdHarborRabbitInheritance:options.late?undefined:rabbit,HerdHarborCavyGenetics:engine("cavy"),HerdHarborCanineGenetics:engine("dog"),HerdHarborFelineGenetics:engine("cat")};
 const state={animals:[{id:"r",species:"Rabbit",genetics:{loci:{}}}]};
 const api=new Function("window","initial","counts","options","logs",`
 let state=initial,lastSavedRaw="",localStateLoadError=null;
 let durableRaw="";
 const canonicalStateStore={getRaw:()=>durableRaw,commit(next){counts.writes++;if(options.fail)return {ok:false};durableRaw=JSON.stringify(next);return {ok:true,rawValue:durableRaw};}};
 const toast=()=>{if(options.toastFailure)throw Error("notification failed");};
 const console={warn:(...a)=>logs.push(a)};
 ${cache}${save}
 return {saveState,get:()=>state,replace:value=>state=value,prepareRabbitInheritance,externalWrite:raw=>{durableRaw=raw;}};`)(win,state,counts,options,logs);
 return {api,counts,logs,win,rabbit,state};
}
test("rabbit-only herds do not reconcile unrelated species, and unchanged saves use cached evidence",()=>{const f=fixture();assert.equal(f.api.saveState(),true);assert.equal(f.api.saveState(),true);assert.equal(f.counts.rabbit,1);assert.equal(f.counts.cavy+f.counts.dog+f.counts.cat,0);f.state.animals.push({id:"dog",species:"Dog"});assert.equal(f.api.saveState(),true);assert.equal(f.counts.dog,1);assert.equal(f.counts.rabbit,2);});
test("late rabbit reconciler cannot be marked as already run",()=>{const f=fixture({late:true});assert.equal(f.api.saveState(),true);assert.equal(f.counts.rabbit,0);f.win.HerdHarborRabbitInheritance=f.rabbit;assert.equal(f.api.saveState(),true);assert.equal(f.counts.rabbit,1);});
test("post-commit notification failure is not a rollback signal",()=>{const f=fixture({toastFailure:true});assert.equal(f.api.saveState("Saved"),true);assert.equal(f.counts.writes,1);assert.equal(f.logs.length,1);assert.equal(f.api.get(),f.state);});
test("durable failure remains a failed save",()=>{const f=fixture({fail:true});assert.equal(f.api.saveState(),false);assert.equal(f.counts.writes,1);});

test("a changed durable predecessor blocks inference and the stale save",()=>{const f=fixture();f.api.externalWrite('{"animals":[]}');assert.equal(f.api.saveState(),false);assert.equal(f.counts.writes,0);assert.equal(f.counts.rabbit,0);});
