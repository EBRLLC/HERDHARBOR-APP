(function(root){"use strict";const core=typeof module==="object"&&module.exports?require("./variant-inheritance-v2.0.4.js"):root.HerdHarborVariantInheritance;if(!core?.create)return;const clean=v=>String(v==null?"":v).trim();const engine=core.create({title:"Dog",source:"canine-family-inferred",isSpecies:a=>/^(dog|dogs|canine)$/i.test(clean(a?.species)),definitions:[
 ["dog-mlph-d1","MLPH d1 dilution","MLPH","c.-22G>A","d1","https://vgl.ucdavis.edu/test/dilute-dog","coat","Only d1 is tracked. Other MLPH variants and pigment genes can affect dilution."],
 ["dog-fgf5-l","FGF5 long-hair L","FGF5","p.Cys95Phe","L","https://vgl.ucdavis.edu/test/coat-length-dog","coat","Only the L variant is tracked. Other FGF5 variants may produce long hair."],
 ["dog-dnm1-eic","Exercise-induced collapse (EIC)","DNM1","c.767G>T","EIC","https://vgl.ucdavis.edu/test/exercise-induced-collapse","health","Two copies confer EIC susceptibility; clinical expression varies. Not a diagnosis."],
 ["dog-prcd","Progressive rod-cone degeneration (prcd-PRA)","PRCD","c.5G>A (p.Cys2Tyr)","PRCD","https://vgl.ucdavis.edu/test/pra-prcd","health","Two copies confer risk of this form of PRA; other PRA variants and variable onset remain possible."],
 ["dog-sod1-dm","Degenerative myelopathy (DM)","SOD1","c.118G>A","DM","https://vgl.ucdavis.edu/test/degenerative-myelopathy","health","Two copies confer increased risk in clinically associated breeds; incomplete penetrance. Other variants are not assessed."],
 ["dog-abcb1-mdr1","Multidrug sensitivity (MDR1)","ABCB1","4-base deletion","MDR1","https://vgl.ucdavis.edu/test/multidrug-sensitivity-mdr1","health","One copy can increase sensitivity; two copies may confer severe sensitivity. Share test results with a veterinarian.","incomplete-dominance",1]
],notice:(a,b)=>[a,b].some(x=>/\bmerle\b/i.test([x.color,x.variety,x.canine?.coatColor].map(clean).join(" ")))?"Merle reported: review PMEL allele-length testing and hearing/vision risk before breeding. A visible non-merle coat does not establish absence of merle.":"Merle not assessed; coat appearance does not establish PMEL genotype.",screening:a=>{const breed=clean(a.breed).toLowerCase();if(breed==="labrador retriever")return ["Labrador Retriever: review EIC and prcd-PRA in UC Davis Labrador health panel; also verify current OFA/CHIC requirements."];if(["collie","shetland sheepdog"].includes(breed))return ["Collie / Shetland Sheepdog: review MDR1 and DM in the UC Davis breed panel; confirm current OFA/CHIC requirements."];return ["Review current breed-specific OFA/CHIC screening and veterinary recommendations."];},parentageAllowed:(child,sire,dam)=>{ const status=clean(child.paternityStatus).toLowerCase(),canine=child.canineParentage;
 if(["unknown","unresolved","unresolved-multiple-sires","recorded-unverified","disputed"].includes(status))return false;
 if(canine){
  if(!["breeder_recorded_from_all_mating_events","breeder_confirmed"].includes(clean(canine.status))||clean(canine.damId)!==clean(dam.id))return false;
  if(canine.status==="breeder_confirmed"&&!clean(canine.evidenceNote))return false;
  const ref=canine.sireRef;
  if(ref?.type==="owned_dog"){if(clean(ref.id)!==clean(sire.id))return false;}
  else if(ref?.type==="external_stud"){if(!clean(ref.id)||clean(ref.id)!==clean(sire.externalStudId))return false;}
  else return false;
 }
 if((clean(child.sourceBirthId)||child.birthProvenance)&&!canine)return false;
 const choices=[...new Set((Array.isArray(child.potentialSireIds)?child.potentialSireIds:[]).map(clean).filter(Boolean))];
 if(choices.length&&(!choices.includes(clean(sire.id))||(choices.length>1&&!["breeder-attributed","dna-confirmed"].includes(status))))return false;
 return true;
}});const api=Object.freeze({...engine,isDog:engine.isSpecies});if(typeof module==="object"&&module.exports)module.exports=api;if(root)root.HerdHarborCanineGenetics=api;})(typeof globalThis!=="undefined"?globalThis:this);
