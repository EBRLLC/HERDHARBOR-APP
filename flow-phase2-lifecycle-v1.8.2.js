(function(root,factory){
  "use strict";
  const api=factory(root);
  if(typeof module==="object"&&module.exports)module.exports=api;
  if(root)root.HerdHarborFlowPhase2Lifecycle=api;
  if(root&&root.document)api.install();
})(typeof globalThis!=="undefined"?globalThis:this,function(root){
  "use strict";

  const VERSION="1.8.2";
  const STAGES=Object.freeze([
    {id:"planned",label:"Pairing"},
    {id:"bred",label:"Bred"},
    {id:"check",label:"Check"},
    {id:"confirmed",label:"Confirmed"},
    {id:"due",label:"Due"},
    {id:"birth",label:"Birth"},
    {id:"weaning",label:"Weaning"}
  ]);
  const TERMINAL_NEGATIVE=new Set(["not pregnant","cancelled","canceled"]);
  let installed=false;
  let observer=null;
  let queued=false;
  let pendingReturn=null;

  const clean=value=>String(value==null?"":value).trim();
  const lower=value=>clean(value).toLowerCase();
  const esc=value=>String(value==null?"":value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[char]));
  const cssEscape=value=>{const text=String(value);try{return root.CSS?.escape?root.CSS.escape(text):text.replace(/["\\]/g,"\\$&");}catch{return text.replace(/["\\]/g,"\\$&");}};
  const array=(value,key)=>Array.isArray(value?.[key])?value[key]:[];
  const stateNow=()=>{try{return root.HerdHarborApp?.getState?.()||{};}catch{return{};}};
  const fmt=value=>{if(!value)return"—";const d=new Date(`${String(value).slice(0,10)}T12:00:00`);return Number.isNaN(d.getTime())?clean(value):d.toLocaleDateString();};
  const animalById=(state,id)=>array(state,"animals").find(row=>String(row.id)===String(id))||null;
  const animalName=(state,id)=>animalById(state,id)?.name||"Unknown animal";

  function offspringForLitter(state,litter){
    const ids=new Set(Array.isArray(litter?.offspringIds)?litter.offspringIds.map(String):[]);
    return array(state,"animals").filter(animal=>ids.has(String(animal.id))||String(animal.sourceBirthId||"")===String(litter?.id||""));
  }

  function linkedLitter(state,breeding){
    return array(state,"litters").find(litter=>String(litter.breedingId||"")===String(breeding?.id||""))||null;
  }

  function liveAvailable(litter={}){
    return Math.max(0,Number(litter.bornAlive||0)+Number(litter.fosteredIn||0)-Number(litter.fosteredOut||0)-Number(litter.lostBeforeWeaning||0));
  }

  function offspringAnimalId(litterId,sequence){
    const safeId=String(litterId||"birth").replace(/[^a-zA-Z0-9_-]/g,"").slice(-72)||"birth";
    return`animal_offspring_${safeId}_${String(sequence).padStart(3,"0")}`;
  }

  function offspringTerm(species){
    const terms={rabbit:"Kit",goat:"Kid",sheep:"Lamb",pig:"Piglet",swine:"Piglet",cattle:"Calf",cow:"Calf",horse:"Foal",equine:"Foal"};
    return terms[lower(species)]||"Offspring";
  }

  function dogParentage(state,litter){
    // Individual attribution belongs to the canine workspace. A selected
    // male in the generic birth form is only a candidate.
    const candidates = [...new Set([...array(litter,"potentialSireIds"),litter.sireId].filter(Boolean))];
    return {sireId:"",potentialSireIds:candidates,
      paternityStatus:candidates.length>1?"unresolved-multiple-sires":candidates.length?"recorded-unverified":"unknown",
      canineParentage:{damId:litter.damId,sireRef:{type:"unknown"},status:"pending_or_multiple_potential_sires",evidenceNote:""}};
  }

  function recordWorkspaceBirth(state,dam,event,entry){
    const bad = message => ({valid:false,issues:[message]});
    const alive = Number(entry.bornAlive), still = Number(entry.stillborn || 0);
    if (!clean(entry.bornAlive) || ![alive,still].every(n => Number.isSafeInteger(n) && n>=0 && n<=200))
      return bad("Enter whole live and stillborn counts from 0 to 200.");
    const planner = root.HerdHarborBreedingSchedule203 ||
      (typeof require === "function" ? require("./breeding-scheduling-v2.0.3.js") : null);
    if (!planner || (entry.expectedWeanDate && (!planner.plusDays(entry.expectedWeanDate,0) || entry.expectedWeanDate<event.date)))
      return bad("Check the weaning review date.");
    if (event.detachedAt) return bad("This historical birth was detached. Review the preserved offspring before linking another litter.");
    const litters = array(state,"litters");
    const matches = litters.filter(l => l.damId===dam.id &&
      (l.birthDate===event.date || l.reproductionEventId===event.id || l.id===event.litterId));
    const prior = matches[0];
    if (matches.length>1 || (prior?.reproductionEventId && prior.reproductionEventId!==event.id) ||
        (prior && !prior.reproductionEventId && (Number(prior.bornAlive)!==alive || Number(prior.stillborn||0)!==still)))
      return bad("Review the existing birth in Litters before linking this event.");
    const id = prior?.id || "birth_"+encodeURIComponent(dam.id)+"_"+event.date;
    if (!prior && litters.some(l => l.id===id)) return bad("Existing birth identifier conflict.");
    if (prior && offspringForLitter(state,prior).length>alive) return bad("Review identified offspring before reducing the live count.");
    if (prior && prior.birthDate!==event.date && offspringForLitter(state,prior).length)
      return bad("Review the birth dates of existing offspring before moving this record.");
    const rule = planner.RULES[planner.canonicalSpecies(dam.species)];
    const history = dam.felineReproduction?.events || dam.cavyReproduction?.records || [];
    const related = history.filter(e=>{
      if (!e.date || e.date>event.date) return false;
      const type=e.kind||e.type;
      if (["pregnancy-assessment","pregnancy-observation"].includes(type))
        return planner.plusDays(e.date,rule.maxDays)>=event.date;
      return ["exposure","mating"].includes(type) && planner.plusDays(e.date,rule.minDays)<=event.date &&
        planner.plusDays(e.endDate||e.date,rule.maxDays)>=event.date;
    });
    const mode = clean(entry.weaningPlan);
    if (mode && !["keep","default","disabled"].includes(mode)) return bad("Choose a valid weaning plan.");
    if (entry.expectedWeanDate && ["default","disabled"].includes(mode)) return bad("Choose a custom date or a weaning plan option, not both.");
    const weaning = mode==="disabled" ? {expectedWeanDate:"",weanDateSource:"disabled"} :
      mode==="default" ? planner.planWeaning(dam.species,event.date) :
      planner.planWeaning(dam.species,event.date,prior,entry.expectedWeanDate || undefined);
    const litter = {weaned:0,offspringIds:[],...prior,id,damId:dam.id,species:dam.species,
      birthDate:event.date, bornAlive:alive, stillborn:still, reproductionEventId:event.id, relatedReproductionEventIds:related.map(e=>e.id).filter(Boolean),
      ...weaning};
    event.litterId = id;
    event.bornAlive = alive; event.stillborn = still;
    const draft = {...state,litters:prior?litters.map(l=>l===prior?litter:l):[...litters,litter]};
    const result = autoCreateBornOffspring(draft,litter);
    if (offspringForLitter(result.state,result.litter).length !== alive) return bad("Review the litter and offspring before saving.");
    const tasks = array(state,"tasks").map(t=>({...t}));
    const taskId = "task_birth_"+id.replace(/[^a-zA-Z0-9_-]/g,"").slice(-72)+"_weaning";
    const task = tasks.find(t=>t.sourceType==="birth" && t.sourceRecordId===id && t.reminderType==="weaning");
    if (!task && tasks.some(t=>t.id===taskId)) return bad("Review conflicting birth reminders.");
    const done = liveAvailable(litter)<=Number(litter.weaned||0) || !litter.expectedWeanDate;
    const now = new Date().toISOString();
    if (task || !done) {
      const values = {id:task?.id||taskId,title:"Review weaning readiness: "+(dam.name||dam.species),
        dueDate:litter.expectedWeanDate || task?.dueDate || "",animalId:dam.id,category:"Weaning",sourceType:"birth",
        sourceRecordId:id,reminderType:"weaning",recurrence:"None",updatedAt:now,
        completed:done || Boolean(task?.completed && !planner.reminderShouldReopen(task,litter.expectedWeanDate))};
      if (task && !values.completed) { task.completedAt=""; delete task.completionReason; }
      if (task && done && !task.completed) {
        task.completedAt=now;
        task.completionReason=litter.expectedWeanDate?"workflow_lifecycle_complete":"workflow_reminder_removed";
      }
      if(task)Object.assign(task,values);else tasks.push({...values,createdAt:now});
    }
    return {valid:true,issues:[],state:{...result.state,tasks},litter:result.litter};
  }

  function installSirePicker(box,animals,eligible,name){
    const search=box.querySelector("[data-sire-search]"),select=box.querySelector('select[name="'+name+'"]');
    if (!search || !select) return;
    const choices=animals.filter(a=>eligible(a) && lower(a.sex)==="male" &&
      (!["sold","deceased","archived","ancestor only"].includes(lower(a.status)) || a.ownershipScope==="external_reference"));
    const populate=()=>{
      const value=select.value;
      select.replaceChildren(new Option("Unknown / external",""));
      for(const a of choices){
        const label=[a.name||"Unnamed",a.tag,a.registrationNumber].filter(Boolean).join(" · ");
        if(lower(label).includes(lower(search.value)))select.add(new Option(label,a.id,false,a.id===value));
      }
    };
    search.addEventListener("input",populate);
    populate();
  }

  function autoCreateBornOffspring(state={},litter={},now=new Date().toISOString()){
    const target=Math.max(0,Math.floor(Number(litter?.bornAlive)||0));
    if(!clean(litter?.id)||target===0)return{state,created:[],litter};
    const animals=array(state,"animals");
    const existing=offspringForLitter(state,litter);
    const needed=Math.max(0,target-existing.length);
    if(!needed)return{state,created:[],litter};
    // Only newly generated anonymous offspring can safely receive aggregate loss
    // outcomes. Never choose an already identified animal to mark deceased.
    // Fostered-in young may account for some losses and must not receive this
    // dam’s biological pedigree. Attribute only the minimum certain number.
    const lossCount=Math.max(0,Math.floor(Number(litter.lostBeforeWeaning)||0));
    const fosteredIn=Math.max(0,Math.floor(Number(litter.fosteredIn)||0));
    const initialLosses=existing.length===0?Math.min(needed,Math.max(0,lossCount-fosteredIn)):0;

    const dam=animalById(state,litter.damId);
    const sire=animalById(state,litter.sireId);
    const species=dam?.species||sire?.species||"Other";
    const breed=dam?.breed||sire?.breed||"";
    const term=offspringTerm(species);
    const baseName=clean(dam?.name)||term;
    const prefix=clean(litter.offspringPrefix);
    const usedIds=new Set(animals.map(animal=>String(animal.id)));
    const created=[];
    let sequence=1;

    while(created.length<needed&&sequence<=999){
      const id=offspringAnimalId(litter.id,sequence);
      if(!usedIds.has(id)){
        const deceased=created.length>=needed-initialLosses;
        const animal={
          id,
          name:`${baseName} ${term} ${sequence}`,
          tag:prefix?`${prefix}-${sequence}`:"",
          tattoo:"",
          registrationNumber:"",
          breeder:state.profile?.operationName||"",
          species,
          breed,
          sex:"Unknown",
          dob:litter.birthDate||"",
          color:"",
          location:dam?.location||"",
          status:deceased?"Deceased":"Active",
          ...(deceased?{deathDate:"",deathReason:"Lost before weaning (recorded with birth; cause not specified)."}:{}),
          sireId:litter.sireId||"",
          damId:litter.damId||"",
          sourceBirthId:litter.id,
          notes:`Automatically created from the ${fmt(litter.birthDate)} birth record.${deceased?" Pre-weaning loss recorded with the birth; exact date and cause not specified.":""}`,
          createdAt:now,
          updatedAt:now
        };
        created.push(animal);
        usedIds.add(id);
      }
      sequence+=1;
    }

    const cat = /^(cats?|feline)$/i.test(species), cavy = /^(cavy|cavies|guinea[ -]pigs?)$/i.test(species);
    if (cat || cavy) {
      const generator = cat ? (root.HerdHarborFelineKittens203 ||
        (typeof require==="function" && require("./feline-kittens-v2.0.3.js")))?.createKittens :
        (root.HerdHarborCavyOffspring203 || (typeof require==="function" && require("./cavy-offspring-v2.0.3.js")))?.generatePups;
      const result = generator?.(state,litter.id,created);
      if (!result?.valid) return {state,created:[],litter,issues:result?.issues};
      const generated = new Map(result.created.map(a=>[a.id,a]));
      for (const animal of created) {
        const {status,createdAt} = animal;
        Object.assign(animal,generated.get(animal.id),{status,createdAt});
      }
    } else if (/^(dogs?|canine)$/i.test(species)) {
      if (litter.canineWhelping) return {state,created:[],litter};
      for (const animal of created) Object.assign(animal,dogParentage(state,litter));
    }
    if(!created.length)return{state,created:[],litter};
    const offspringIds=[...new Set([...existing.map(animal=>String(animal.id)),...created.map(animal=>String(animal.id))])];
    const nextLitter={...litter,offspringIds,updatedAt:now};
    const nextState={
      ...state,
      animals:[...animals,...created],
      litters:array(state,"litters").map(item=>String(item.id)===String(litter.id)?nextLitter:item)
    };
    return{state:nextState,created,litter:nextLitter};
  }

  function breedingStage(record={},litter=null,today=new Date().toISOString().slice(0,10)){
    const status=lower(record.status||"Bred");
    const check=lower(record.pregnancyCheckStatus||"Not checked");
    if(TERMINAL_NEGATIVE.has(status)||check==="negative")return{index:2,id:"check",terminal:true,outcome:status.includes("cancel")?"Cancelled":"Not pregnant"};
    if(litter){
      const available=liveAvailable(litter);
      const weaned=Math.max(0,Number(litter.weaned||0));
      const complete=available===0||weaned>=available;
      return{index:complete?6:5,id:complete?"weaning":"birth",terminal:false,outcome:complete?"Weaning complete":"Birth recorded"};
    }
    if(status==="delivered")return{index:5,id:"birth",terminal:false,outcome:"Birth record needed"};
    if(status==="due soon"||(record.dueDate&&String(record.dueDate).slice(0,10)<=today))return{index:4,id:"due",terminal:false,outcome:"Due / birth next"};
    if(status==="confirmed pregnant"||check==="positive")return{index:3,id:"confirmed",terminal:false,outcome:"Pregnancy confirmed"};
    if(status==="pregnancy check due"||(record.pregnancyCheckDate&&String(record.pregnancyCheckDate).slice(0,10)<=today&&check==="not checked"))return{index:2,id:"check",terminal:false,outcome:"Pregnancy check due"};
    if(status==="planned")return{index:0,id:"planned",terminal:false,outcome:"Pairing planned"};
    return{index:1,id:"bred",terminal:false,outcome:"Bred"};
  }

  function lifecycleAction(record={},litter=null,today=new Date().toISOString().slice(0,10)){
    const stage=breedingStage(record,litter,today);
    if(stage.terminal)return{kind:"edit-breeding",label:"Review breeding"};
    if(!litter&&stage.index>=4)return{kind:"record-birth",label:"Record birth"};
    if(litter){
      const available=liveAvailable(litter),weaned=Math.max(0,Number(litter.weaned||0));
      if(available>0&&weaned<available)return{kind:"edit-litter",label:"Update weaning"};
      return{kind:"edit-litter",label:"View birth"};
    }
    if(stage.index===2)return{kind:"edit-breeding",label:"Record pregnancy check"};
    return{kind:"edit-breeding",label:"Update breeding"};
  }

  function ownershipRows(state,animalId){
    const animal=animalById(state,animalId)||{};
    const rows=[];
    if(animal.breeder)rows.push({date:animal.dob||"",type:"breeder",title:`Bred by ${animal.breeder}`,detail:"Original breeder recorded on the animal."});
    array(animal,"ownershipHistory").forEach(item=>{
      rows.push({
        date:item.date||item.at||"",
        type:item.type||"transfer",
        title:item.from&&item.to?`${item.from} → ${item.to}`:item.to?`Transferred to ${item.to}`:item.from?`Received from ${item.from}`:"Ownership transfer",
        detail:[item.transferId,item.sourceSaleNumber].filter(Boolean).join(" · ")
      });
    });
    array(state,"sales").filter(sale=>array(sale,"items").some(item=>String(item.animalId)===String(animalId))).forEach(sale=>rows.push({date:sale.saleDate||sale.completedAt||"",type:"sale",title:`${sale.status||"Sale"}${sale.customerName?` · ${sale.customerName}`:""}`,detail:sale.transferNumber||sale.saleNumber||sale.invoiceNumber||""}));
    array(state,"transfers").filter(item=>String(item.animalId||"")===String(animalId)||array(item,"animalIds").map(String).includes(String(animalId))).forEach(item=>rows.push({date:item.transferDate||item.createdAt||item.date||"",type:"transfer",title:`${item.direction||"Transfer"} · ${item.senderName||item.recipientName||"HerdHarbor transfer"}`,detail:item.transferNumber||item.transferId||item.sourceTransferId||""}));
    const seen=new Set();
    return rows.filter(row=>{const key=[row.date,row.type,row.title,row.detail].join("|");if(seen.has(key))return false;seen.add(key);return true;}).sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
  }

  function offspringDisposition(state,animal={}){
    const status=clean(animal.status)||"Active";
    const sold=array(state,"sales").some(sale=>lower(sale.status)==="completed"&&array(sale,"items").some(item=>String(item.animalId)===String(animal.id)));
    const transferred=array(animal,"ownershipHistory").length>0||array(state,"transfers").some(item=>String(item.animalId||"")===String(animal.id)||array(item,"animalIds").map(String).includes(String(animal.id)));
    if(transferred)return"Transferred";
    if(sold||lower(status)==="sold")return"Sold";
    if(lower(status)==="for sale")return"For sale";
    if(lower(status)==="reserved")return"Reserved";
    return"Retained";
  }

  function stageStepper(stage){
    return`<ol class="hh-p2-life-steps" aria-label="Breeding lifecycle">${STAGES.map((item,index)=>{
      const cls=stage.terminal?(index<stage.index?"is-complete":index===stage.index?"is-terminal":""):(index<stage.index?"is-complete":index===stage.index?"is-current":"");
      return`<li class="${cls}"><span>${index+1}</span><b>${esc(item.label)}</b></li>`;
    }).join("")}</ol>`;
  }

  function breedingCard(state,record){
    const litter=linkedLitter(state,record);
    const stage=breedingStage(record,litter);
    const action=lifecycleAction(record,litter);
    const offspring=litter?offspringForLitter(state,litter):[];
    const mateId=String(record.femaleId||"")===String(activeAnimalId())?record.maleId:record.femaleId;
    const checkText=record.pregnancyCheckStatus&&record.pregnancyCheckStatus!=="Not checked"?record.pregnancyCheckStatus:(record.pregnancyCheckDate?`Due ${fmt(record.pregnancyCheckDate)}`:"Not scheduled");
    const birthText=litter?`${Number(litter.bornAlive||0)} alive · ${Number(litter.stillborn||0)} stillborn`:record.dueDate?`Expected ${fmt(record.dueDate)}`:"Not recorded";
    const weanText=litter?`${Number(litter.weaned||0)} / ${liveAvailable(litter)} weaned${litter.expectedWeanDate?` · Expected ${fmt(litter.expectedWeanDate)}`:""}`:"After birth";
    return`<article class="hh-p2-life-card" data-hh-p2-breeding-id="${esc(record.id)}">
      <div class="hh-p2-life-head"><div><span class="eyebrow">${esc(stage.outcome)}</span><h4>${esc(animalName(state,record.femaleId))} × ${esc(animalName(state,record.maleId))}</h4><p>${fmt(record.breedingDate)}${mateId?` · Mate: ${esc(animalName(state,mateId))}`:""}</p></div><span class="badge ${stage.terminal?"gray":stage.index>=4?"warning":"green"}">${esc(record.status||stage.outcome)}</span></div>
      ${stageStepper(stage)}
      <div class="hh-p2-life-facts"><div><span>Pregnancy check</span><strong>${esc(checkText)}</strong></div><div><span>Due / birth</span><strong>${esc(birthText)}</strong></div><div><span>Weaning</span><strong>${esc(weanText)}</strong></div><div><span>Offspring records</span><strong>${offspring.length}</strong></div></div>
      ${offspring.length?`<div class="hh-p2-offspring-strip">${offspring.slice(0,12).map(animal=>`<button type="button" data-hh-p2-open-offspring="${esc(animal.id)}"><strong>${esc(animal.name||animal.tag||"Offspring")}</strong><span>${esc([animal.sex,animal.color,offspringDisposition(state,animal)].filter(Boolean).join(" · "))}</span></button>`).join("")}</div>`:""}
      <div class="hh-p2-life-actions"><button type="button" class="button button-primary button-small" data-hh-p2-life-action="${esc(action.kind)}" data-breeding-id="${esc(record.id)}" ${litter?`data-litter-id="${esc(litter.id)}"`:""}>${esc(action.label)}</button><button type="button" class="button button-ghost button-small" data-hh-p2-life-action="edit-breeding" data-breeding-id="${esc(record.id)}">Breeding details</button>${litter?`<button type="button" class="button button-ghost button-small" data-hh-p2-life-action="edit-litter" data-litter-id="${esc(litter.id)}">Birth details</button>`:""}</div>
    </article>`;
  }

  function activeAnimalId(){
    const view=root.document?.querySelector("#view-animal-profile.hh-p2-profile-view.active");
    return clean(view?.querySelector("[data-hh-p2-animal-id]")?.dataset?.hhP2AnimalId||parseAnimalIdFromHash());
  }

  function parseAnimalIdFromHash(){
    try{return root.HerdHarborFlowPhase2?.parseProfileHash?.(root.location?.hash||"")?.animalId||"";}catch{return"";}
  }

  function renderLifecyclePanel(panel,state,animalId){
    const records=array(state,"breedings").filter(record=>String(record.femaleId)===String(animalId)||String(record.maleId)===String(animalId)).sort((a,b)=>String(b.breedingDate||"").localeCompare(String(a.breedingDate||"")));
    const animal=animalById(state,animalId)||{};
    const canBreed=!new Set(["sold","deceased","archived","ancestor only"]).has(lower(animal.status));
    panel.innerHTML=`<div class="hh-p2-panel-head"><div><h3>Breeding lifecycle</h3><p>Pairing, pregnancy checks, birth, weaning, and offspring stay connected to the same canonical records.</p></div>${canBreed?'<button type="button" class="button button-primary button-small" data-hh-p2-action="breeding">Start breeding</button>':""}</div>${records.length?`<div class="hh-p2-life-list">${records.map(record=>breedingCard(state,record)).join("")}</div>`:'<div class="hh-p2-empty"><strong>No breeding history is connected to this animal yet.</strong></div>'}`;
    panel.dataset.hhP2LifecycleEnhanced="1";
  }

  function renderOwnership(panel,state,animalId){
    const rows=ownershipRows(state,animalId);
    const existing=panel.querySelector(".hh-p2-ownership");
    existing?.remove();
    const section=root.document.createElement("section");
    section.className="panel hh-p2-ownership";
    section.innerHTML=`<div class="panel-header"><h3>Ownership & provenance</h3><small>Breeder, sale, and transfer chain</small></div>${rows.length?`<div class="hh-p2-ownership-list">${rows.slice(0,20).map(row=>`<article><span>${esc(fmt(row.date))}</span><div><strong>${esc(row.title)}</strong>${row.detail?`<small>${esc(row.detail)}</small>`:""}</div></article>`).join("")}</div>`:'<p class="muted">No sale or transfer history has been recorded for this animal.</p>'}`;
    panel.appendChild(section);
  }

  function enhanceProfile(){
    const view=root.document?.querySelector("#view-animal-profile.hh-p2-profile-view.active");
    if(!view)return false;
    const parsed=root.HerdHarborFlowPhase2?.parseProfileHash?.(root.location?.hash||"");
    const animalId=clean(parsed?.animalId);if(!animalId)return false;
    let marker=view.querySelector("[data-hh-p2-animal-id]");
    if(!marker){marker=view.querySelector(".hh-p2-profile-shell");if(marker)marker.dataset.hhP2AnimalId=animalId;}
    const panel=view.querySelector("[data-hh-p2-panel]");if(!panel)return false;
    const tab=clean(panel.dataset.hhP2Panel);
    const state=stateNow();
    if(tab==="breeding"&&!panel.dataset.hhP2LifecycleEnhanced)renderLifecyclePanel(panel,state,animalId);
    if((tab==="overview"||tab==="history")&&!panel.querySelector(".hh-p2-ownership"))renderOwnership(panel,state,animalId);
    return true;
  }

  function birthFormSnapshot(form){
    try{
      const data=new root.FormData(form);
      return{
        breedingId:clean(data.get("breedingId")),
        damId:clean(data.get("damId")),
        sireId:clean(data.get("sireId")),
        birthDate:clean(data.get("birthDate")).slice(0,10)
      };
    }catch{return null;}
  }

  function findSubmittedLitter(state,snapshot){
    if(!snapshot)return null;
    const litters=array(state,"litters");
    if(snapshot.breedingId){
      const linked=litters.find(litter=>String(litter.breedingId||"")===String(snapshot.breedingId));
      if(linked)return linked;
    }
    return litters.filter(litter=>
      (!snapshot.damId||String(litter.damId||"")===String(snapshot.damId))&&
      (!snapshot.sireId||String(litter.sireId||"")===String(snapshot.sireId))&&
      (!snapshot.birthDate||String(litter.birthDate||"").slice(0,10)===snapshot.birthDate)
    ).sort((a,b)=>String(b.updatedAt||b.createdAt||b.id||"").localeCompare(String(a.updatedAt||a.createdAt||a.id||"")))[0]||null;
  }

  function reconcileSubmittedBirth(snapshot){
    const state=stateNow();
    const litter=findSubmittedLitter(state,snapshot);
    if(!litter)return false;
    const result=autoCreateBornOffspring(state,litter);
    if(!result.created.length)return false;
    const count=result.created.length;
    if(root.HerdHarborApp?.commitState?.(result.state,`${count} ${count===1?"animal profile":"animal profiles"} created automatically from this birth.`)!==true)return false;
    root.HerdHarborApp?.refresh?.();
    try{root.dispatchEvent?.(new root.CustomEvent("herdharbor:offspring-auto-created",{detail:{litterId:litter.id,animalIds:result.created.map(animal=>animal.id)}}));}catch{}
    root.setTimeout?.(()=>{
      const panel=root.document?.querySelector('#view-animal-profile [data-hh-p2-panel="breeding"]');
      if(panel)delete panel.dataset.hhP2LifecycleEnhanced;
      schedule();
    },0);
    return true;
  }

  function onSubmit(event){
    const form=event.target;
    if(!form?.matches?.("#litter-form"))return;
    // Current initial birth forms commit offspring in the canonical birth save.
    // Never schedule a second write, including after failed validation/storage.
    if(form.dataset?.hhInitialBirth==="1")return;
    const snapshot=birthFormSnapshot(form);
    if(!snapshot)return;
    root.setTimeout?.(()=>reconcileSubmittedBirth(snapshot),0);
  }

  function clickRoute(route){const button=root.document?.querySelector(`.nav-item[data-route="${route}"]`);if(!button)return false;button.click();return true;}
  function waitFor(selector,callback,attempt=0,max=50){const node=root.document?.querySelector(selector);if(node){callback(node);return true;}if(attempt>=max)return false;root.setTimeout?.(()=>waitFor(selector,callback,attempt+1,max),50);return true;}

  function rememberReturn(animalId){pendingReturn={animalId:clean(animalId),tab:"breeding",expiresAt:Date.now()+5*60*1000};}
  function restoreAfterForm(form){
    if(!pendingReturn||!form)return;
    const target={...pendingReturn};
    const watch=(attempt=0)=>{
      if(!form.isConnected){pendingReturn=null;root.setTimeout?.(()=>root.HerdHarborFlowPhase2?.openAnimalProfile?.(target.animalId,"breeding",{history:"replace"}),80);return;}
      if(attempt<180)root.setTimeout?.(()=>watch(attempt+1),75);
    };
    watch();
  }

  function openCoreRecord(kind,id,animalId){
    const route=(kind==="edit-litter"||kind==="create-offspring")?"litters":"breeding";
    if(!clickRoute(route))return false;
    rememberReturn(animalId);
    const selector=kind==="edit-breeding"?`[data-edit-breeding="${cssEscape(id)}"]`:kind==="edit-litter"?`[data-edit-litter="${cssEscape(id)}"]`:`[data-create-offspring="${cssEscape(id)}"]`;
    waitFor(selector,button=>{button.click();const formSelector=kind==="edit-breeding"?"#breeding-form":kind==="edit-litter"?"#litter-form":"#offspring-form";waitFor(formSelector,form=>restoreAfterForm(form));});
    return true;
  }
  function onClick(event){
    const offspring=event.target.closest?.("[data-hh-p2-open-offspring]");
    if(offspring){event.preventDefault();event.stopPropagation();root.HerdHarborFlowPhase2?.openAnimalProfile?.(offspring.dataset.hhP2OpenOffspring,"overview",{history:"push"});return;}
    const action=event.target.closest?.("[data-hh-p2-life-action]");
    if(!action)return;
    event.preventDefault();event.stopPropagation();
    const animalId=activeAnimalId();
    const kind=action.dataset.hhP2LifeAction||"";
    const breedingId=action.dataset.breedingId||"";
    const litterId=action.dataset.litterId||"";
    if(kind==="record-birth"){
      rememberReturn(animalId);
      const command=root.HerdHarborApp?.openRecordBirth;
      if(typeof command!=="function"){pendingReturn=null;return;}
      const opened=command(breedingId);
      if(opened!==true){pendingReturn=null;return;}
      waitFor("#litter-form",form=>restoreAfterForm(form));
      return;
    }
    if(kind==="edit-breeding")openCoreRecord(kind,breedingId,animalId);
    else if(kind==="edit-litter"||kind==="create-offspring")openCoreRecord(kind,litterId,animalId);
  }

  function schedule(){if(queued)return;queued=true;(root.requestAnimationFrame||root.setTimeout)(()=>{queued=false;if(observer&&root.document?.body)observer.disconnect();try{enhanceProfile();}finally{if(observer&&root.document?.body)observer.observe(root.document.body,{childList:true,subtree:true});}},0);}

  function install(){
    if(installed||!root.document)return API;installed=true;
    root.addEventListener?.("click",onClick,true);
    root.addEventListener?.("submit",onSubmit,true);
    root.addEventListener?.("hashchange",schedule);
    root.addEventListener?.("herdharbor:app-ready",schedule);
    root.addEventListener?.("herdharbor:health-intelligence-changed",schedule);
    observer=new root.MutationObserver(schedule);if(root.document.body)observer.observe(root.document.body,{childList:true,subtree:true});schedule();return API;
  }
  function uninstall(){observer?.disconnect?.();observer=null;root.removeEventListener?.("click",onClick,true);root.removeEventListener?.("submit",onSubmit,true);installed=false;queued=false;pendingReturn=null;}

  const API=Object.freeze({VERSION,STAGES,recordWorkspaceBirth,installSirePicker,dogParentage,offspringForLitter,linkedLitter,liveAvailable,offspringAnimalId,offspringTerm,autoCreateBornOffspring,breedingStage,lifecycleAction,ownershipRows,offspringDisposition,install,uninstall});
  return API;
});
