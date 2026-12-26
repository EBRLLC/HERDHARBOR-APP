(function(root,factory){"use strict";const api=factory();
if(typeof module==="object"&&module.exports)module.exports=api;
if(root)root.HerdHarborBreederDashboard203=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){"use strict";
const text=x=>String(x==null?"":x).trim(),arr=x=>Array.isArray(x)?x:[];
const species=x=>{const value=text(x).toLowerCase();
 if(["rabbit","rabbits"].includes(value))return "Rabbit";
 if(["dog","dogs","canine"].includes(value))return "Dog";
 if(["cat","cats","feline"].includes(value))return "Cat";
 if(["cavy","cavies","guinea pig","guinea pigs","guinea-pig","guinea-pigs"].includes(value))return "Cavy";
 return text(x);};
const dateOnly=x=>{x=text(x);if(!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;
 const d=new Date(x+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x;};
const inactive=a=>["sold","archived","deceased","transferred"].includes(text(a?.status).toLowerCase())||a?.ancestorOnly===true||a?.isAncestorOnly===true;
const plusDays=(date,n)=>{if(!dateOnly(date))return "";const d=new Date(date+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const birthInWindow=(state,damId,earliest,latest)=>
 arr(state?.litters).some(litter=>text(litter?.damId)===text(damId)&&dateOnly(litter?.birthDate)&&
  litter.birthDate>=earliest&&litter.birthDate<=latest);
function build(state,filter={}){
 const animals=arr(state?.animals),byId=new Map(),duplicates=new Set();
 for(const animal of animals){const id=text(animal?.id);if(!id)continue;if(byId.has(id))duplicates.add(id);else byId.set(id,animal);}
 for(const id of duplicates)byId.delete(id);
 const calendar=[],review=[],seen=new Set();
 const linkedTasks=new Set(arr(state?.tasks).filter(t=>t.sourceType==="cavy-reproduction").map(t=>JSON.stringify([t.animalId,t.sourceRecordId])));
 const today=dateOnly(filter.today)?filter.today:"";
 const push=(event)=>{
  if(!event||!dateOnly(event.date))return;
  const id=text(event.id);if(!id||seen.has(id))return;seen.add(id);
  calendar.push({id,date:event.date,species:event.species||"Unknown",animalId:event.animalId||"",
   label:event.label||"",evidence:event.evidence||"breeder-recorded",
   source:event.source||"",status:event.status||(today&&event.date<today?"overdue":"scheduled")});
 };
 for(const record of arr(state?.breedings)){
  const id=text(record?.id),dam=byId.get(text(record?.femaleId));
  if(!id||!dam){if(id)review.push({id,reason:"Breeding dam missing or ambiguous."});continue;}
  if(inactive(dam))continue;
  const label=species(dam.species);
  if(dateOnly(record.pregnancyCheckDate)&&!["Delivered","Cancelled","Not pregnant"].includes(record.status))
   push({id:"breeding:"+id+":check",date:record.pregnancyCheckDate,species:label,
    animalId:dam.id,label:"Pregnancy check due",source:"breeding",evidence:"breeder-scheduled"});
  if(dateOnly(record.dueDate)&&!["Delivered","Cancelled","Not pregnant"].includes(record.status))
   push({id:"breeding:"+id+":due",date:record.dueDate,species:label,animalId:dam.id,
    label:"Estimated "+(label==="Rabbit"?"kindling":label==="Dog"?"whelping":label==="Cat"?"queening":label==="Cavy"?"cavy birth":"birth"),
    source:"breeding",evidence:"due-date-estimate-not-confirmation"});
 }
 for(const animal of animals){
  const id=text(animal?.id);if(!id||duplicates.has(id)||inactive(animal))continue;
  if(species(animal.species)==="Cat")for(const record of arr(animal.felineReproduction?.events)){
   if(record.kind!=="mating"||!dateOnly(record.date))continue;
   if(birthInWindow(state,id,plusDays(record.date,63),plusDays(record.date,71)))continue;
   const latestAssessment=arr(animal.felineReproduction?.events).filter(e=>e.kind==="pregnancy-assessment"&&
     dateOnly(e.date)&&e.date>=record.date&&e.date<=plusDays(record.date,71))
     .sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
   if(text(latestAssessment?.result).toLowerCase()==="negative")continue;
   const d=new Date(record.date+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+65);
   push({id:"feline:"+id+":"+record.id+":due",date:d.toISOString().slice(0,10),species:"Cat",
    animalId:id,label:"Estimated queening",evidence:"mating-date-estimate-not-confirmation",source:"feline"});
  }
  if(species(animal.species)==="Cavy")for(const record of arr(animal.cavyReproduction?.records)){
   if(dateOnly(record.followUpDate)&&!linkedTasks.has(JSON.stringify([id,record.id])))
    push({id:"cavy:"+id+":"+record.id+":followup",date:record.followUpDate,species:"Cavy",
     animalId:id,label:"Sow follow-up",source:"cavy",evidence:"breeder-scheduled"});
   if(record.type!=="exposure"||!dateOnly(record.date)||!dateOnly(record.endDate)||record.endDate<record.date)continue;
   const earliest=plusDays(record.date,59),latest=plusDays(record.endDate,72);
   if(birthInWindow(state,id,earliest,latest)||
      arr(animal.cavyReproduction?.records).some(outcome=>outcome.type==="birth"&&dateOnly(outcome.date)&&
        outcome.date>=earliest&&outcome.date<=latest))continue;
   const latestAssessment=arr(animal.cavyReproduction?.records).filter(e=>e.type==="pregnancy-assessment"&&
     dateOnly(e.date)&&e.date>=record.date&&e.date<=latest)
     .sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
   if(text(latestAssessment?.result).toLowerCase()==="negative")continue;
   const d=new Date(record.endDate+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+68);
   push({id:"cavy:"+id+":"+record.id+":due",date:d.toISOString().slice(0,10),species:"Cavy",
    animalId:id,label:"Estimated cavy birth",source:"cavy",evidence:"exposure-date-estimate-not-confirmation"});
  }
 }
 for(const task of arr(state?.tasks))if(!task.completed&&!task.cancelled&&!["cancelled","canceled","completed","archived"].includes(text(task.status).toLowerCase())&&dateOnly(task.dueDate)&&text(task.id)){
  const animal=byId.get(text(task.animalId));
  if(animal&&inactive(animal))continue;
  push({id:"task:"+task.id,date:task.dueDate,species:species(animal?.species||"Farm"),
   animalId:animal?.id||"",label:task.title||"Follow-up",source:"task",evidence:"user-task"});
 }
 calendar.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const selected=calendar.filter(x=>(!filter.species||x.species===filter.species)&&
   (!filter.from||x.date>=filter.from)&&(!filter.to||x.date<=filter.to));
 const counts={};for(const item of selected)counts[item.species]=(counts[item.species]||0)+1;
 const litters=arr(state?.litters),birthsBySpecies={};
 for(const litter of litters){
  const dam=byId.get(text(litter.damId));
  if(!dam){review.push({id:text(litter.id),reason:"Litter dam missing or ambiguous."});continue;}
  const key=species(dam.species),row=birthsBySpecies[key]||{litters:0,bornAlive:0,stillborn:0,weaned:0};
  row.litters++;row.bornAlive+=Math.max(0,Number(litter.bornAlive)||0);
  row.stillborn+=Math.max(0,Number(litter.stillborn)||0);
  row.weaned+=Math.max(0,Number(litter.weaned)||0);
  birthsBySpecies[key]=row;
 }
 return {calendar:selected,counts,birthsBySpecies,review,sourceCount:calendar.length};
}
function growthReport(state,filter={}){
 const animals=arr(state?.animals),counts=new Map(),bySpecies={},latestByAnimal=[];
 for(const a of animals)if(text(a?.id))counts.set(text(a.id),(counts.get(text(a.id))||0)+1);
 for(const animal of animals){
  const id=text(animal?.id),label=species(animal?.species);
  if(!id||counts.get(id)!==1||!text(animal?.sourceBirthId)||!["Rabbit","Dog","Cat","Cavy"].includes(label))continue;
  if(filter.species&&label!==species(filter.species))continue;
  const source=label==="Rabbit"?animal.growthRecords:label==="Dog"?animal.puppyObservations:label==="Cat"?animal.kittenCare:animal.cavyCare;
  const valid=arr(source).filter(row=>(label==="Rabbit"||text(row?.kind)==="weight")&&dateOnly(row?.date)&&
    Number.isFinite(Number(row?.grams))&&Number(row.grams)>0&&Number(row.grams)<1000000);
  if(!valid.length)continue;
  valid.sort((a,b)=>a.date.localeCompare(b.date)||text(a.id).localeCompare(text(b.id)));
  const latest=valid[valid.length-1];
  const row=bySpecies[label]||{animals:0,measurements:0};
  row.animals++;row.measurements+=valid.length;bySpecies[label]=row;
  latestByAnimal.push({animalId:id,species:label,date:latest.date,grams:Number(latest.grams),measurements:valid.length});
 }
 latestByAnimal.sort((a,b)=>b.date.localeCompare(a.date)||a.animalId.localeCompare(b.animalId));
 return {bySpecies,latestByAnimal,animalsWithWeights:latestByAnimal.length,
  measurements:latestByAnimal.reduce((sum,row)=>sum+row.measurements,0)};
}
function panelHtml(state,escapeHtml,formatDate,today=""){
 const esc=typeof escapeHtml==="function"?escapeHtml:x=>text(x).replace(/&/g,"&amp;").replace(/</g,"&lt;");
 const fmt=typeof formatDate==="function"?formatDate:x=>x;
 const result=build(state,{today});
 const overdue=result.calendar.filter(x=>x.status==="overdue");
 const upcoming=result.calendar.filter(x=>x.status!=="overdue");
 const names=new Map(arr(state?.animals).map(a=>[a.id,a.name||a.tag||"Unnamed animal"]));
 const events=[...overdue.slice(0,4),...upcoming.slice(0,8)];
 const action=x=>{
  const kind=x.source==="task"?"task":x.source==="breeding"?"breeding":"animal";
  const id=kind==="task"?x.id.slice(5):kind==="breeding"?x.id.slice(9,x.id.lastIndexOf(":")):x.animalId;
  const name=names.get(x.animalId);
  const label=name?x.label+" · "+name:x.label;
  return '<button type="button" class="button button-ghost button-small" data-record-kind="'+kind+'" data-record-key="'+esc(id).replace(/"/g,"&quot;")+'">'+esc(label)+'</button>';
 };
 const rows=items=>items.map(x=>'<tr><td>'+esc(fmt(x.date))+'</td><td>'+esc(x.species)+'</td><td>'+action(x)+'</td><td>'+esc(x.evidence.replace(/-/g," "))+'</td><td>'+esc(x.status)+'</td></tr>').join("");
 const growth=growthReport(state),recentGrowth=growth.latestByAnimal.slice(0,6);
 const litters=Object.entries(result.birthsBySpecies).sort((a,b)=>a[0].localeCompare(b[0]));
 return '<section class="panel" data-hh-breeder-dashboard aria-label="Unified breeding calendar" style="margin-bottom:20px">'+
 '<div class="panel-header"><div><h3>Unified breeding calendar</h3><small>Breeder-entered dates, follow-ups & estimates across species</small></div></div>'+
 (events.length?'<div class="data-table-wrap"><table class="data-table compact-table"><thead><tr><th>Date</th><th>Species</th><th>Next action</th><th>Basis</th><th>Status</th></tr></thead><tbody>'+
 rows(events)+'</tbody></table></div>':'<p class="muted">No upcoming breeder events recorded.</p>')+
 (overdue.length>4?'<details><summary>Show '+(overdue.length-4)+' more overdue items</summary><div class="data-table-wrap"><table class="data-table compact-table"><tbody>'+rows(overdue.slice(4))+'</tbody></table></div></details>':'')+
 (litters.length?'<h4>Recorded litter outcomes</h4><div class="data-table-wrap"><table class="data-table compact-table"><thead><tr><th>Species</th><th>Litters</th><th>Born alive</th><th>Weaned</th></tr></thead><tbody>'+
 litters.map(([key,row])=>'<tr><td>'+esc(key)+'</td><td>'+row.litters+'</td><td>'+row.bornAlive+'</td><td>'+row.weaned+'</td></tr>').join("")+'</tbody></table></div>':'')+
 (recentGrowth.length?'<h4>Latest offspring weights</h4><div class="data-table-wrap"><table class="data-table compact-table"><thead><tr><th>Animal</th><th>Species</th><th>Date</th><th>Weight (g)</th></tr></thead><tbody>'+
 recentGrowth.map(row=>'<tr><td>'+action({source:"growth",label:"Weight",animalId:row.animalId})+'</td><td>'+esc(row.species)+'</td><td>'+esc(fmt(row.date))+'</td><td>'+row.grams+'</td></tr>').join("")+'</tbody></table></div>':'')+
 '<p class="muted">Dates are planning estimates. They do not establish pregnancy, paternity or veterinary diagnoses.</p>'+
 (result.review.length?'<p class="muted">Records needing identity review: '+result.review.length+'</p>':'')+
 '</section>';
}
return Object.freeze({VERSION:"2.0.3",build,growthReport,panelHtml});
});