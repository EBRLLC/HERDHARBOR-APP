(function(root,factory){
  "use strict";
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  if(root)root.HerdHarborBreedingNextActionCore=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){
  "use strict";

  const VERSION="1.8.2";
  const TERMINAL_BREEDING=new Set(["not pregnant","cancelled","canceled"]);
  const TERMINAL_ANIMAL=new Set(["sold","deceased","archived","ancestor only"]);
  const ACTIVE_SALE_STATUSES=new Set(["Draft","Reserved","Pending","Completed"]);
  const RABBIT_DEFAULTS=Object.freeze({pregnancyCheckDay:12,gestationDay:31,weaningDay:42});

  const clean=value=>String(value==null?"":value).trim();
  const lower=value=>clean(value).toLowerCase();
  const array=(value,key)=>Array.isArray(value?.[key])?value[key]:[];
  const unique=values=>[...new Set((Array.isArray(values)?values:[]).map(String).filter(Boolean))];
  const dateOnly=value=>clean(value).slice(0,10);

  function parseDate(value){
    const raw=dateOnly(value);if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return null;
    const date=new Date(`${raw}T12:00:00Z`);return Number.isNaN(date.getTime())?null:date;
  }
  function addDays(value,days){const date=parseDate(value);if(!date)return"";date.setUTCDate(date.getUTCDate()+Number(days||0));return date.toISOString().slice(0,10);}
  function dayDelta(from,to){const a=parseDate(from),b=parseDate(to);if(!a||!b)return null;return Math.round((b-a)/86400000);}
  function todayValue(value){return dateOnly(value)||new Date().toISOString().slice(0,10);}

  function animalById(state,id){return array(state,"animals").find(row=>String(row.id)===String(id))||null;}
  function animalName(state,id){return animalById(state,id)?.name||"Animal";}
  function breedingById(state,id){return array(state,"breedings").find(row=>String(row.id)===String(id))||null;}
  function linkedLitter(state,breeding){
    const breedingId=clean(breeding?.id);if(!breedingId)return null;
    const litters=array(state,"litters");
    const direct=litters.find(row=>clean(row.breedingId)===breedingId);if(direct)return direct;
    const explicitLitterId=clean(breeding?.litterId);
    if(explicitLitterId){
      const explicit=litters.find(row=>clean(row.id)===explicitLitterId);if(explicit)return explicit;
    }
    const due=dateOnly(breeding?.dueDate)||derivedDueDate(state,breeding);if(!due)return null;
    const orphanMatches=litters.filter(row=>
      !clean(row.breedingId)&&
      clean(row.damId)===clean(breeding?.femaleId)&&
      clean(row.sireId)===clean(breeding?.maleId)&&
      dateOnly(row.birthDate)===due
    );
    return orphanMatches.length===1?orphanMatches[0]:null;
  }
  function offspringForLitter(state,litterOrId){
    const litter=typeof litterOrId==="object"?litterOrId:array(state,"litters").find(row=>String(row.id)===String(litterOrId));
    if(!litter)return[];const ids=new Set(array(litter,"offspringIds").map(String));
    return array(state,"animals").filter(animal=>ids.has(String(animal.id))||String(animal.sourceBirthId||"")===String(litter.id));
  }
  function liveAvailable(litter={}){return Math.max(0,Number(litter.bornAlive||0)+Number(litter.fosteredIn||0)-Number(litter.fosteredOut||0)-Number(litter.lostBeforeWeaning||0));}
  function speciesForBreeding(state,breeding){return lower(animalById(state,breeding?.femaleId)?.species||animalById(state,breeding?.maleId)?.species);}
  function speciesForLitter(state,litter){
    return lower(animalById(state,litter?.damId)?.species||animalById(state,litter?.sireId)?.species||offspringForLitter(state,litter)[0]?.species);
  }
  function speciesDefaults(species){return lower(species)==="rabbit"?RABBIT_DEFAULTS:null;}

  function derivedPregnancyCheckDate(state,breeding){
    const explicit=dateOnly(breeding?.pregnancyCheckDate);if(explicit)return explicit;
    const defaults=speciesDefaults(speciesForBreeding(state,breeding));
    return defaults&&breeding?.breedingDate?addDays(breeding.breedingDate,defaults.pregnancyCheckDay):"";
  }
  function derivedDueDate(state,breeding){
    const explicit=dateOnly(breeding?.dueDate);if(explicit)return explicit;
    const defaults=speciesDefaults(speciesForBreeding(state,breeding));
    return defaults&&breeding?.breedingDate?addDays(breeding.breedingDate,defaults.gestationDay):"";
  }
  function derivedWeanDate(state,litter){
    const explicit=dateOnly(litter?.expectedWeanDate);if(explicit)return explicit;
    if (litter?.weanDateSource === "disabled") return "";
    const species = speciesForLitter(state,litter);
    const planner = globalThis.HerdHarborBreedingSchedule203 ||
      (typeof require === "function" ? require("./breeding-scheduling-v2.0.3.js") : null);
    if (planner?.planWeaning) return planner.planWeaning(species,litter.birthDate,litter).expectedWeanDate;
    const defaults=speciesDefaults(species);
    return defaults&&litter?.birthDate?addDays(litter.birthDate,defaults.weaningDay):"";
  }
  // Sales are linked by immutable animal IDs, never by a name or tag.
  // A completed sale remains authoritative for this workflow even if an older
  // animal snapshot still has an Active or For Sale status.
  function offspringStatus(state,animal={}){
    const status=lower(animal.status);
    if(TERMINAL_ANIMAL.has(status))return clean(animal.status);
    if(clean(animal.id)&&array(state,"sales").some(sale=>lower(sale.status)==="completed"&&saleContainsAnimal(sale,animal.id)))return "Sold";
    return clean(animal.status)||"Active";
  }
  function isManagedOffspring(state,animal){return !TERMINAL_ANIMAL.has(lower(offspringStatus(state,animal)));}
  function explicitWeanedCount(state,litter){
    return offspringForLitter(state,litter).filter(animal=>lower(animal.status)!=="deceased"&&Boolean(dateOnly(animal.weanedDate))).length;
  }
  function effectiveWeanedCount(state,litter,today=todayValue()){
    const offspring=offspringForLitter(state,litter),explicit=explicitWeanedCount(state,litter);
    if(explicit>0)return explicit;
    const legacy=Math.max(0,Number(litter?.weaned||0));
    if(!offspring.length)return legacy;
    const expected=derivedWeanDate(state,litter);
    if(expected&&dayDelta(today,expected)>0)return 0;
    return legacy;
  }
  function weaningComplete(state,litter,today=todayValue()){
    const offspring=offspringForLitter(state,litter);
    const living=offspring.filter(animal=>isManagedOffspring(state,animal));
    if(offspring.length&&!living.length)return true;
    if(living.length){
      const explicit=living.filter(animal=>Boolean(dateOnly(animal.weanedDate))).length;if(explicit>0)return explicit>=living.length;
      const available=liveAvailable(litter),legacy=Math.max(0,Number(litter?.weaned||0));if(legacy<available)return false;
      const expected=derivedWeanDate(state,litter);return !expected||dayDelta(today,expected)<=0;
    }
    const available=liveAvailable(litter);if(available<=0)return true;
    if(Math.max(0,Number(litter?.weaned||0))<available)return false;
    const expected=derivedWeanDate(state,litter);return !expected||dayDelta(today,expected)<=0;
  }

  function saleContainsAnimal(sale,animalId){return array(sale,"items").some(item=>String(item.animalId)===String(animalId));}
  function activeSaleForAnimal(state,animalId){return array(state,"sales").find(sale=>["draft","reserved","pending","completed"].includes(lower(sale.status))&&saleContainsAnimal(sale,animalId))||null;}
  function transferForSale(state,sale){
    const saleNumber=clean(sale?.saleNumber),ids=new Set(array(sale,"items").map(item=>String(item.animalId)));
    return array(state,"transfers").find(row=>{
      if(saleNumber&&clean(row.sourceSaleNumber)===saleNumber)return true;
      const transferred=new Set(array(row,"animalIds").map(String));
      return ids.size>0&&[...ids].every(id=>transferred.has(id));
    })||null;
  }
  function salesForLitter(state,litter){
    const offspringIds=new Set(offspringForLitter(state,litter).map(animal=>String(animal.id)));
    return array(state,"sales").filter(sale=>String(sale.sourceLitterId||"")===String(litter?.id||"")||array(sale,"items").some(item=>offspringIds.has(String(item.animalId))));
  }

  function urgencyForDelta(delta){if(delta==null)return"normal";if(delta<0)return"overdue";if(delta===0)return"today";if(delta<=3)return"soon";return"upcoming";}
  function deltaLabel(noun,delta){
    if(delta==null)return noun;
    if(delta<0)return`${noun} ${Math.abs(delta)} day${Math.abs(delta)===1?"":"s"} overdue`;
    if(delta===0)return`${noun} today`;
    if(delta===1)return`${noun} tomorrow`;
    return`${noun} in ${delta} days`;
  }
  function action(base){return Object.freeze({urgency:"normal",dueDate:"",actionable:true,...base});}

  function evaluationComplete(state,litter){
    const evaluated=new Set(array(litter,"nextActionEvaluatedIds").map(String));
    return offspringForLitter(state,litter).every(animal=>!isManagedOffspring(state,animal)||
      ["for sale","reserved"].includes(lower(offspringStatus(state,animal)))||
      Boolean(activeSaleForAnimal(state,animal.id))||evaluated.has(String(animal.id)));
  }

  function litterNextAction(state,litter,today=todayValue()){
    if(!litter)return null;
    const offspring=offspringForLitter(state,litter),available=liveAvailable(litter),weaned=effectiveWeanedCount(state,litter,today);
    const subjectAnimalId=clean(litter.damId)||clean(litter.sireId);
    const expected=derivedWeanDate(state,litter),delta=expected?dayDelta(today,expected):null;
    if(available>0&&!weaningComplete(state,litter,today)){
      if(expected&&delta<=0)return action({kind:"wean-litter",label:deltaLabel("Weaning due",delta),shortLabel:"Wean litter",urgency:urgencyForDelta(delta),dueDate:expected,litterId:litter.id,breedingId:litter.breedingId,animalId:subjectAnimalId,tab:"weaning",reason:`${weaned} of ${available} living offspring have a recorded weaning outcome.`});
      const unidentified=offspring.filter(animal=>isManagedOffspring(state,animal)&&(lower(animal.sex)==="unknown"||(!clean(animal.tag)&&!clean(animal.tattoo))));
      if(unidentified.length)return action({kind:"update-offspring",label:`Update offspring details (${unidentified.length})`,shortLabel:"Update offspring",dueDate:expected,litterId:litter.id,breedingId:litter.breedingId,animalId:subjectAnimalId,tab:"offspring",reason:"Sex and permanent ID can be entered for the litter from one screen. This does not mark the litter ready to wean."});
      return action({kind:"manage-litter",label:expected?deltaLabel("Weaning",delta):"Manage litter",shortLabel:"Manage litter",urgency:urgencyForDelta(delta),dueDate:expected,litterId:litter.id,breedingId:litter.breedingId,animalId:subjectAnimalId,tab:"offspring",reason:`${available} living offspring remain in the litter workflow.`});
    }

    if(!evaluationComplete(state,litter))return action({kind:"evaluate-litter",label:"Evaluate offspring",shortLabel:"Evaluate offspring",litterId:litter.id,breedingId:litter.breedingId,animalId:subjectAnimalId,tab:"decisions",reason:"Weaning has been recorded. Decide which offspring are retained, for sale, or reserved."});

    // Member transfer is optional after a completed sale; the Sale tab still
    // exposes it. Never keep a breeding reminder open solely for that step.
    const saleReady=offspring.filter(animal=>isManagedOffspring(state,animal)&&["for sale","reserved"].includes(lower(offspringStatus(state,animal)))&&!activeSaleForAnimal(state,animal.id));
    if(saleReady.length)return action({kind:"create-sale",label:`Create buyer sale (${saleReady.length})`,shortLabel:"Create buyer sale",litterId:litter.id,breedingId:litter.breedingId,animalId:subjectAnimalId,tab:"sale",reason:"Sale-ready offspring can be assigned to a buyer without re-entering their records."});

    return action({kind:"lifecycle-complete",label:"Litter workflow complete",shortLabel:"View litter",actionable:false,litterId:litter.id,breedingId:litter.breedingId,animalId:subjectAnimalId,tab:"offspring",reason:"No outstanding litter workflow action is detected."});
  }

  function breedingNextAction(state,breeding,today=todayValue()){
    if(!breeding)return null;
    const litter=linkedLitter(state,breeding);if(litter){const resolved=clean(litter.breedingId)?litter:{...litter,breedingId:breeding.id};return litterNextAction(state,resolved,today);}
    const status=lower(breeding.status||"Bred"),check=lower(breeding.pregnancyCheckStatus||"Not checked"),animalId=clean(breeding.femaleId)||clean(breeding.maleId);
    if(TERMINAL_BREEDING.has(status)||check==="negative")return action({kind:"plan-rebreed",label:"Plan rebreed",shortLabel:"Plan rebreed",animalId,breedingId:breeding.id,reason:"This breeding is closed without a pregnancy."});
    if(status==="planned")return action({kind:"open-breeding",label:"Record breeding",shortLabel:"Record breeding",animalId,breedingId:breeding.id,reason:"The pairing is planned but has not been recorded as bred."});
    if(status==="delivered")return action({kind:"record-birth",label:"Record birth",shortLabel:"Record birth",urgency:"today",animalId,breedingId:breeding.id,reason:"The breeding is marked delivered but no birth/litter record is linked yet."});

    const dueDate=derivedDueDate(state,breeding),dueDelta=dueDate?dayDelta(today,dueDate):null;
    if(status==="confirmed pregnant"||check==="positive"){
      if(dueDate&&dueDelta<=0)return action({kind:"record-birth",label:deltaLabel("Birth due",dueDelta),shortLabel:"Record birth",urgency:urgencyForDelta(dueDelta),dueDate,animalId,breedingId:breeding.id,reason:"Pregnancy is confirmed and the expected due date has arrived."});
      if(dueDate&&dueDelta<=3)return action({kind:"prepare-birth",label:deltaLabel("Birth expected",dueDelta),shortLabel:"Prepare for birth",urgency:urgencyForDelta(dueDelta),dueDate,animalId,breedingId:breeding.id,reason:"Pregnancy is confirmed and birth is approaching."});
      return action({kind:"open-breeding",label:dueDate?deltaLabel("Birth expected",dueDelta):"Pregnancy confirmed",shortLabel:"View breeding",urgency:urgencyForDelta(dueDelta),dueDate,animalId,breedingId:breeding.id,reason:"Pregnancy is confirmed. HerdHarbor is tracking the birth timeline."});
    }

    const checkDate=derivedPregnancyCheckDate(state,breeding),checkDelta=checkDate?dayDelta(today,checkDate):null;
    if(checkDate){
      if(checkDelta<=0)return action({kind:"pregnancy-check",label:deltaLabel("Pregnancy check",checkDelta),shortLabel:"Record pregnancy check",urgency:urgencyForDelta(checkDelta),dueDate:checkDate,animalId,breedingId:breeding.id,reason:speciesForBreeding(state,breeding)==="rabbit"&&!breeding.pregnancyCheckDate?"Rabbit check date derived as day 12 after breeding.":"Pregnancy check is due."});
      return action({kind:"open-breeding",label:deltaLabel("Pregnancy check",checkDelta),shortLabel:"View breeding",urgency:urgencyForDelta(checkDelta),dueDate:checkDate,animalId,breedingId:breeding.id,reason:"The next breeding milestone is the pregnancy check."});
    }
    return action({kind:"open-breeding",label:"Update breeding",shortLabel:"Update breeding",animalId,breedingId:breeding.id,reason:"Open the breeding record to continue the lifecycle."});
  }

  function latestBreedingForAnimal(state,animalId){
    return array(state,"breedings").filter(record=>String(record.femaleId)===String(animalId)||String(record.maleId)===String(animalId)).sort((a,b)=>String(b.breedingDate||b.createdAt||"").localeCompare(String(a.breedingDate||a.createdAt||"")))[0]||null;
  }
  function animalNextAction(state,animalId,today=todayValue()){
    // A profile's current management status controls its breeding actions.
    // Historical sales are evidence for litter outcomes, not a global veto
    // on a later breeding involving a currently managed animal.
    const animal=animalById(state,animalId);if(!animal||TERMINAL_ANIMAL.has(lower(animal.status)))return null;
    const breeding=latestBreedingForAnimal(state,animalId);
    if(breeding){const next=breedingNextAction(state,breeding,today);if(next)return next;}
    if(["active","breeding","growing","retired"].includes(lower(animal.status)))return action({kind:"start-breeding",label:"Plan breeding",shortLabel:"Plan breeding",animalId:animal.id,reason:"No current breeding lifecycle is linked to this animal."});
    return null;
  }

  function dashboardActions(state={},today=todayValue(),horizonDays=14){
    const actions=[];const seen=new Set();
    array(state,"breedings").slice().sort((a,b)=>String(b.breedingDate||"").localeCompare(String(a.breedingDate||""))).forEach(breeding=>{
      const next=breedingNextAction(state,breeding,today);if(!next||!next.actionable)return;
      const key=next.litterId?`l:${next.litterId}`:`b:${breeding.id}`;if(seen.has(key))return;
      const delta=next.dueDate?dayDelta(today,next.dueDate):null;
      const immediate=new Set(["pregnancy-check","record-birth","wean-litter","evaluate-litter","create-sale","transfer-buyer","update-offspring"]);
      if(delta!=null&&delta>horizonDays&&!immediate.has(next.kind))return;
      if(delta==null&&!immediate.has(next.kind))return;
      seen.add(key);actions.push({...next,animalName:animalName(state,next.animalId),sortDelta:delta==null?999:delta});
    });
    return actions.sort((a,b)=>a.sortDelta-b.sortDelta||String(a.label).localeCompare(String(b.label)));
  }

  function markEvaluated(state={},litterId,animalIds=[],now=new Date().toISOString()){
    const litter=array(state,"litters").find(row=>String(row.id)===String(litterId));
    if(!litter)return state;
    const allowed=new Set(offspringForLitter(state,litter).filter(animal=>isManagedOffspring(state,animal)).map(animal=>String(animal.id)));
    const existing=unique(array(litter,"nextActionEvaluatedIds"));
    const selected=unique(animalIds).filter(id=>allowed.has(id)&&!existing.includes(id));
    if(!selected.length)return state;
    return{...state,litters:array(state,"litters").map(row=>row!==litter?row:{...row,nextActionEvaluatedIds:[...existing,...selected],updatedAt:now})};
  }

  return Object.freeze({VERSION,RABBIT_DEFAULTS,addDays,dayDelta,derivedPregnancyCheckDate,derivedDueDate,derivedWeanDate,linkedLitter,offspringForLitter,liveAvailable,offspringStatus,isManagedOffspring,explicitWeanedCount,effectiveWeanedCount,weaningComplete,evaluationComplete,litterNextAction,breedingNextAction,latestBreedingForAnimal,animalNextAction,dashboardActions,markEvaluated});
});