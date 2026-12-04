(function(root,factory){"use strict";const api=factory(root);if(typeof module==="object"&&module.exports)module.exports=api;if(root)root.HerdHarborVariantInheritance=api;})(typeof globalThis!=="undefined"?globalThis:this,function(root){"use strict";
function create(config){
const clean=v=>String(v==null?"":v).trim();
const dog=config.isSpecies, SOURCE=config.source, VERSION="2.0.4";
const title=config.title, lowerTitle=title.toLowerCase();
const owner=a=>clean(a?.ownerId||a?.userId||a?.accountId);
const sex=a=>clean(a?.sex).toLowerCase();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const definitions=config.definitions;
const LOCI=Object.freeze(Object.fromEntries(definitions.map(([id,label,gene,variant,alt,sourceUrl,kind,note,inheritance="autosomal-recessive",riskCopies=2])=>[id,Object.freeze({label,gene,variant,alleles:Object.freeze(["N",...(Array.isArray(alt)?alt:[alt])]),sourceUrl,kind,note,inheritance,riskCopies})])));
const record=(a,l)=>a?.genetics?.loci?.[l];
const locked=r=>["dna-confirmed","test-reported","confirmed"].includes(r?.source)||["dna-confirmed","test-reported","confirmed"].includes(r?.status);
const pair=(l,p)=>Object.hasOwn(LOCI,l)&&Array.isArray(p)&&p.length===2&&LOCI[l].alleles.includes(p[0])&&LOCI[l].alleles.includes(p[1])?p.slice().sort((a,b)=>LOCI[l].alleles.indexOf(a)-LOCI[l].alleles.indexOf(b)):null;
const direct=(a,l)=>{const r=record(a,l);return dog(a)&&r&&["breeder-reported","test-reported","dna-confirmed"].includes(r.source)&&clean(r.evidenceRef)?pair(l,r.alleles):null;};
const options=(a,l)=>{const r=record(a,l),p=direct(a,l);if(p)return [p];if(!dog(a)||r?.source!==SOURCE)return [];
 return [...new Map((Array.isArray(r.possibleGenotypes)?r.possibleGenotypes:[]).map(row=>pair(l,row?.alleles)).filter(Boolean).map(p=>[p.join("/"),p])).values()];};
function cross(l,a,b){
 const p=pair(l,a),q=pair(l,b);if(!p||!q)return [];
 const map=new Map();for(const x of p)for(const y of q){const k=pair(l,[x,y]).join("/");map.set(k,(map.get(k)||0)+.25);}
 return [...map].sort(([a],[b])=>a.localeCompare(b)).map(([k,probability])=>({alleles:k.split("/"),probability}));
}
function compatible(a,b){return dog(a)&&dog(b)&&clean(a.id)&&clean(b.id)&&clean(a.id)!==clean(b.id)&&owner(a)===owner(b)&&["male","female"].includes(sex(a))&&["male","female"].includes(sex(b))&&sex(a)!==sex(b);}
function predict(a,b){
 if(!compatible(a,b))return {valid:false,reason:"Select two distinct, same-account "+lowerTitle+" records with opposite recorded sex.",loci:[]};
 return {valid:true,loci:Object.entries(LOCI).map(([id,def])=>{
  const p=options(a,id),q=options(b,id),exact=!!(direct(a,id)&&direct(b,id)),map=new Map();
  for(const x of p)for(const y of q)for(const row of cross(id,x,y))map.set(row.alleles.join("/"),{...row,probability:exact?row.probability:null});
  const outcomes=[...map.values()].sort((a,b)=>a.alleles.join("/").localeCompare(b.alleles.join("/")));
  const copies=r=>r.alleles.filter(v=>v!=="N").length;
  const atRisk=outcomes.filter(r=>copies(r)>=def.riskCopies);
  const total=rows=>rows.reduce((sum,r)=>sum+r.probability,0);
  return {id,exact,outcomes,review:def.kind==="health"&&(!outcomes.length||atRisk.length>0),
    twoCopyProbability:exact?total(outcomes.filter(r=>copies(r)===2)):null,
    riskGenotypeProbability:exact&&def.kind==="health"?total(atRisk):null,
    traitGenotypeProbability:exact&&def.kind==="coat"?total(atRisk):null};
 }),merleNotice:config.notice?.(a,b)||"",screening:[...new Set([...(config.screening?.(a)||[]),...(config.screening?.(b)||[])])]};

}
function editEvidence(animal,l,input){
 if(!dog(animal)||!Object.hasOwn(LOCI,l))return {ok:false,error:"Unsupported "+lowerTitle+" variant."};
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
 return config.parentageAllowed(child,sire,dam);
}
function reconcile(state){
 if(!Array.isArray(state?.animals))return {state,changed:0,skipped:true};
 const counts=new Map(),byId=new Map();
 for(const a of state.animals){const id=clean(a?.id);if(id){counts.set(id,(counts.get(id)||0)+1);byId.set(id,a);}}
 for(const [id,n] of counts)if(n!==1)byId.delete(id);
 // A single topological traversal of the entire identity graph identifies
 // every acyclic ancestor chain. Cycles and their descendants remain
 // unresolved, including cycles passing through noneligible parent links.
 // Work is O(V + E), rather than walking ancestors again for each animal.
 const dependencies=new Map(),children=new Map();
 for(const [id,a] of byId){
  const parents=[...new Set([clean(a.sireId),clean(a.damId)].filter(p=>byId.has(p)))];
  dependencies.set(id,parents.length);
  for(const p of parents){if(!children.has(p))children.set(p,[]);children.get(p).push(id);}
 }
 const resolved=new Map(),queue=[...dependencies].filter(([,n])=>n===0).map(([id])=>id);
 // Finite genotype combinations are reused only within this reconciliation.
 // Persisted rows always get their own allele arrays.
 const crosses=new Map();
 const cachedCross=(l,a,b)=>{
  const key=JSON.stringify([l,a,b]);
  if(!crosses.has(key))crosses.set(key,cross(l,a,b));
  return crosses.get(key);
 };
 let changed=0;
 function process(id,allow){
  const a=byId.get(id),old=a.genetics?.loci||{},loci={...old};
  const sire=resolved.get(clean(a.sireId)),dam=resolved.get(clean(a.damId));
  for(const l of Object.keys(LOCI)){
   const previous=old[l];if(previous&&previous.source!==SOURCE)continue;
   if(!allow||!sire||!dam){if(previous)delete loci[l];continue;}
   const p=options(sire,l),q=options(dam,l),map=new Map(),exact=!!(direct(sire,l)&&direct(dam,l));
   for(const x of p)for(const y of q)for(const r of cachedCross(l,x,y))map.set(r.alleles.join("/"),{alleles:r.alleles.slice(),probability:exact?r.probability:null});
   const possibleGenotypes=[...map.values()].sort((a,b)=>a.alleles.join("/").localeCompare(b.alleles.join("/")));
   if(!possibleGenotypes.length){if(previous)delete loci[l];continue;}
   loci[l]={source:SOURCE,status:possibleGenotypes.length===1?"model-inferred":"possible",alleles:possibleGenotypes.length===1?possibleGenotypes[0].alleles:[],possibleGenotypes,relatedAnimalIds:[clean(sire.id),clean(dam.id)]};
  }
  const next=same(loci,old)?a:{...a,genetics:{...a.genetics,loci}};if(next!==a)changed++;
  resolved.set(id,next);
 }
 for(let i=0;i<queue.length;i++){
  const id=queue[i],a=byId.get(id);
  if(dog(a))process(id,eligible(a,byId.get(clean(a.sireId)),byId.get(clean(a.damId))));
  for(const child of children.get(id)||[]){const left=dependencies.get(child)-1;dependencies.set(child,left);if(left===0)queue.push(child);}
 }
 for(const [id,a] of byId)if(dog(a)&&!resolved.has(id))process(id,false);
 // A duplicated or missing identity can never justify automatic evidence.
 // Retract only this adapter's generated loci; keep each original record
 // and every manually entered or foreign-species locus intact.
 const animals=state.animals.map(a=>{
  const id=clean(a?.id);
  if(byId.has(id))return resolved.get(id)||a;
  if(!dog(a))return a;
  const old=a.genetics?.loci||{},loci={...old};
  for(const l of Object.keys(LOCI))if(loci[l]?.source===SOURCE)delete loci[l];
  if(same(old,loci))return a;
  changed++;return {...a,genetics:{...a.genetics,loci}};
 });
 return {state:changed?{...state,animals}:state,changed,skipped:false};
}
const esc=v=>clean(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function openForAnimal(id){
 const app=root.HerdHarborApp,doc=root.document,initial=app?.getState?.();
 if(!doc||!app?.commitState||!Array.isArray(initial?.animals))return false;
 const match=initial.animals.filter(a=>clean(a?.id)===clean(id));
 if(match.length!==1||!dog(match[0]))return false;
 const target=match[0],session=()=>clean(root.HerdHarborCloud?.getSession?.()?.user?.id),account=session();
 if(owner(target)&&owner(target)!==account)return false;
 if(typeof doc.createElement("dialog").showModal!=="function")return false;
 // Closing an existing editor also releases its account-boundary listeners.
 const previous=doc.getElementById("hh-"+lowerTitle+"-genetics");
 if(previous?.open)previous.close();else previous?.remove();
 const dialog=doc.createElement("dialog");dialog.id="hh-"+lowerTitle+"-genetics";dialog.setAttribute("aria-label",title+" genetics");
 dialog.style.cssText="width:min(720px,94vw);max-height:90vh;overflow:auto;padding:20px;border-radius:12px;background:var(--card,#fff);color:var(--text,#222)";
 const idCounts=new Map();
 for(const a of initial.animals){const key=clean(a?.id);idCounts.set(key,(idCounts.get(key)||0)+1);}
 const candidates=initial.animals.filter(a=>compatible(target,a)&&(!owner(a)||owner(a)===account)&&idCounts.get(clean(a.id))===1&&!["sold","archived","deceased","ancestor only"].includes(clean(a.status).toLowerCase()));
 const fields=Object.entries(LOCI).map(([l,def])=>{
  const r=record(target,l),p=pair(l,r?.alleles),v=p?.join("/")||"",lock=locked(r);
  const choices=["",...def.alleles.flatMap((x,i)=>def.alleles.slice(i).map(y=>x+"/"+y))];
  return '<fieldset><legend>'+esc(def.label)+'</legend><p>'+esc(def.variant+" — "+def.note)+'</p><p><a target="_blank" rel="noopener noreferrer" href="'+esc(def.sourceUrl)+'">Scientific reference</a></p>'+
   '<p>Recorded status: '+esc(r?.status||"Unknown")+(r?.source===SOURCE?' · '+esc((Array.isArray(r.possibleGenotypes)?r.possibleGenotypes:[]).map(x=>pair(l,x?.alleles)).filter(Boolean).map(x=>x.join("/")).join(", ")):"")+'</p>'+
   '<label>Genotype<select data-genotype="'+l+'"'+(lock?' disabled':'')+'>'+choices.map(x=>'<option value="'+esc(x)+'"'+(x===v?' selected':'')+'>'+esc(x||"Unknown / unchanged")+'</option>').join("")+'</select></label>'+
   '<label>Evidence reference<input data-reference="'+l+'" maxlength="250" value="'+esc(r?.evidenceRef)+'"'+(lock?' disabled':'')+'></label>'+
   '<label>Evidence type<select data-source="'+l+'"'+(lock?' disabled':'')+'><option value="breeder-reported">Breeder reported</option><option value="test-reported"'+(r?.source==="test-reported"?' selected':'')+'>Laboratory result reported by breeder</option></select></label>'+
   (lock?'<p>Recorded test evidence is protected from overwrite or clearing in this editor.</p>':'<label><input type="checkbox" data-clear="'+l+'">Clear recorded locus</label>')+'</fieldset>';
 }).join("");
 dialog.innerHTML='<h2>'+esc(title)+' genetics · '+esc(target.name||target.id)+'</h2><p>Variant-level estimates only. N means the named variant is reported absent; it does not establish genetic clearance. Lab results entered here are not independently verified.</p>'+fields+
  '<button type="button" class="button button-primary" data-save>Save genetic evidence</button><h3>Pairing prediction (saved records)</h3><label>Other '+esc(lowerTitle)+'<select data-partner><option value="">Choose a partner</option>'+candidates.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.name||a.id)+'</option>').join("")+'</select></label><div data-result aria-live="polite"></div><p data-error role="alert"></p><button type="button" class="button button-ghost" data-close>Close</button>';
 doc.body.appendChild(dialog);
 const error=dialog.querySelector("[data-error]"),result=dialog.querySelector("[data-result]");
 let invalidated=false;
 const invalidate=()=>{invalidated=true;error.textContent="Account changed. Close and reopen genetics.";dialog.querySelector("[data-save]").disabled=true;dialog.querySelector("[data-partner]").disabled=true;};
 doc.addEventListener("herdharbor:auth-boundary",invalidate);
 doc.addEventListener("herdharbor:auth-session",invalidate);
 const dispose=()=>{doc.removeEventListener("herdharbor:auth-boundary",invalidate);doc.removeEventListener("herdharbor:auth-session",invalidate);dialog.remove();};
 const current=()=>{const live=app.getState?.();return !invalidated&&session()===account&&live===initial&&live.animals.filter(a=>clean(a?.id)===clean(id)).length===1&&JSON.stringify(live.animals.find(a=>clean(a?.id)===clean(id)))===snapshot?live:null;};
 const snapshot=JSON.stringify(target),candidateSnapshots=new Map(candidates.map(a=>[clean(a.id),JSON.stringify(a)]));
 dialog.querySelector("[data-close]").onclick=()=>dialog.close();
 dialog.addEventListener("close",dispose,{once:true});
 dialog.querySelector("[data-partner]").onchange=()=>{
  if(!current()){result.textContent="Account or records changed. Reopen genetics.";return;}
  const key=dialog.querySelector("[data-partner]").value,partner=initial.animals.find(a=>clean(a.id)===key);
  if(!partner||candidateSnapshots.get(key)!==JSON.stringify(partner)||initial.animals.filter(a=>clean(a.id)===key).length!==1){result.textContent="Choose a current eligible partner.";return;}
  const analysis=predict(target,partner);
  if(!analysis.valid){result.textContent=analysis.reason;return;}
  const pedigree=root.HerdHarborPedigreeEngine?.pedigreeRelationshipAnalysis?.({animals:initial.animals,animalAId:target.id,animalBId:partner.id,generations:5});
  const coi=pedigree?.projectedOffspringPedigreeCoi;
  const coverage=pedigree?.pedigreeCompleteness;
  const pedigreeText=typeof coi==="number"&&Number.isFinite(coi)&&coverage?.animalA&&coverage?.animalB?"Projected recorded-pedigree COI: "+(coi*100).toFixed(2)+"%. Coverage: "+(100*coverage.animalA.coverage).toFixed(0)+"% / "+(100*coverage.animalB.coverage).toFixed(0)+"%. Unknown ancestry may underestimate relatedness. Not genomic COI.":"Recorded-pedigree COI unavailable; review ancestry.";
  result.innerHTML='<p>'+esc(pedigreeText)+'</p>'+analysis.loci.map(r=>'<p><strong>'+esc(LOCI[r.id].label)+'</strong>: '+(r.outcomes.length?r.outcomes.map(x=>esc(x.alleles.join("/")+(x.probability==null?" (possible)":" "+(x.probability*100)+"%"))).join(" · "):"Unavailable — record both parental genotypes.")+(r.riskGenotypeProbability==null?'': ' <span>Risk-associated conception genotypes: '+(r.riskGenotypeProbability*100)+'% (not clinical disease probability).</span>')+(r.traitGenotypeProbability==null?'':' <span>Tracked trait genotype: '+(r.traitGenotypeProbability*100)+'%.</span>')+(r.review?' <strong>Health-risk review required.</strong>':'')+'</p>').join("")+'<p>'+esc(analysis.merleNotice)+'</p>'+analysis.screening.map(x=>'<p>'+esc(x)+'</p>').join("")+'<p>Screening guidance is not a complete health clearance. Confirm current breed requirements with the breed club and veterinarian.</p>';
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
  try{if(app.commitState({...live,animals:live.animals.map(a=>a===target?next:a)},title+" genetic evidence saved.")!==true){error.textContent="Evidence was not saved.";return;}dialog.close();app.refresh?.();}
  catch(_){error.textContent="Evidence was not saved.";}
 };
 try{dialog.showModal();return true;}catch(_){dispose();return false;}
}
return Object.freeze({VERSION,SOURCE,LOCI,isSpecies:dog,cross,predict,editEvidence,reconcile,openForAnimal});
}
return Object.freeze({create});
});
