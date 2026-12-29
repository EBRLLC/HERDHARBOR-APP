(function(root,factory){
  "use strict";
  const api=factory(root);
  if(typeof module==="object"&&module.exports)module.exports=api;
  if(root)root.HerdHarborFlowPhase2=api;
  if(root&&root.document)api.install();
})(typeof globalThis!=="undefined"?globalThis:this,function(root){
  "use strict";

  const VERSION="1.8.2";
  const PROFILE_ROUTE="animal";
  const TABS=Object.freeze(["overview","health","breeding","genetics","pedigree","shows","production","history"]);
  const TAB_LABELS=Object.freeze({overview:"Overview",health:"Health",breeding:"Breeding",genetics:"Genetics",pedigree:"Pedigree",shows:"Shows",production:"Production",history:"History"});
  let installed=false;
  let activeProfile=null;
  let syncingLocation=false;

  const clean=value=>String(value==null?"":value).trim();
  const lower=value=>clean(value).toLowerCase();
  const esc=value=>String(value==null?"":value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[char]));
  const cssEscape=value=>{const text=String(value);try{return root.CSS?.escape?root.CSS.escape(text):text.replace(/["\\]/g,"\\$&");}catch{return text.replace(/["\\]/g,"\\$&");}};
  const formatDate=value=>{if(!value)return"—";const date=new Date(`${String(value).slice(0,10)}T12:00:00`);return Number.isNaN(date.getTime())?clean(value):date.toLocaleDateString();};
  const array=(value,key)=>Array.isArray(value?.[key])?value[key]:[];
  const stateNow=()=>{try{return root.HerdHarborApp?.getState?.()||{};}catch{return{};}};
  const workflow=()=>root.HerdHarborPhase1Workflow||null;
  const healthNow=state=>{try{return root.HerdHarborHealthIntelligence?.readHealthState?.()||state?.healthIntelligence||{};}catch{return state?.healthIntelligence||{};}};
  const animalById=(state,id)=>array(state,"animals").find(animal=>String(animal.id)===String(id))||null;
  const animalName=(state,id)=>animalById(state,id)?.name||"Unknown animal";
  const IDENTITY_FIELD_KEYS=Object.freeze(["primaryId","registration","species","breed","sex","born","colorVariety","breeder","status","location","sire","dam","currentWeight"]);
  const DEFAULT_IDENTITY_LAYOUT=Object.freeze(["primaryId","registration","species","breed","sex","born","colorVariety","breeder"]);
  const MAX_IDENTITY_FIELDS=10;
  const IDENTITY_FIELD_LABELS=Object.freeze({
    primaryId:"Primary ID",
    registration:"Registration",
    species:"Species",
    breed:"Breed",
    sex:"Sex",
    born:"Born",
    colorVariety:"Color / variety",
    breeder:"Breeder",
    status:"Status",
    location:"Location",
    sire:"Sire",
    dam:"Dam",
    currentWeight:"Current Weight"
  });

  function identityLayoutMap(state={}){
    const value=state?.settings?.animalIdentityLayouts;
    return value&&typeof value==="object"&&!Array.isArray(value)?value:{};
  }

  function normalizeIdentityLayout(value){
    if(!Array.isArray(value))return[...DEFAULT_IDENTITY_LAYOUT];
    const supported=new Set(IDENTITY_FIELD_KEYS),seen=new Set(),normalized=[];
    value.forEach(key=>{const field=clean(key);if(supported.has(field)&&!seen.has(field)){seen.add(field);normalized.push(field);}});
    if(normalized.length<1||normalized.length>MAX_IDENTITY_FIELDS)return[...DEFAULT_IDENTITY_LAYOUT];
    return normalized;
  }

  function identityLayoutFor(state={},animalId=""){
    const layouts=identityLayoutMap(state);
    if(!Object.prototype.hasOwnProperty.call(layouts,String(animalId)))return[...DEFAULT_IDENTITY_LAYOUT];
    return normalizeIdentityLayout(layouts[String(animalId)]);
  }

  function validateIdentityLayout(value){
    if(!Array.isArray(value))return{ok:false,fields:[],message:"Choose at least one Identity field."};
    const supported=new Set(IDENTITY_FIELD_KEYS),seen=new Set(),fields=[];
    value.forEach(key=>{const field=clean(key);if(supported.has(field)&&!seen.has(field)){seen.add(field);fields.push(field);}});
    if(fields.length<1)return{ok:false,fields,message:"At least one Identity field must remain visible."};
    if(fields.length>MAX_IDENTITY_FIELDS)return{ok:false,fields,message:`Choose no more than ${MAX_IDENTITY_FIELDS} Identity fields.`};
    return{ok:true,fields,message:""};
  }

  function stateWithIdentityLayout(state={},animalId="",value=[]){
    const validation=validateIdentityLayout(value);
    if(!validation.ok)return{ok:false,state,message:validation.message,fields:validation.fields};
    const layouts={...identityLayoutMap(state),[String(animalId)]:[...validation.fields]};
    return{ok:true,state:{...state,settings:{...(state.settings||{}),animalIdentityLayouts:layouts}},message:"",fields:validation.fields};
  }

  function stateWithoutIdentityLayout(state={},animalId=""){
    const layouts={...identityLayoutMap(state)};
    delete layouts[String(animalId)];
    return{...state,settings:{...(state.settings||{}),animalIdentityLayouts:layouts}};
  }

  function normalizedWeightGrams(record={}){
    const analytics=root.HerdHarborAnalytics;
    if(typeof analytics?.normalizeWeight==="function"){
      const grams=analytics.normalizeWeight(record.weight,record.weightUnit||"lb",record.weightOunces);
      return Number.isFinite(Number(grams))?Number(grams):null;
    }
    const amount=Number(record.weight),extra=Number(record.weightOunces||0);
    if(!Number.isFinite(amount))return null;
    const unit=lower(record.weightUnit||"lb").replace(/\s+/g,"");
    if(unit==="lb+oz"||unit==="lboz")return amount*453.59237+(Number.isFinite(extra)?extra:0)*28.349523125;
    const factors={lb:453.59237,lbs:453.59237,oz:28.349523125,kg:1000,g:1};
    return factors[unit]?amount*factors[unit]:null;
  }

  function displayWeightGrams(grams,unit="lb"){
    const analytics=root.HerdHarborAnalytics;
    if(typeof analytics?.displayWeight==="function")return analytics.displayWeight(grams,unit);
    if(!Number.isFinite(Number(grams)))return"—";
    const value=Number(grams),canonical=lower(unit||"lb").replace(/\s+/g,"");
    const decimal=(number,digits=2)=>String(Number(Number(number).toFixed(digits)));
    if(canonical==="lb+oz"||canonical==="lboz"){
      const totalOunces=Math.abs(value)/28.349523125,pounds=Math.floor(totalOunces/16);
      let ounces=Math.round((totalOunces-pounds*16)*10)/10;
      if(ounces>=16)return`${value<0?"−":""}${pounds+1} lb 0 oz`;
      return`${value<0?"−":""}${pounds} lb ${decimal(ounces,1)} oz`;
    }
    const factors={lb:453.59237,oz:28.349523125,kg:1000,g:1},chosen=factors[canonical]?canonical:"lb";
    return`${decimal(value/factors[chosen],2)} ${chosen}`;
  }

  function weightRecordDateKey(record={}){
    const value=clean(record?.date).slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return"";
    const date=new Date(`${value}T12:00:00Z`);
    return!Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value?value:"";
  }

  function latestWeightRecord(state={},animalId=""){
    return array(state,"health")
      .map((record,index)=>({record,index,date:weightRecordDateKey(record)}))
      .filter(({record,date})=>String(record?.animalId||"")===String(animalId)&&clean(record?.weight)!==""&&normalizedWeightGrams(record)!==null&&date)
      .sort((left,right)=>right.date.localeCompare(left.date)||String(right.record.createdAt||"").localeCompare(String(left.record.createdAt||""))||right.index-left.index)[0]?.record||null;
  }

  function formatRecordedDate(value){
    if(!value)return"";
    const date=new Date(`${String(value).slice(0,10)}T12:00:00`);
    return Number.isNaN(date.getTime())?clean(value):date.toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"});
  }

  function identityField(state={},animal={},key=""){
    const empty="—";
    if(key==="primaryId")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.earTagNumber||animal.tag||animal.tattoo||empty};
    if(key==="registration")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.registrationNumber||empty};
    if(key==="species")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.species||empty};
    if(key==="breed")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.breed||empty};
    if(key==="sex")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.sex||empty};
    if(key==="born")return{key,label:IDENTITY_FIELD_LABELS[key],value:formatDate(animal.dob)};
    if(key==="colorVariety")return{key,label:IDENTITY_FIELD_LABELS[key],value:[animal.color,animal.variety].filter(Boolean).join(" · ")||empty};
    if(key==="breeder")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.breeder||empty};
    if(key==="status")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.status||empty};
    if(key==="location")return{key,label:IDENTITY_FIELD_LABELS[key],value:animal.location||empty};
    if(key==="sire"){const parent=animalById(state,animal.sireId);return{key,label:IDENTITY_FIELD_LABELS[key],value:parent?animalName(state,animal.sireId):empty};}
    if(key==="dam"){const parent=animalById(state,animal.damId);return{key,label:IDENTITY_FIELD_LABELS[key],value:parent?animalName(state,animal.damId):empty};}
    if(key==="currentWeight"){
      const record=latestWeightRecord(state,animal.id);
      if(!record)return{key,label:IDENTITY_FIELD_LABELS[key],value:"No weight recorded",detail:""};
      const grams=normalizedWeightGrams(record),unit=state?.settings?.preferredWeightDisplay||"lb";
      return{key,label:IDENTITY_FIELD_LABELS[key],value:displayWeightGrams(grams,unit),detail:record.date?`Recorded ${formatRecordedDate(record.date)}`:""};
    }
    return null;
  }

  function identityRows(state={},animal={}){
    return identityLayoutFor(state,animal.id).map(key=>identityField(state,animal,key)).filter(Boolean);
  }

  function persistIdentityLayout(animalId,value){
    const current=stateNow(),next=stateWithIdentityLayout(current,animalId,value);
    if(!next.ok){root.HerdHarborApp?.toast?.(next.message,"error");return false;}
    const committed=root.HerdHarborApp?.commitState?.(next.state,"Identity layout saved.");
    if(committed===false)return false;
    renderProfile();
    return true;
  }

  function resetIdentityLayout(animalId){
    const next=stateWithoutIdentityLayout(stateNow(),animalId);
    const committed=root.HerdHarborApp?.commitState?.(next,"Identity layout reset to HerdHarbor default.");
    if(committed===false)return false;
    renderProfile();
    return true;
  }

  function identityLayoutDialogBody(draft,error=""){
    const selected=new Set(draft);
    const visible=draft.map((key,index)=>`<div class="hh-p2-identity-layout-row"><label><input type="checkbox" data-hh-p2-identity-toggle="${esc(key)}" checked><span>${esc(IDENTITY_FIELD_LABELS[key]||key)}</span></label><div class="hh-p2-identity-order"><button type="button" class="button button-ghost button-small" data-hh-p2-identity-move="up" data-field="${esc(key)}" ${index===0?"disabled":""} aria-label="Move ${esc(IDENTITY_FIELD_LABELS[key]||key)} up">↑</button><button type="button" class="button button-ghost button-small" data-hh-p2-identity-move="down" data-field="${esc(key)}" ${index===draft.length-1?"disabled":""} aria-label="Move ${esc(IDENTITY_FIELD_LABELS[key]||key)} down">↓</button></div></div>`).join("");
    const available=IDENTITY_FIELD_KEYS.filter(key=>!selected.has(key)).map(key=>`<label class="hh-p2-identity-available"><input type="checkbox" data-hh-p2-identity-toggle="${esc(key)}"><span>${esc(IDENTITY_FIELD_LABELS[key]||key)}</span></label>`).join("");
    return`<p class="muted">Choose up to ${MAX_IDENTITY_FIELDS} fields for this animal. These controls change only the summary display; the animal record itself is not changed.</p>
      <div class="hh-p2-identity-layout-count"><strong>${draft.length} visible</strong><span>Maximum ${MAX_IDENTITY_FIELDS}</span></div>
      ${error?`<p class="hh-p2-identity-layout-error" role="alert">${esc(error)}</p>`:""}
      <h4>Visible fields</h4>
      <div class="hh-p2-identity-layout-list">${visible}</div>
      <h4>Available fields</h4>
      <div class="hh-p2-identity-available-grid">${available||'<span class="muted">All supported fields are already visible.</span>'}</div>
      <div class="modal-actions"><button type="button" class="button button-ghost" data-hh-p2-identity-reset>Reset to HerdHarbor default</button><button type="button" class="button button-ghost" data-hh-p2-identity-close>Cancel</button><button type="button" class="button button-primary" data-hh-p2-identity-save>Save layout</button></div>`;
  }

  function openIdentityLayoutDialog(animalId,trigger=null){
    const animal=animalById(stateNow(),animalId);
    if(!animal||!root.document)return false;
    root.document.querySelector("#hh-p2-identity-layout-modal")?.remove();
    let draft=identityLayoutFor(stateNow(),animalId),error="";
    const overlay=root.document.createElement("div");
    overlay.id="hh-p2-identity-layout-modal";
    overlay.className="modal-backdrop hh-p2-identity-layout-overlay";
    overlay.innerHTML=`<section class="modal hh-p2-identity-layout-modal" role="dialog" aria-modal="true" aria-labelledby="hh-p2-identity-layout-title"><div class="modal-header"><strong id="hh-p2-identity-layout-title">Customize Identity · ${esc(animal.name||"Animal")}</strong><button type="button" class="icon-button" data-hh-p2-identity-close aria-label="Close Identity customization">×</button></div><div class="modal-content" data-hh-p2-identity-dialog-body></div></section>`;
    const body=overlay.querySelector("[data-hh-p2-identity-dialog-body]");
    const rerender=()=>{if(body)body.innerHTML=identityLayoutDialogBody(draft,error);};
    const close=()=>{
      overlay.remove();
      root.document?.body?.classList.remove("modal-open");
      const currentTrigger=root.document?.querySelector(`[data-hh-p2-identity-settings="${cssEscape(animalId)}"]`);
      (currentTrigger||trigger)?.focus?.();
    };
    const onKeydown=event=>{if(event.key==="Escape"){event.preventDefault();close();}};
    overlay.addEventListener("keydown",onKeydown);
    overlay.addEventListener("click",event=>{
      if(event.target===overlay||event.target.closest?.("[data-hh-p2-identity-close]")){event.preventDefault();close();return;}
      const move=event.target.closest?.("[data-hh-p2-identity-move]");
      if(move){
        event.preventDefault();const key=move.dataset.field,index=draft.indexOf(key),offset=move.dataset.hhP2IdentityMove==="up"?-1:1,next=index+offset;
        if(index>=0&&next>=0&&next<draft.length){[draft[index],draft[next]]=[draft[next],draft[index]];error="";rerender();}
        return;
      }
      if(event.target.closest?.("[data-hh-p2-identity-reset]")){event.preventDefault();draft=[...DEFAULT_IDENTITY_LAYOUT];error="";rerender();return;}
      if(event.target.closest?.("[data-hh-p2-identity-save]")){
        event.preventDefault();const validation=validateIdentityLayout(draft);
        if(!validation.ok){error=validation.message;rerender();return;}
        if(persistIdentityLayout(animalId,validation.fields))close();
      }
    });
    overlay.addEventListener("change",event=>{
      const toggle=event.target.closest?.("[data-hh-p2-identity-toggle]");if(!toggle)return;
      const key=toggle.dataset.hhP2IdentityToggle;
      if(toggle.checked){
        if(draft.includes(key))return;
        if(draft.length>=MAX_IDENTITY_FIELDS){error=`Choose no more than ${MAX_IDENTITY_FIELDS} Identity fields.`;rerender();return;}
        draft=[...draft,key];error="";
      }else{
        if(draft.length<=1){error="At least one Identity field must remain visible.";rerender();return;}
        draft=draft.filter(item=>item!==key);error="";
      }
      rerender();
    });
    (root.document.body||root.document.documentElement).appendChild(overlay);
    root.document?.body?.classList.add("modal-open");
    rerender();
    body?.querySelector("input")?.focus?.();
    return true;
  }

  function normalizeTab(tab="overview"){
    const value=lower(tab);
    return TABS.includes(value)?value:"overview";
  }

  function profileHash(animalId,tab="overview"){
    const id=encodeURIComponent(clean(animalId));
    return id?`#${PROFILE_ROUTE}/${id}/${normalizeTab(tab)}`:"#animals";
  }

  function parseProfileHash(value=""){
    const raw=clean(value).replace(/^#/,"");
    const parts=raw.split("/");
    if(parts[0]!==PROFILE_ROUTE||!parts[1])return null;
    let animalId="";
    try{animalId=decodeURIComponent(parts[1]);}catch{animalId=parts[1];}
    if(!clean(animalId))return null;
    return{animalId:clean(animalId),tab:normalizeTab(parts[2]||"overview")};
  }

  function lifecycleSummary(state={},model={}){
    const animal=model.animal||{};
    const animalId=String(animal.id||"");
    const breedings=array(state,"breedings")
      .filter(record=>String(record.femaleId)===animalId||String(record.maleId)===animalId)
      .sort((a,b)=>String(b.breedingDate||"").localeCompare(String(a.breedingDate||"")));
    const sales=array(state,"sales")
      .filter(sale=>array(sale,"items").some(item=>String(item.animalId)===animalId))
      .sort((a,b)=>String(b.saleDate||b.completedAt||"").localeCompare(String(a.saleDate||a.completedAt||"")));
    const transfers=array(state,"transfers")
      .filter(record=>String(record.animalId||"")===animalId||array(record,"animalIds").map(String).includes(animalId))
      .sort((a,b)=>String(b.createdAt||b.transferDate||b.date||"").localeCompare(String(a.createdAt||a.transferDate||a.date||"")));
    const latestBreeding=breedings[0]||null;
    const latestSale=sales[0]||null;
    const latestTransfer=transfers[0]||null;
    return{
      status:clean(animal.status)||"Unknown",
      current:Boolean(model.current),
      quarantined:Boolean(model.quarantined),
      latestBreeding:latestBreeding?{
        status:clean(latestBreeding.status)||"Recorded",
        date:clean(latestBreeding.breedingDate),
        dueDate:clean(latestBreeding.dueDate),
        mateId:String(latestBreeding.femaleId)===animalId?clean(latestBreeding.maleId):clean(latestBreeding.femaleId)
      }:null,
      latestSale:latestSale?{status:clean(latestSale.status)||"Sale",date:clean(latestSale.saleDate||latestSale.completedAt),number:clean(latestSale.saleNumber||latestSale.invoiceNumber)}:null,
      latestTransfer:latestTransfer?{status:clean(latestTransfer.status)||clean(latestTransfer.direction)||"Transfer",date:clean(latestTransfer.createdAt||latestTransfer.transferDate||latestTransfer.date),transferId:clean(latestTransfer.transferId||latestTransfer.transferNumber)}:null
    };
  }

  function profileModel(state,animalId){
    try{return workflow()?.profileModel?.(state,animalId)||null;}catch{return null;}
  }

  function timelineRows(state,animalId){
    try{return workflow()?.timelineRows?.(state,animalId)||[];}catch{return[];}
  }

  function currentTabs(model){
    if(root.HerdHarborCanineIdentity?.isDog(model?.animal))return lower(model.animal.sex)==="female"?["overview","health","breeding","pedigree","history"]:["overview","health","pedigree","history"];
    const tabs=Array.isArray(model?.tabs)?model.tabs.map(normalizeTab):["overview","health","pedigree","history"];
    return[...new Set(tabs.filter(tab=>TABS.includes(tab)))];
  }

  function ensureProfileView(){
    let view=root.document?.querySelector("#view-animal-profile");
    if(view)return view;
    const main=root.document?.querySelector(".main-content");
    if(!main)return null;
    view=root.document.createElement("section");
    view.id="view-animal-profile";
    view.className="view hh-p2-profile-view";
    view.setAttribute("aria-live","polite");
    main.appendChild(view);
    view.addEventListener("click",event=>{
      const back=event.target.closest?.("[data-hh-p2-back]");
      if(back){event.preventDefault();backToAnimals();return;}
      const identitySettings=event.target.closest?.("[data-hh-p2-identity-settings]");
      if(identitySettings){event.preventDefault();openIdentityLayoutDialog(identitySettings.dataset.hhP2IdentitySettings||activeProfile?.animalId||"",identitySettings);return;}
      const tabButton=event.target.closest?.("[data-hh-p2-tab]");
      if(tabButton){event.preventDefault();selectTab(tabButton.dataset.hhP2Tab||"overview");return;}
      const action=event.target.closest?.("[data-hh-p2-action]");
      if(action){event.preventDefault();openProfileAction(action.dataset.hhP2Action||"");}
    });
    return view;
  }

  function clickAnimalsRoute(){
    const button=root.document?.querySelector('.nav-item[data-route="animals"]');
    if(!button)return false;
    button.click();
    return true;
  }

  function activateProfileView(view,animal){
    root.document?.querySelectorAll(".view").forEach(node=>node.classList.remove("active"));
    view.classList.add("active");
    root.document?.querySelectorAll(".nav-item").forEach(item=>item.classList.toggle("active",item.dataset.route==="animals"));
    const subtitle=root.document?.querySelector("#page-subtitle");
    if(subtitle)subtitle.textContent=`${animal.name||"Animal"} · Profile`;
    root.document?.querySelector("#sidebar")?.classList.remove("open");
  }

  function statusTone(status=""){
    const value=lower(status);
    if(["active","breeding","growing"].includes(value))return"green";
    if(["for sale","reserved"].includes(value))return"warning";
    if(["sold","deceased","archived","ancestor only"].includes(value))return"gray";
    return"";
  }

  function animalVisual(animal={}){
    if(animal.photoData)return`<img src="${esc(animal.photoData)}" alt="${esc(animal.name||"Animal")}">`;
    const initials=clean(animal.name).split(/\s+/).slice(0,2).map(part=>part[0]?.toUpperCase()||"").join("")||"HH";
    return`<span>${esc(initials)}</span>`;
  }

  function recordList(rows=[],empty="No records yet."){
    if(!rows.length)return`<div class="hh-p2-empty"><strong>${esc(empty)}</strong></div>`;
    return`<div class="hh-p2-record-list">${rows.map(row=>`<article class="hh-p2-record"><div><strong>${esc(row.title||"Record")}</strong>${row.detail?`<small>${esc(row.detail)}</small>`:""}</div><span>${esc(row.meta||"")}</span></article>`).join("")}</div>`;
  }

  function canineIdentitySummary(animal){
    const canine=root.HerdHarborCanineIdentity;
    if(!canine?.isDog(animal))return "";
    const info=canine.normalize(animal.canine);
    const registrations=info.registrations.map(row=>"<li>"+esc(row.registry)+" · "+esc(row.number)+
      (row.status?" · "+esc(row.status):"")+" · unverified (breeder entered)</li>").join("");
    const titles=info.titles.slice().sort((a,b)=>a.displayOrder-b.displayOrder).map(row=>
      "<li>"+esc(row.abbreviation)+" · "+esc(row.placement)+" · "+esc(row.organization)+
      " · unverified (breeder entered)</li>").join("");
    return '<section class="panel hh-p2-summary-card hh-canine-profile-summary">'+
      '<div class="panel-header"><h3>Dog registration &amp; titles</h3><small>Breeder-maintained, not official registry certification</small></div>'+
      '<div class="hh-p2-detail-grid">'+
      '<div><span>Call name</span><strong>'+esc(info.callName||animal.name||"—")+'</strong></div>'+
      '<div><span>Registered name</span><strong>'+esc(info.registeredName||"Not recorded")+'</strong></div>'+
      '</div><h4>Registration records</h4>'+(registrations?"<ul>"+registrations+"</ul>":"<p>No registrations recorded.</p>")+
      '<h4>Recorded titles</h4>'+(titles?"<ul>"+titles+"</ul>":"<p>No titles recorded.</p>")+
      '</section>';
  }

  function overviewPanel(state,model,lifecycle){
    const animal=model.animal;
    const rows=identityRows(state,animal);
    const recent=timelineRows(state,animal.id).slice(0,8).map(row=>({title:row.title,detail:row.detail,meta:`${formatDate(row.date)} · ${row.type}`}));
    const latestBreeding=lifecycle.latestBreeding;
    const latestSale=lifecycle.latestSale;
    const latestTransfer=lifecycle.latestTransfer;
    const healthCount=(model.health?.legacy?.length||0)+(model.health?.episodes?.length||0)+(model.health?.care?.length||0)+(model.health?.groups?.length||0);
    const isDog=Boolean(root.HerdHarborCanineIdentity?.isDog(animal));
    const isFemaleDog=isDog&&lower(animal.sex)==="female";
    const canineCycles=array(state,"canineReproductiveCycles").filter(row=>String(row.femaleId)===String(animal.id)).length;
    const caninePlans=array(state,"canineBreedingPlans").filter(row=>String(row.damId)===String(animal.id)).length;
    const canineWhelpings=array(state,"canineWhelpings").filter(row=>String(row.damId)===String(animal.id)).length;
    return`<div class="hh-p2-overview-grid">
      <section class="panel hh-p2-summary-card"><div class="panel-header hh-p2-identity-header"><h3>Identity</h3><div class="hh-p2-identity-tools"><small>Canonical animal record</small><button type="button" class="icon-button hh-p2-identity-settings" data-hh-p2-identity-settings="${esc(animal.id)}" aria-label="Customize Identity" title="Customize Identity">⚙</button></div></div><div class="hh-p2-detail-grid">${rows.map(row=>`<div data-hh-p2-identity-field="${esc(row.key)}"><span>${esc(row.label)}</span><strong>${esc(row.value)}</strong>${row.detail?`<small class="hh-p2-identity-detail">${esc(row.detail)}</small>`:""}</div>`).join("")}</div></section>
      ${canineIdentitySummary(animal)}
      <section class="panel hh-p2-summary-card"><div class="panel-header"><h3>Lifecycle</h3><small>Live status across HerdHarbor</small></div><div class="hh-p2-lifecycle-grid">
        <div><span>Status</span><strong>${esc(lifecycle.status)}</strong><small>${lifecycle.current?"Current animal":"Historical record"}</small></div>
        <div><span>Health</span><strong>${lifecycle.quarantined?"Quarantined":`${healthCount} records`}</strong><small>${lifecycle.quarantined?"Breeding actions are blocked":"Connected health history"}</small></div>
        ${isDog ? `<div><span>Canine reproduction</span><strong>${isFemaleDog?"Breeding records available":"Sire records available"}</strong><small>${isFemaleDog?`${canineCycles} heat cycles · ${caninePlans} plans · ${canineWhelpings} whelpings`:"Male dogs can be selected as sires in female breeding plans"}</small></div>` : `<div><span>Breeding</span><strong>${latestBreeding?esc(latestBreeding.status):"No breeding yet"}</strong><small>${latestBreeding?`${formatDate(latestBreeding.date)}${latestBreeding.dueDate?` · Due ${formatDate(latestBreeding.dueDate)}`:""}`:"Start from this profile when ready"}</small></div>`}
        <div><span>Sale / transfer</span><strong>${esc(latestTransfer?.status||latestSale?.status||"No transfer activity")}</strong><small>${esc(latestTransfer?.transferId||latestSale?.number||"Ownership stays with this account")}</small></div>
      </div></section>
    </div>
    <section class="panel hh-p2-recent"><div class="panel-header"><h3>Recent activity</h3><small>One timeline from existing records</small></div>${recordList(recent,"No dated activity is available yet.")}</section>`;
  }

  function healthPanel(model){
    const rows=[
      ...(model.health?.legacy||[]).map(record=>{const isWeight=record.type==="Weight"&&record.weight!=null&&clean(record.weight)!=="";const measurement=isWeight?`${clean(record.weight)} ${clean(record.weightUnit)||"lb"}`:"";return{title:isWeight?`Weight · ${measurement}`:record.type||"Health record",detail:record.details||record.notes||"",meta:formatDate(record.date)};}),
      ...(model.health?.episodes||[]).map(record=>({title:record.concern||"Health episode",detail:record.resolved?"Resolved":record.quarantined?"Quarantined":"Open",meta:`${formatDate(record.startedDate)} · ${record.assessment?.level||record.healthStatus||""}`})),
      ...(model.health?.care||[]).map(record=>({title:record.product||record.type||"Care record",detail:record.reason||record.notes||"",meta:formatDate(record.date)}))
    ].sort((a,b)=>String(b.meta).localeCompare(String(a.meta))).slice(0,30);
    return`<div class="hh-p2-panel-head"><div><h3>Health</h3><p>Health records stay connected directly to this animal.</p></div><div><button class="button button-primary button-small" data-hh-p2-action="weight">Add weight</button><button class="button button-ghost button-small" data-hh-p2-action="episode">Start episode</button><button class="button button-ghost button-small" data-hh-p2-action="care">Add care</button></div></div>${recordList(rows,"No health records are connected to this animal yet.")}`;
  }

  function breedingPanel(state,model){
    if(root.HerdHarborCanineIdentity?.isDog(model.animal)){
      const id=String(model.animal.id);
      const cycles=array(state,"canineReproductiveCycles").filter(row=>String(row.femaleId)===id);
      const plans=array(state,"canineBreedingPlans").filter(row=>String(row.damId)===id);
      const whelpings=array(state,"canineWhelpings").filter(row=>String(row.damId)===id);
      const editable=Boolean(model.current&&!model.quarantined&&lower(model.animal.sex)==="female");
      const actions=editable?'<button type="button" class="button button-primary button-small" data-hh-p2-action="breeding">Heat cycles &amp; breeding</button><button type="button" class="button button-ghost button-small" data-hh-p2-action="canine-whelping">Whelpings &amp; puppies</button>':"";
      const details=[...plans.map(row=>({title:"Breeding plan",detail:row.status||"Recorded",meta:formatDate(row.updatedAt||row.createdAt)})),...whelpings.map(row=>({title:"Whelping",detail:row.litterName||"Puppy records",meta:formatDate(row.birthDate)}))];
      return `<div class="hh-p2-panel-head"><div><h3>Canine breeding</h3><p>Breeder-entered heat cycles, mating plans, whelpings, and puppy records.</p><p>${cycles.length} heat cycles · ${plans.length} breeding plans · ${whelpings.length} whelpings</p></div><div>${actions}</div></div>${recordList(details,"No canine breeding or whelping records yet.")}`;
    }
    const rows=(model.breedings||[]).slice().sort((a,b)=>String(b.breedingDate||"").localeCompare(String(a.breedingDate||""))).map(record=>({title:`${animalName(state,record.femaleId)} × ${animalName(state,record.maleId)}`,detail:record.dueDate?`Due ${formatDate(record.dueDate)}`:"",meta:`${formatDate(record.breedingDate)} · ${record.status||"Recorded"}`}));
    const blocked=model.quarantined?"Breeding is unavailable while this animal is quarantined.":!model.current?"Historical animals cannot start a new breeding.":"Pairings and birth outcomes remain part of one animal lifecycle.";
    return`<div class="hh-p2-panel-head"><div><h3>Breeding lifecycle</h3><p>${esc(blocked)}</p></div>${model.current&&!model.quarantined?'<button class="button button-primary button-small" data-hh-p2-action="breeding">Start breeding</button>':""}</div>${recordList(rows,"No breeding history is connected to this animal yet.")}`;
  }

  function geneticsPanel(model){
    const animal=model.animal;
    const loci=animal.genetics?.loci&&typeof animal.genetics.loci==="object"?Object.keys(animal.genetics.loci).length:0;
    const phenotype=animal.genetics?.phenotype?.recorded||animal.genetics?.phenotype?.canonical||animal.color||"No phenotype recorded";
    return`<div class="hh-p2-panel-head"><div><h3>Genetics</h3><p>Structured genetics remain in the existing species engine.</p></div><button class="button button-primary button-small" data-hh-p2-action="genetics">Open genetics</button></div><div class="hh-p2-lifecycle-grid"><div><span>Recorded phenotype</span><strong>${esc(phenotype)}</strong></div><div><span>Structured loci</span><strong>${loci}</strong><small>${loci?"Transferable genetics profile available":"Add genetics when known"}</small></div></div>`;
  }

  function pedigreePanel(state,model){
    const animal=model.animal;
    if(root.HerdHarborCanineIdentity?.isDog(animal)){
      const meta=root.HerdHarborCanineIdentity.normalize(animal.canine);
      const registryOptions=[...new Set(meta.registrations.map(row=>row.registry))].map(org=>'<option value="'+esc(org)+'">'+esc(org)+'</option>').join("");
      const linked=field=>animalById(state,animal[field]);
      const label=field=>linked(field)?esc(root.HerdHarborCanineIdentity.displayName(linked(field))):"Unknown";
      return '<div class="hh-p2-panel-head"><div><h3>Dog pedigree</h3>'+
        '<p>Breeder-maintained ancestry. Not an AKC-certified or independently verified pedigree.</p>'+
        '<p>Sire: <strong>'+label("sireId")+'</strong> · Dam: <strong>'+label("damId")+'</strong></p></div>'+
        '<button type="button" class="button button-primary button-small" data-hh-p2-action="edit">Edit dog and parent links</button></div>'+
        '<div class="hh-canine-print-controls">'+
        '<label>Generations<select data-hh-canine-generations><option value="3">3 generations</option><option value="4" selected>4 generations</option></select></label>'+
        '<label>Paper<select data-hh-canine-paper><option value="letter">US Letter landscape</option><option value="a4">A4 landscape</option></select></label>'+
        '<label>Registry<select data-hh-canine-registry><option value="">Preferred recorded registry</option>'+registryOptions+'</select></label>'+
        '<button type="button" class="button button-primary" data-hh-p2-action="print-pedigree">Print / Save PDF</button>'+
        '</div><p class="muted">Unknown ancestors remain unknown. Full ancestor details are included without silent text truncation.</p>';
    }
    const pedigrees=array(state,"pedigrees").filter(record=>String(record.subjectAnimalId)===String(animal.id));
    return`<div class="hh-p2-panel-head"><div><h3>Pedigree</h3><p>Sire: <strong>${esc(animalName(state,animal.sireId))}</strong> · Dam: <strong>${esc(animalName(state,animal.damId))}</strong></p></div><div><button class="button button-primary button-small" data-hh-p2-action="pedigree">Build / import</button><button class="button button-ghost button-small" data-hh-p2-action="print-pedigree">Print</button></div></div><div class="hh-p2-lifecycle-grid"><div><span>Completed pedigree records</span><strong>${pedigrees.length}</strong></div><div><span>Transfer-ready ancestry</span><strong>${animal.sireId||animal.damId?"Linked":"Not linked yet"}</strong><small>Pedigree relationships stay attached to the animal.</small></div></div>`;
  }

  function showsPanel(state,model){
    const rows=(model.shows?.entries||[]).slice().sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).map(entry=>{const show=array(state,"shows").find(record=>String(record.id)===String(entry.showId));return{title:show?.name||"Show entry",detail:entry.className||entry.division||"",meta:formatDate(show?.startDate||entry.date)};});
    return`<div class="hh-p2-panel-head"><div><h3>Shows</h3><p>${model.shows?.entries?.length||0} entries · ${model.shows?.results?.length||0} results · ${model.shows?.awards?.length||0} awards</p></div><button class="button button-primary button-small" data-hh-p2-action="show-entry">Add show entry</button></div>${recordList(rows,"No show history is connected to this animal yet.")}`;
  }

  function productionPanel(model){
    const rows=(model.production||[]).slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))).map(record=>({title:record.product||record.type||"Production",detail:[record.amount??record.quantity,record.unit].filter(value=>value!==undefined&&value!==null&&value!=="").join(" "),meta:formatDate(record.date)}));
    return`<div class="hh-p2-panel-head"><div><h3>Production</h3><p>Production records linked directly to this animal.</p></div><button class="button button-primary button-small" data-hh-p2-action="analytics">View analytics</button></div>${recordList(rows,"No production records are connected to this animal yet.")}`;
  }

  function historyPanel(state,model){
    const rows=timelineRows(state,model.animal.id).slice(0,60).map(row=>({title:row.title,detail:row.detail,meta:`${formatDate(row.date)} · ${row.type}`}));
    return`<div class="hh-p2-panel-head"><div><h3>History</h3><p>Chronological activity assembled from canonical HerdHarbor records.</p></div></div>${recordList(rows,"No dated history is available yet.")}`;
  }

  function renderPanel(tab,state,model,lifecycle){
    if(tab==="overview")return overviewPanel(state,model,lifecycle);
    if(tab==="health")return healthPanel(model);
    if(tab==="breeding")return breedingPanel(state,model);
    if(tab==="genetics")return geneticsPanel(model);
    if(tab==="pedigree")return pedigreePanel(state,model);
    if(tab==="shows")return showsPanel(state,model);
    if(tab==="production")return productionPanel(model);
    return historyPanel(state,model);
  }

  function actionButtons(model){
    if(root.HerdHarborCanineIdentity?.isDog(model.animal)){
      const actions=[["weight","Add weight","primary"],["episode","Health episode","ghost"]];
      if(model.current&&!model.quarantined&&lower(model.animal.sex)==="female"){
        actions.push(["breeding","Heat cycles & breeding","ghost"],["canine-whelping","Whelpings & puppies","ghost"]);
      }
      actions.push(["edit","Edit / status","ghost"]);
      return actions.map(([action,label,tone])=>`<button type="button" class="button button-${tone} button-small" data-hh-p2-action="${action}">${esc(label)}</button>`).join("");
    }
    const actions=[["weight","Add weight","primary"],["episode","Health episode","ghost"]];
    if(model.current&&["female","male"].includes(lower(model.animal?.sex))&&!model.quarantined)actions.push(["breeding","Breed","ghost"]);
    if(currentTabs(model).includes("genetics"))actions.push(["genetics","Genetics","ghost"]);
    actions.push(["pedigree","Pedigree","ghost"]);
    actions.push(["birth-certificate","Create Birth Certificate","ghost"]);
    if(currentTabs(model).includes("shows"))actions.push(["show-entry","Show entry","ghost"]);
    actions.push(["edit","Edit / status","ghost"]);
    return actions.map(([action,label,tone])=>`<button type="button" class="button button-${tone} button-small" data-hh-p2-action="${action}">${esc(label)}</button>`).join("");
  }

  function renderProfile(label=""){
    if(!activeProfile?.animalId)return false;
    const state=stateNow();
    const model=profileModel(state,activeProfile.animalId);
    if(!model){backToAnimals(true);return false;}
    const tabs=currentTabs(model);
    const tab=tabs.includes(activeProfile.tab)?activeProfile.tab:tabs[0]||"overview";
    activeProfile.tab=tab;
    const lifecycle=lifecycleSummary(state,model);
    const animal=model.animal;
    const view=ensureProfileView();
    if(!view)return false;
    activateProfileView(view,animal);
    view.innerHTML=`
      <div class="hh-p2-profile-shell">
        <button type="button" class="hh-p2-back" data-hh-p2-back>← Back to Animals</button>
        <header class="hh-p2-profile-hero">
          <div class="hh-p2-profile-photo ${animal.photoData?"has-photo":""}">${animalVisual(animal)}</div>
          <div class="hh-p2-profile-copy">
            <div class="hh-p2-kicker"><span>${esc(animal.species||"Animal")}</span><span class="badge ${statusTone(animal.status)}">${esc(animal.status||"Unknown status")}</span>${model.quarantined?'<span class="badge danger">Quarantined</span>':""}</div>
            <h1>${esc(root.HerdHarborCanineIdentity?.isDog(animal) ? root.HerdHarborCanineIdentity.displayName(animal,{includeTitles:false}) : (animal.name||"Unnamed animal"))}</h1>
            <p>${esc([animal.earTagNumber?`Ear tag ${animal.earTagNumber}`:animal.tag||animal.tattoo,animal.earTagColor,animal.breed,animal.color].filter(Boolean).join(" · ")||"No additional identity details")}</p>
          </div>
        </header>
        <div class="hh-p2-actions" aria-label="${esc(animal.name||"Animal")} actions">${actionButtons(model)}</div>
        <nav class="hh-p2-tabs" role="tablist" aria-label="Animal profile sections">${tabs.map(item=>`<button type="button" role="tab" aria-selected="${item===tab}" data-hh-p2-tab="${item}">${esc(TAB_LABELS[item])}</button>`).join("")}</nav>
        <main class="hh-p2-panel" data-hh-p2-panel="${tab}">${renderPanel(tab,state,model,lifecycle)}</main>
      </div>`;
    if(label){const needle=lower(label);const match=Array.from(view.querySelectorAll(".hh-p2-record")).find(node=>lower(node.textContent).includes(needle));if(match){match.classList.add("hh-p2-target-record");match.scrollIntoView?.({block:"center",behavior:"smooth"});root.setTimeout?.(()=>match.classList.remove("hh-p2-target-record"),3200);}}
    return true;
  }

  function writeHistory(hash,mode="replace"){
    if(!root.history||!root.location)return;
    if(mode==="push")root.history.pushState({herdHarborAnimalProfile:true},"",hash);
    else if(mode==="replace")root.history.replaceState({herdHarborAnimalProfile:true},"",hash);
    root.document?.dispatchEvent?.(new CustomEvent("herdharbor:external-route"));
  }

  function openAnimalProfile(animalId,tab="overview",options={}){
    const state=stateNow();
    const model=profileModel(state,animalId);
    if(!model)return false;
    const requestedTab=currentTabs(model).includes(normalizeTab(tab))?normalizeTab(tab):(currentTabs(model)[0]||"overview");
    const hash=profileHash(animalId,requestedTab);
    if(root.HerdHarborApp?.beforeExternalRoute?.(hash)===false)return false;
    const wasProfile=Boolean(activeProfile?.animalId);
    const animalsActive=root.document?.querySelector("#view-animals")?.classList.contains("active");
    if(!wasProfile&&!animalsActive&&options.history!=="none")clickAnimalsRoute();
    activeProfile={animalId:String(animalId),tab:requestedTab,pushed:options.history==="push",openedAt:Date.now()};
    if(options.history==="push"&&root.location?.hash!==hash)writeHistory(hash,"push");
    else writeHistory(hash,"replace");
    return renderProfile(options.label||"");
  }

  function selectTab(tab){
    if(!activeProfile?.animalId)return false;
    const state=stateNow(),model=profileModel(state,activeProfile.animalId);if(!model)return false;
    const next=currentTabs(model).includes(normalizeTab(tab))?normalizeTab(tab):"overview";
    const hash=profileHash(activeProfile.animalId,next);
    if(root.HerdHarborApp?.beforeExternalRoute?.(hash)===false)return false;
    activeProfile.tab=next;
    writeHistory(hash,"replace");
    return renderProfile();
  }

  function deactivateProfile(){
    const view=root.document?.querySelector("#view-animal-profile");
    view?.classList.remove("active");
    activeProfile=null;
  }

  function backToAnimals(forceReplace=false){
    const pushed=Boolean(activeProfile?.pushed)&&!forceReplace;
    if(pushed&&root.history?.length>1){root.history.back();return true;}
    deactivateProfile();
    clickAnimalsRoute();
    if(root.history)root.history.replaceState(null,"","#animals");
    return true;
  }

  function openProfileAction(action){
    if(!activeProfile?.animalId||!clean(action))return false;
    const handled=root.HerdHarborAnimalActionRouter?.open?.(action,activeProfile.animalId,{returnTab:activeProfile.tab})===true;
    if(!handled)root.HerdHarborApp?.toast?.("That animal action is not available right now.","error");
    return handled;
  }

  function todayTarget(eventNode){
    const key=eventNode?.dataset?.hhP1Event||"";
    if(!key)return null;
    const state=stateNow();
    try{return root.HerdHarborFlowPhase1?.eventTarget?.(key,state,healthNow(state))||null;}catch{return null;}
  }

  function interceptWindowClick(event){
    const today=event.target.closest?.("[data-hh-p1-event]");
    if(today){const target=todayTarget(today);if(target?.kind==="animal"&&target.animalId){event.preventDefault();event.stopImmediatePropagation();openAnimalProfile(target.animalId,target.tab||"overview",{history:"push",label:target.label||""});return;}}
    const viewButton=event.target.closest?.("[data-view-animal]");
    if(!viewButton)return;
    const animalId=viewButton.dataset.viewAnimal||"";
    if(!animalId)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(viewButton.closest?.("#animal-results"))root.HerdHarborApp?.rememberAnimalListScroll?.();
    openAnimalProfile(animalId,"overview",{history:"push"});
  }

  function syncFromLocation(){
    if(syncingLocation||!root.location||root.document?.documentElement?.classList.contains("hh-auth-locked"))return;
    syncingLocation=true;
    try{
      const parsed=parseProfileHash(root.location.hash);
      if(parsed){openAnimalProfile(parsed.animalId,parsed.tab,{history:"none"});return;}
      if(activeProfile){if(root.HerdHarborApp?.beforeHistoryRoute?.()===false)return;deactivateProfile();const route=clean(root.location.hash).replace(/^#/,"");const nav=/^(dashboard|analytics|animals|pedigrees|breeding|litters|health|symptoms|tasks|budget|sales|settings|admin)$/.test(route)?root.document?.querySelector(`.nav-item[data-route="${cssEscape(route)}"]`):null;if(nav&&!nav.classList.contains("active"))nav.click();}
    }finally{syncingLocation=false;}
  }

  function install(){
    if(installed||!root.document)return API;
    installed=true;
    ensureProfileView();
    root.addEventListener?.("click",interceptWindowClick,true);
    root.addEventListener?.("hashchange",syncFromLocation);
    root.addEventListener?.("popstate",syncFromLocation);
    root.addEventListener?.("herdharbor:app-ready",()=>root.setTimeout?.(syncFromLocation,50));
    root.addEventListener?.("herdharbor:health-intelligence-changed",()=>{if(activeProfile)renderProfile();});
    root.setTimeout?.(syncFromLocation,100);
    return API;
  }

  function uninstall(){
    if(!installed)return;
    root.removeEventListener?.("click",interceptWindowClick,true);
    root.removeEventListener?.("hashchange",syncFromLocation);
    root.removeEventListener?.("popstate",syncFromLocation);
    installed=false;
    activeProfile=null;
  }

  const API=Object.freeze({VERSION,TABS,IDENTITY_FIELD_KEYS,DEFAULT_IDENTITY_LAYOUT,MAX_IDENTITY_FIELDS,normalizeIdentityLayout,identityLayoutFor,validateIdentityLayout,stateWithIdentityLayout,stateWithoutIdentityLayout,weightRecordDateKey,latestWeightRecord,displayWeightGrams,identityField,identityRows,openIdentityLayoutDialog,resetIdentityLayout,normalizeTab,profileHash,parseProfileHash,lifecycleSummary,openAnimalProfile,selectTab,backToAnimals,renderProfile,install,uninstall});
  return API;
});