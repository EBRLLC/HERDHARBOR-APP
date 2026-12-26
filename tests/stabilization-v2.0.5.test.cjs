"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const read = file=>fs.readFileSync(require.resolve("../"+file),"utf8");
const life = require("../flow-phase2-lifecycle-v1.8.2.js");
const schedule = require("../breeding-scheduling-v2.0.3.js");
const pedigree = require("../pedigree-engine-v2.0.0.js");
const transfer = require("../direct-transfer-core-v1.8.2.js");
const cats = require("../feline-reproduction-v2.0.3.js");
const cavies = require("../cavy-reproduction-v2.0.3.js");
const dashboard = require("../breeder-dashboard-v2.0.3.js");
const certificate = require("../birth-certificate-v2.0.0.js");
const print = require("../standard-pedigree-print-v2.0.0.js");
const herd = species=>({animals:[{id:"dam",name:"June",sex:"Female",species},{id:"s",name:"Blue",sex:"Male",species}],
  breedings:[{id:"b",femaleId:"dam",maleId:"s"}],tasks:[],litters:[],transfers:[]});
const litter = {id:"birth",birthDate:"2026-05-01",bornAlive:5,sireId:"s",damId:"dam"};
function policy(tier){
  const context={CustomEvent:class {},document:{addEventListener(){},dispatchEvent(){},documentElement:{dataset:{}}}};
  context.window=context;
  vm.runInNewContext(read("herdharbor-release-v1.6.1.js"),context);
  vm.runInNewContext(read("herdharbor-membership-v1.6.1.js"),context);
  const policy=context.HerdHarborMembership;
  policy.applyAccessProfile({account_role:"user",membership_tier:tier,membership_source:tier==="junior"?"manual_override":"default"});
  return policy;
}
for(const tier of ["free","junior"])test(tier+" birth, fostering, weaning, downgrade, sale and acquisition",()=>{
  const membership=policy(tier);
  const initial=herd("Rabbit");
  const check=(a,b)=>membership.validateAnimalTransition(a.animals,b.animals,a,b);
  const born=life.autoCreateBornOffspring({...initial,litters:[litter]},litter);
  assert.equal(born.created.length,5);
  assert.ok(born.created.every(a=>a.sireId==="s" && a.damId==="dam"));
  assert.equal(check(initial,born.state).limit,5);
  assert.equal(check(initial,born.state).after,2);
  assert.equal(check(initial,born.state).allowed,true);
  const fostered=structuredClone(born.state);
  fostered.litters[0].fosteredOut=1;
  fostered.animals[2].fosterDamId="other";
  assert.equal(check(born.state,fostered).after,2);
  const increased={...fostered.litters[0],bornAlive:6,lostBeforeWeaning:1};
  const edit=life.autoCreateBornOffspring({...fostered,litters:[increased]},increased);
  assert.equal(edit.created.length,1);
  assert.ok(edit.state.animals.every(a=>a.status!=="Deceased"));
  const grown=structuredClone(fostered);
  grown.litters[0].weaned=5;
  grown.animals[2].status="Retained";
  assert.equal(check(fostered,grown).allowed,true);
  assert.equal(check(fostered,grown).after,7);
  const sold=structuredClone(grown);
  sold.animals[2].status="Sold";
  assert.equal(check(grown,sold).allowed,true);
  assert.equal(check(sold,grown).allowed,false);
  const fake={...grown.animals[3],id:"purchase",status:"Growing",acquiredDate:"2026-05-29"};
  const more={...sold,animals:[...sold.animals,fake]};
  assert.equal(check(sold,more).allowed,false);
  const unlimited=policy("member");
  assert.equal(unlimited.validateAnimalTransition(sold.animals,more.animals,sold,more).allowed,true);
  unlimited.applyAccessProfile({membership_tier:tier,membership_source:"default"});
  assert.equal(unlimited.validateAnimalTransition(sold.animals,more.animals,sold,more).allowed,false);
  assert.equal(sold.animals.length,7);
});
for(const species of ["Cat","Cavy"])test(species+" birth links eligible history, creates once and matches manual certainty",()=>{
  let state=herd(species);
  const cat=species==="Cat";
  const save=(entry)=>cat?cats.appendEvent(state,"dam",entry,{accountId:"me"}):cavies.addRecord(state,"dam",entry,{ownerId:"me"});
  state.animals.push({id:"s2",name:"Red",sex:"Male",species});
  for(const id of ["s","s2"]){
    const event=save(cat?{kind:"mating",date:"2026-03-01",sireId:id}:{type:"exposure",date:"2026-03-01",endDate:"2026-03-03",boarId:id});
    assert.ok(event.valid,event.issues?.join());
    state=event.state;
  }
  const birth={kind:"birth",type:"birth",date:"2026-05-05",bornAlive:2};
  const result=save(birth);
  assert.ok(result.valid,result.issues?.join());
  assert.equal(result.litter.relatedReproductionEventIds.length,2);
  const babies=result.state.animals.filter(a=>a.sourceBirthId===result.litter.id);
  assert.equal(babies.length,2);
  const manualState={...state,litters:[{...result.litter,offspringIds:[]}]};
  const generate=cat?require("../feline-kittens-v2.0.3.js").createKittens:require("../cavy-offspring-v2.0.3.js").generatePups;
  const manual=generate(manualState,result.litter.id,[{id:"manual",name:"Young"}]);
  assert.ok(manual.valid,manual.issues?.join());
  assert.equal(babies[0].paternityStatus,manual.created[0].paternityStatus);
  assert.deepEqual(babies[0].potentialSireIds,["s","s2"]);
  assert.equal(pedigree.uncertainSire(babies[0]),true);
  assert.equal(babies[0].sireId,"");
  state=result.state;
  const retry=save(birth);
  assert.ok(retry.valid,retry.issues?.join());
  assert.equal(retry.state.litters.length,1);
  assert.equal(retry.state.animals.length,5);
  assert.equal(retry.state.tasks.filter(t=>t.reminderType==="weaning").length,1);
  assert.equal(result.litter.expectedWeanDate,cat?"2026-06-30":"2026-05-26");
  const edited=save({...birth,expectedWeanDate:"2026-06-01",bornAlive:3});
  assert.ok(edited.valid,edited.issues?.join());
  assert.equal(edited.state.animals.length,6);
  assert.equal(edited.state.tasks.find(t=>t.reminderType==="weaning").dueDate,"2026-06-01");
  assert.equal(save({...birth,bornAlive:1}).valid,false);
});
test("dog generic offspring preserve candidates and never assert a sire",()=>{
  const state={...herd("Dog"),litters:[litter]};
  const baby=life.autoCreateBornOffspring(state,litter).created[0];
  assert.equal(baby.sireId,"");
  assert.deepEqual(baby.canineParentage,life.dogParentage(state,litter).canineParentage);
  assert.equal(pedigree.uncertainSire(baby),true);
});
test("expected weaning moves only with an automatic plan",()=>{
  for(const [species,days] of [["Rabbit",42],["Dog",56],["Cat",56],["Cavy",21]]){
    const initial=schedule.planWeaning(species,"2026-01-01");
    assert.equal(initial.expectedWeanDate,schedule.plusDays("2026-01-01",days));
    const manual=schedule.planWeaning(species,"2026-01-01",initial,"2026-04-01");
    assert.deepEqual(schedule.planWeaning(species,"2026-01-02",manual),manual);
    assert.notEqual(schedule.planWeaning(species,"2026-01-02",initial).expectedWeanDate,initial.expectedWeanDate);
    assert.equal(initial.weanedDate,undefined);
  }
});
function sale(status){
  const source=herd("Cat");
  source.animals.push({species:"Cat",id:"child",name:"Kit",sireId:"s",damId:"dam",sourceBirthId:"secret-birth",
    paternityStatus:status,potentialSireIds:["s"],paternityEvidence:{reference:"lab-report-7",basis:status},genetics:{test:"private"}});
  source.sales=[{id:"sale",saleNumber:"A",status:"Completed",items:[{animalId:"child"}]}];
  return transfer.buildTransferPayload(source,"sale",{transferCategories:{genetics:false}});
}
test("transfer without genetics remaps DNA evidence, disputed and legacy references conservatively",()=>{
  for(const status of ["dna-confirmed","disputed","unknown","legacy"]){
    const payload=sale(status);
    if(status==="legacy")for(const k of ["paternityStatus","paternityEvidence","potentialSireIds","birthRecorded"])delete payload.animals[0][k];
    const {state}=transfer.applyIncomingTransfer(herd("Rabbit"),payload,{serverTransferId:"server"});
    const child=state.animals.find(a=>a.name==="Kit");
    const sire=state.animals.find(a=>a.id===child.sireId);
    assert.equal(sire.species,"Cat");
    assert.notEqual(sire.id,"s");
    assert.equal(child.sourceBirthId,"");
    assert.equal(child.genetics,null);
    if(status!=="legacy"){
      assert.equal(child.birthProvenance.transferId,"server");
      assert.deepEqual(child.potentialSireIds,[sire.id]);
      assert.equal(child.paternityEvidence.reference,"lab-report-7");
    }else assert.equal(child.paternityStatus,"recorded-unverified");
    assert.equal(pedigree.uncertainSire(child,sire),status!=="dna-confirmed");
  }
});
test("dashboard reports oldest first and exposes all tasks, linked growth names and breeding actions",()=>{
  const state=herd("Rabbit");
  state.tasks=Array.from({length:9},(_,i)=>({id:"t"+i,dueDate:"2026-05-0"+(9-i),title:"Task "+i,animalId:"dam"}));
  state.breedings[0].dueDate="2026-07-01";
  state.animals[0].sourceBirthId="prior";
  state.animals[0].growthRecords=[{date:"2026-01-01",grams:35}];
  const html=dashboard.panelHtml(state,String,String,"2026-06-01");
  assert.ok(html.indexOf("Task 8")<html.indexOf("Task 0"));
  assert.equal(html.match(/data-record-kind="task"/g).length,9);
  assert.match(html,/Show 5 more overdue/);
  assert.match(html,/data-record-kind="breeding"/);
  assert.match(html,/June/);
});
for(const species of ["Rabbit","Dog","Cat","Cavy"])test(species+" standard documents disclose origin and preserve disputed parentage",()=>{
  const animal={species,name:"Scout",paternityStatus:"disputed",id:"child"};
  assert.equal(pedigree.sireLabel(animal),"Disputed parentage");
  const graph={root:{animal},nodes:[{generation:0,animal,relation:"Subject"}]};
  const html=print.buildHtml({graph,subject:animal,config:{generations:4,rootFields:["name"],ancestorFields:["name"],photos:false,unknownDisplay:"label"},speciesIcon:()=>"-"});
  for(const output of [html,certificate.certificateBodyHtml({animal})])assert.match(output,/not an official registry-issued/);
});

test("acceptance after response loss, device write failure and account change stays recoverable",async()=>{
  const payload=sale("disputed");
  let state=herd("Rabbit"),user="buyer",mode="limit",accepted=false,calls=0,writes=0;
  const messages=[],listeners={};
  const document={readyState:"loading",querySelector:()=>null,querySelectorAll:()=>[],
    addEventListener:(name,fn)=>{listeners[name]=fn;},
    body:{appendChild:node=>messages.push(node.textContent)},
    createElement:()=>({addEventListener(){},remove(){},classList:{add(){},remove(){}}})};
  const context={document,setTimeout(){},requestAnimationFrame(){},HerdHarborDirectTransferCore:transfer,
    HerdHarborBreedingIntegrity203:require("../breeding-integrity-v2.0.3.js"),
    HerdHarborApp:{getState:()=>state,workspaceCurrent:()=>true,commitState(next){
      if(mode==="disk-full")return false;
      writes++;state=next;return true;
    }},
    HerdHarborStateStore:{activeOwnerId:()=>user},HerdHarborMembership:{enforceAnimalTransition:()=>mode!=="limit"},
    HerdHarborCloud:{getSession:()=>({user:{id:user}}),getSyncDetails:()=>({unsynced:true}),
      async invokeFunction(_,request){
        const row={id:"receipt",status:accepted?"accepted":"pending"};
        if(request.action==="prepare_accept")return {transfer:{...row,payload}};
        if(request.action==="complete_accept"){
          accepted=true;calls++;
          if(mode==="offline")throw Error("Lost response");
          if(mode==="switch"){user="other";listeners["herdharbor:auth-boundary"]();}
          return {transfer:{...row,status:"accepted"}};
        }
        if(request.action==="inbox")return {transfers:[row]};
        return {};
      }}};
  context.window=context;
  vm.runInNewContext(read("direct-transfer-v1.8.2.js"),context);
  const api=context.HerdHarborDirectTransfers;
  await api.accept("receipt");
  assert.equal(calls,0);
  for(mode of ["offline","disk-full","switch"]){
    await api.accept("receipt");
    assert.equal(accepted,true);
    assert.equal(writes,0);
    assert.equal(state.animals.length,2);
  }
  user="buyer";listeners["herdharbor:auth-boundary"]();
  mode="recover";
  await api.refresh();
  assert.equal(api.getInbox()[0].status,"accepted");
  await api.accept("receipt",true);
  assert.equal(writes,1,messages.join(" "));
  assert.equal(state.transfers.length,1);
  assert.equal(state.animals.length,5);
  assert.ok(messages.some(m=>/Cloud sync pending/.test(m)));
  await api.accept("receipt",true);
  assert.equal(writes,1);
  assert.equal(state.animals.length,5);
});


for(const species of ["Cat","Cavy"])test(species+" weaning review can be disabled, restored, rescheduled, and manually completed",()=>{
  const cat=species==="Cat";
  let state=herd(species);
  const birth={kind:"birth",type:"birth",date:"2026-05-05",bornAlive:1};
  const save=(entry)=>{
    const input={...birth,...entry};
    const result=cat?cats.appendEvent(state,"dam",input,{accountId:"me"}):cavies.addRecord(state,"dam",input,{ownerId:"me"});
    assert.ok(result.valid,result.issues?.join());state=result.state;
    return result;
  };
  const initial=save({});
  const date=initial.litter.expectedWeanDate;
  const reminder=()=>state.tasks.find(t=>t.reminderType==="weaning");
  assert.equal(reminder().completed,false);
  save({weaningPlan:"disabled"});
  assert.equal(reminder().completed,true);
  assert.equal(reminder().completionReason,"workflow_reminder_removed");
  assert.equal(state.litters[0].expectedWeanDate,"");
  save({weaningPlan:"default"});
  assert.equal(reminder().dueDate,date);
  assert.equal(reminder().completed,false);
  reminder().completed=true;reminder().completedAt="2026-05-10T00:00:00Z";
  save({});
  assert.equal(reminder().completed,true);
  save({weaningPlan:"disabled"});
  save({weaningPlan:"default"});
  assert.equal(reminder().completed,true);
  assert.equal(reminder().completedAt,"2026-05-10T00:00:00Z");
  save({expectedWeanDate:"2026-07-01"});
  assert.equal(reminder().completed,false);
  assert.equal(reminder().dueDate,"2026-07-01");
  save({});
  assert.equal(reminder().dueDate,"2026-07-01");
  assert.equal(state.tasks.filter(t=>t.reminderType==="weaning").length,1);
  assert.equal(state.animals.length,3);
  assert.equal(state.litters[0].weaned,0);
});


for(const dependent of [true,false])test("rabbit "+(dependent?"kit":"adult")+" transfer preserves recorded sire, ancestry and explicit uncertainty",()=>{
  const source=herd("Rabbit");
  source.animals[1].tattoo="SIRE-42";
  source.animals.push({id:"young",name:"Young",species:"Rabbit",sex:"Female",sireId:"s",damId:"dam",...(dependent?{sourceBirthId:"birth"}:{})});
  source.sales=[{id:"sale",saleNumber:"R42",status:"Completed",items:[{animalId:"young"}]}];
  const buyer={animals:[{id:"existing",name:"Blue",species:"Rabbit",sex:"Male",tattoo:"SIRE-42",status:"Ancestor Only"}],transfers:[]};
  const payload=transfer.buildTransferPayload(source,"sale",{});
  const result=transfer.applyIncomingTransfer(buyer,payload,{serverTransferId:"rabbit-receipt"});
  const child=result.state.animals.find(a=>a.id===result.subjectAnimalIds[0]);
  const sire=result.state.animals.find(a=>a.id===child.sireId);
  assert.equal(sire.id,"existing");
  assert.equal(result.state.animals.filter(a=>a.tattoo==="SIRE-42").length,1);
  assert.equal(pedigree.uncertainSire(child,sire),false);
  assert.equal(pedigree.sireLabel(child,sire),"Recorded sire (breeder record)");
  assert.equal(child.paternityStatus,"");
  assert.equal(transfer.applyIncomingTransfer(result.state,payload,{serverTransferId:"rabbit-receipt"}).alreadyImported,true);
  payload.animals.find(a=>a.id==="young").paternityStatus="disputed";
  const disputed=transfer.applyIncomingTransfer(buyer,payload,{serverTransferId:"rabbit-disputed"});
  const uncertain=disputed.state.animals.find(a=>a.id===disputed.subjectAnimalIds[0]);
  assert.equal(pedigree.uncertainSire(uncertain),true);
  assert.equal(pedigree.sireLabel(uncertain),"Disputed parentage");
  assert.equal(buyer.animals.length,1);
});
test("local tags deduplicate compatible ancestors but never conflate owned or conflicting animals",()=>{
  const source=herd("Rabbit");
  source.animals[1].tag="T42";source.animals[1].dob="2025-01-01";
  source.animals.push({id:"young",name:"Young",species:"Rabbit",sireId:"s",damId:"dam"});
  source.sales=[{id:"sale",saleNumber:"TAG42",status:"Completed",items:[{animalId:"young"}]}];
  const payload=transfer.buildTransferPayload(source,"sale",{});
  const candidate={id:"existing",species:"Rabbit",sex:"Male",tag:"T42",dob:"2025-01-01",status:"Ancestor Only"};
  for(const [records,expected] of [[[candidate],true],[[{...candidate,status:"Active"}],false],[[{...candidate,dob:"2025-02-01"}],false],[[candidate,{...candidate,id:"another"}],false]]){
    const result=transfer.applyIncomingTransfer({animals:records,transfers:[]},payload,{serverTransferId:"tag"});
    const child=result.state.animals.find(a=>a.id===result.subjectAnimalIds[0]);
    assert.equal(child.sireId==="existing",expected);
  }
});
