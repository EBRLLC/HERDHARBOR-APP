(function(root,factory){"use strict";const api=factory(root);if(typeof module==="object"&&module.exports)module.exports=api;if(root)root.HerdHarborCanineGenetics=api;})(typeof globalThis!=="undefined"?globalThis:this,function(root){"use strict";
const VERSION="2.0.4", SOURCE="canine-family-inferred";
const clean=v=>String(v==null?"":v).trim();
const dog=a=>/^(dog|dogs|canine)$/i.test(clean(a?.species));
const owner=a=>clean(a?.ownerId||a?.userId||a?.accountId);
const sex=a=>clean(a?.sex).toLowerCase();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const definitions=[
 ["dog-mlph-d1","MLPH d1 dilution","MLPH","c.-22G>A","d1","https://vgl.ucdavis.edu/test/dilute-dog","coat","Only d1 is tracked. Other MLPH variants and pigment genes can affect dilution."],
 ["dog-fgf5-l","FGF5 long-hair L","FGF5","p.Cys95Phe","L","https://vgl.ucdavis.edu/test/coat-length-dog","coat","Only the L variant is tracked. Other FGF5 variants may produce long hair."],
 ["dog-dnm1-eic","Exercise-induced collapse (EIC)","DNM1","c.767G>T","EIC","https://vgl.ucdavis.edu/test/exercise-induced-collapse","health","Two copies confer EIC susceptibility; clinical expression varies. Not a diagnosis."],
 ["dog-prcd","Progressive rod-cone degeneration (prcd-PRA)","PRCD","c.5G>A (p.Cys2Tyr)","PRCD","https://vgl.ucdavis.edu/test/pra-prcd","health","Two copies confer risk of this form of PRA; other PRA variants and variable onset remain possible."]
];
const LOCI=Object.freeze(Object.fromEntries(definitions.map(([id,label,gene,variant,alt,sourceUrl,kind,note])=>[id,Object.freeze({label,gene,variant,alleles:Object.freeze(["N",alt]),sourceUrl,kind,note,inheritance:"autosomal-recessive"})])));
const record=(a,l)=>a?.genetics?.loci?.[l];
const locked=r=>["dna-confirmed","test-reported","confirmed"].includes(r?.source)||["dna-confirmed","test-reported","confirmed"].includes(r?.status);
const pair=(l,p)=>Array.isArray(p)&&p.length===2&&p.every(x=>LOCI[l]?.alleles.includes(x))?p.slice().sort((a,b)=>LOCI[l].alleles.indexOf(a)-LOCI[l].alleles.indexOf(b)):null;
const direct=(a,l)=>{const r=record(a,l);return dog(a)&&r&&["breeder-reported","test-reported","dna-confirmed"].includes(r.source)&&clean(r.evidenceRef)?pair(l,r.alleles):null;};
const options=(a,l)=>{const r=record(a,l),p=direct(a,l);if(p)return [p];if(!dog(a)||r?.source!==SOURCE)return [];
 return [...new Map((Array.isArray(r.possibleGenotypes)?r.possibleGenotypes:[]).map(row=>pair(l,row.alleles)).filter(Boolean).map(p=>[p.join("/"),p])).values()];};
function cross(l,a,b){
 const p=pair(l,a),q=pair(l,b);if(!p||!q)return [];
 const map=new Map();for(const x of p)for(const y of q){const k=pair(l,[x,y]).join("/");map.set(k,(map.get(k)||0)+.25);}
 return [...map].sort(([a],[b])=>a.localeCompare(b)).map(([k,probability])=>({alleles:k.split("/"),probability}));
}
function compatible(a,b){return dog(a)&&dog(b)&&clean(a.id)&&clean(b.id)&&clean(a.id)!==clean(b.id)&&owner(a)===owner(b)&&["male","female"].includes(sex(a))&&["male","female"].includes(sex(b))&&sex(a)!==sex(b);}
function predict(a,b){
 if(!compatible(a,b))return {valid:false,reason:"Select two distinct, same-account dogs with opposite recorded sex.",loci:[]};
 return {valid:true,loci:Object.entries(LOCI).map(([id,def])=>{
  const p=options(a,id),q=options(b,id),exact=!!(direct(a,id)&&direct(b,id)),map=new Map();
  for(const x of p)for(const y of q)for(const row of cross(id,x,y))map.set(row.alleles.join("/"),{...row,probability:exact?row.probability:null});
  const outcomes=[...map.values()].sort((a,b)=>a.alleles.join("/").localeCompare(b.alleles.join("/")));
  const risk=outcomes.find(r=>r.alleles.every(v=>v===def.alleles[1]));
  return {id,exact,outcomes,review:def.kind==="health"&&(!outcomes.length||!!risk),twoCopyProbability:exact?(risk?.probability||0):null};
 }),merleNotice:[a,b].some(x=>/\bmerle\b/i.test([x.color,x.variety,x.canine?.coatColor].map(clean).join(" ")))?"Merle reported: review PMEL allele-length testing and hearing/vision risk before breeding. A visible non-merle coat does not establish absence of merle.":"Merle not assessed; coat appearance does not establish PMEL genotype."};
}
function editEvidence(animal,l,input){
 if(!dog(animal)||!Object.hasOwn(LOCI,l))return {ok:false,error:"Unsupported dog variant."};
 const previous=record(animal,l);
 if(locked(previous))return {ok:false,error:"Documented test evidence cannot be overwritten or cleared here."};
 if(input?.clear===true){const loci={...(animal.genetics?.loci||{})};delete loci[l];return {ok:true,animal:{...animal,genetics:{...animal.genetics,loci}}};}
 const alleles=pair(l,input?.alleles),evidenceRef=clean(input?.evidenceRef);
 if(!alleles||!evidenceRef||evidenceRef.length>250)return {ok:false,error:"Choose a complete genotype and provide a reference (up to 250 characters)."};
 const source=input?.source==="test-reported"?"test-reported":"breeder-reported";
 return {ok:true,animal:{...animal,genetics:{...animal.genetics,loci:{...animal.genetics?.loci,[l]:{alleles,source,status:source,evidenceRef}}}}};
}
function eligible(child,sire,dam){
 if(!compatible(sire,dam)||sex(sire)!=="male"||sex(dam)!=="female"||!dog(child)||owner(child)!==owner(sire)||clean(child.id)===clean(sire.id)||clean(child.id)===clean(dam.id))return false;
 const status=clean(child.paternityStatus).toLowerCase(),canine=child.canineParentage;
 if(["unknown","unresolved","unresolved-multiple-sires","recorded-unverified","disputed"].includes(status))return false;
 if(canine){
  if(!["breeder_recorded_from_all_mating_events","breeder_confirmed"].includes(clean(canine.status))||clean(canine.damId)!==clean(dam.id))return false;
  if(canine.status==="breeder_confirmed"&&!clean(canine.evidenceNote))return false;
  const ref=canine.sireRef;
  if(ref?.type==="owned_dog"){if(clean(ref.id)!==clean(sire.id))return false;}
  else if(ref?.type==="external_stud"){if(!clean(ref.id)||clean(ref.id)!==clean(sire.externalStudId))return false;}
  else return false;
 }
 if(clean(child.sourceBirthId)&&!canine)return false;
 const choices=[...new Set((Array.isArray(child.potentialSireIds)?child.potentialSireIds:[]).map(clean).filter(Boolean))];
 if(choices.length&&(!choices.includes(clean(sire.id))||(choices.length>1&&!["breeder-attributed","dna-confirmed"].includes(status))))return false;
 return true;
}
function reconcile(state){
 if(!Array.isArray(state?.animals))return {state,changed:0,skipped:true};
 const counts=new Map(),byId=new Map();
 for(const a of state.animals){const id=clean(a?.id);if(id){counts.set(id,(counts.get(id)||0)+1);byId.set(id,a);}}
 for(const [id,n] of counts)if(n!==1)byId.delete(id);
 const dependencies=new Map(),children=new Map();
 for(const [id,a] of byId){if(!dog(a))continue;const sire=byId.get(clean(a.sireId)),dam=byId.get(clean(a.damId));
  if(!eligible(a,sire,dam))continue;
  dependencies.set(id,2);
  for(const p of [sire,dam]){const k=clean(p.id);if(!children.has(k))children.set(k,[]);children.get(k).push(id);}
 }
 // Use the whole recorded graph to detect ancestral cycles, including
 // those outside a valid immediate pair. Unknown ancestors are not invented.
 function cycle(id){const seen=new Set(),active=new Set(),stack=[[id,false]];
  while(stack.length){const [k,exit]=stack.pop();if(exit){active.delete(k);seen.add(k);continue;}
   if(active.has(k))return true;if(seen.has(k)||!byId.has(k))continue;
   if(seen.size+active.size>1024)return true;
   active.add(k);const a=byId.get(k);stack.push([k,true],[clean(a.sireId),false],[clean(a.damId),false]);
  }return false;
 }
 const resolved=new Map(),queue=[...byId].filter(([id,a])=>dog(a)&&!dependencies.has(id)).map(([id])=>id);
 let changed=0;
 function process(id,allow){
  const a=byId.get(id),old=a.genetics?.loci||{},loci={...old};
  const sire=resolved.get(clean(a.sireId)),dam=resolved.get(clean(a.damId));
  for(const l of Object.keys(LOCI)){
   const previous=old[l];if(previous&&previous.source!==SOURCE)continue;
   if(!allow||!sire||!dam){if(previous)delete loci[l];continue;}
   const p=options(sire,l),q=options(dam,l),map=new Map(),exact=!!(direct(sire,l)&&direct(dam,l));
   for(const x of p)for(const y of q)for(const r of cross(l,x,y))map.set(r.alleles.join("/"),{...r,probability:exact?r.probability:null});
   const possibleGenotypes=[...map.values()].sort((a,b)=>a.alleles.join("/").localeCompare(b.alleles.join("/")));
   if(!possibleGenotypes.length){if(previous)delete loci[l];continue;}
   loci[l]={source:SOURCE,status:possibleGenotypes.length===1?"model-inferred":"possible",alleles:possibleGenotypes.length===1?possibleGenotypes[0].alleles:[],possibleGenotypes,relatedAnimalIds:[clean(sire.id),clean(dam.id)]};
  }
  const next=same(loci,old)?a:{...a,genetics:{...a.genetics,loci}};if(next!==a)changed++;
  resolved.set(id,next);
 }
 for(let i=0;i<queue.length;i++){const id=queue[i];process(id,dependencies.has(id)&&!cycle(id));for(const child of children.get(id)||[]){const left=dependencies.get(child)-1;dependencies.set(child,left);if(left===0)queue.push(child);}}
 for(const [id,a] of byId)if(dog(a)&&!resolved.has(id))process(id,false);
 return {state:changed?{...state,animals:state.animals.map(a=>resolved.get(clean(a?.id))||a)}:state,changed,skipped:false};
}
const esc=v=>clean(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function openForAnimal(id){
 const app=root.HerdHarborApp,doc=root.document,initial=app?.getState?.();
 if(!doc||!app?.commitState||!Array.isArray(initial?.animals))return false;
 const match=initial.animals.filter(a=>clean(a.id)===clean(id));
 if(match.length!==1||!dog(match[0]))return false;
 const target=match[0],session=()=>clean(root.HerdHarborCloud?.getSession?.()?.user?.id),account=session();
 if(owner(target)&&owner(target)!==account)return false;
 if(typeof doc.createElement("dialog").showModal!=="function")return false;
 doc.getElementById("hh-dog-genetics")?.remove();
 const dialog=doc.createElement("dialog");dialog.id="hh-dog-genetics";dialog.setAttribute("aria-label","Dog genetics");
 dialog.style.cssText="width:min(720px,94vw);max-height:90vh;overflow:auto;padding:20px;border-radius:12px;background:var(--card,#fff);color:var(--text,#222)";
 const candidates=initial.animals.filter(a=>compatible(target,a)&&(!owner(a)||owner(a)===account)&&initial.animals.filter(x=>clean(x.id)===clean(a.id)).length===1&&!["sold","archived","deceased","ancestor only"].includes(clean(a.status).toLowerCase()));
 const fields=Object.entries(LOCI).map(([l,def])=>{
  const r=record(target,l),p=pair(l,r?.alleles),v=p?.join("/")||"",lock=locked(r);
  const choices=["",...[[def.alleles[0],def.alleles[0]],def.alleles,[def.alleles[1],def.alleles[1]]].map(x=>x.join("/"))];
  return '<fieldset><legend>'+esc(def.label)+'</legend><p>'+esc(def.variant+" — "+def.note)+'</p><p><a target="_blank" rel="noopener noreferrer" href="'+esc(def.sourceUrl)+'">Scientific reference</a></p>'+
   '<p>Recorded status: '+esc(r?.status||"Unknown")+(r?.source===SOURCE?' · '+esc((r.possibleGenotypes||[]).map(x=>x.alleles.join("/")).join(", ")):"")+'</p>'+
   '<label>Genotype<select data-genotype="'+l+'"'+(lock?' disabled':'')+'>'+choices.map(x=>'<option value="'+esc(x)+'"'+(x===v?' selected':'')+'>'+esc(x||"Unknown / unchanged")+'</option>').join("")+'</select></label>'+
   '<label>Evidence reference<input data-reference="'+l+'" maxlength="250" value="'+esc(r?.evidenceRef)+'"'+(lock?' disabled':'')+'></label>'+
   '<label>Evidence type<select data-source="'+l+'"'+(lock?' disabled':'')+'><option value="breeder-reported">Breeder reported</option><option value="test-reported"'+(r?.source==="test-reported"?' selected':'')+'>Laboratory result reported by breeder</option></select></label>'+
   (lock?'<p>Recorded test evidence is protected from overwrite or clearing in this editor.</p>':'<label><input type="checkbox" data-clear="'+l+'">Clear recorded locus</label>')+'</fieldset>';
 }).join("");
 dialog.innerHTML='<h2>Dog genetics · '+esc(target.name||target.id)+'</h2><p>Variant-level estimates only. N means the named variant is reported absent; it does not establish genetic clearance. Lab results entered here are not independently verified.</p>'+fields+
  '<button type="button" class="button button-primary" data-save>Save genetic evidence</button><h3>Pairing prediction (saved records)</h3><label>Other dog<select data-partner><option value="">Choose a partner</option>'+candidates.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.name||a.id)+'</option>').join("")+'</select></label><div data-result aria-live="polite"></div><p data-error role="alert"></p><button type="button" class="button button-ghost" data-close>Close</button>';
 doc.body.appendChild(dialog);
 const error=dialog.querySelector("[data-error]"),result=dialog.querySelector("[data-result]");
 const current=()=>{const live=app.getState?.();return session()===account&&live===initial&&live.animals.filter(a=>clean(a.id)===clean(id)).length===1&&JSON.stringify(live.animals.find(a=>clean(a.id)===clean(id)))===snapshot?live:null;};
 const snapshot=JSON.stringify(target),candidateSnapshots=new Map(candidates.map(a=>[clean(a.id),JSON.stringify(a)]));
 dialog.querySelector("[data-close]").onclick=()=>dialog.close();
 dialog.addEventListener("close",()=>dialog.remove(),{once:true});
 dialog.querySelector("[data-partner]").onchange=()=>{
  if(!current()){result.textContent="Account or records changed. Reopen genetics.";return;}
  const key=dialog.querySelector("[data-partner]").value,partner=initial.animals.find(a=>clean(a.id)===key);
  if(!partner||candidateSnapshots.get(key)!==JSON.stringify(partner)||initial.animals.filter(a=>clean(a.id)===key).length!==1){result.textContent="Choose a current eligible partner.";return;}
  const analysis=predict(target,partner);
  if(!analysis.valid){result.textContent=analysis.reason;return;}
  const pedigree=root.HerdHarborPedigreeEngine?.pedigreeRelationshipAnalysis?.({animals:initial.animals,animalAId:target.id,animalBId:partner.id,generations:5});
  const coi=pedigree?.projectedOffspringPedigreeCoi;
  const coverage=pedigree?.pedigreeCompleteness;
  const pedigreeText=typeof coi==="number"&&Number.isFinite(coi)?"Projected recorded-pedigree COI: "+(coi*100).toFixed(2)+"%. Coverage: "+(100*coverage.animalA.coverage).toFixed(0)+"% / "+(100*coverage.animalB.coverage).toFixed(0)+"%. Unknown ancestry may underestimate relatedness. Not genomic COI.":"Recorded-pedigree COI unavailable; review ancestry.";
  result.innerHTML='<p>'+esc(pedigreeText)+'</p>'+analysis.loci.map(r=>'<p><strong>'+esc(LOCI[r.id].label)+'</strong>: '+(r.outcomes.length?r.outcomes.map(x=>esc(x.alleles.join("/")+(x.probability==null?" (possible)":" "+(x.probability*100)+"%"))).join(" · "):"Unavailable — record both parental genotypes.")+(r.review?' <strong>Health-risk review required.</strong>':'')+'</p>').join("")+'<p>'+esc(analysis.merleNotice)+'</p>';
 };
 dialog.querySelector("[data-save]").onclick=()=>{
  const live=current();if(!live){error.textContent="Account or record changed; reopen genetics before saving.";return;}
  let next=target;
  for(const l of Object.keys(LOCI)){
   const r=record(target,l);if(locked(r))continue;
   const val=dialog.querySelector('[data-genotype="'+l+'"]').value,reference=clean(dialog.querySelector('[data-reference="'+l+'"]').value),source=dialog.querySelector('[data-source="'+l+'"]').value,clear=dialog.querySelector('[data-clear="'+l+'"]').checked;
   if(!clear&&(!val||(val===pair(l,r?.alleles)?.join("/")&&reference===clean(r?.evidenceRef)&&(r?.source===SOURCE||source===r?.source))))continue;
   const edited=editEvidence(next,l,{clear,alleles:val.split("/"),evidenceRef:reference,source});
   if(!edited.ok){error.textContent=edited.error;return;}next=edited.animal;
  }
  if(next===target){error.textContent="No evidence changes to save.";return;}
  try{if(app.commitState({...live,animals:live.animals.map(a=>a===target?next:a)},"Dog genetic evidence saved.")!==true){error.textContent="Evidence was not saved.";return;}dialog.close();app.refresh?.();}
  catch(_){error.textContent="Evidence was not saved.";}
 };
 try{dialog.showModal();return true;}catch(_){dialog.remove();return false;}
}
return Object.freeze({VERSION,SOURCE,LOCI,isDog:dog,cross,predict,editEvidence,reconcile,openForAnimal});
});
