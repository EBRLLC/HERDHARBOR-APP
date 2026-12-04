const test=require("node:test"),assert=require("node:assert/strict"),G=require("../canine-genetics-v2.0.4.js");
const locus="dog-dnm1-eic",dog=(id,sex,extra={})=>({id,species:"Dog",sex,...extra});
const withTest=(a,l,alleles)=>G.editEvidence(a,l,{alleles,evidenceRef:"lab-report-1",source:"test-reported"}).animal;
const parents=()=>[withTest(dog("s","Male"),locus,["N","EIC"]),withTest(dog("d","Female"),locus,["N","EIC"])];
test("six source-backed canine variants have distinct species-specific keys",()=>{assert.equal(Object.keys(G.LOCI).length,6);for(const [id,v] of Object.entries(G.LOCI)){assert.ok(id.startsWith("dog-"));assert.match(v.sourceUrl,/^https:\/\/vgl\.ucdavis\.edu\/test\//);}});
test("carrier by carrier has a 1:2:1 genotype distribution and 25% two-copy risk",()=>{const [s,d]=parents(),r=G.predict(s,d).loci.find(x=>x.id===locus);assert.equal(r.exact,true);assert.equal(r.twoCopyProbability,.25);assert.deepEqual(Object.fromEntries(r.outcomes.map(x=>[x.alleles.join("/"),x.probability])),{"N/N":.25,"N/EIC":.5,"EIC/EIC":.25});});
test("unknown and phenotype-only dogs are not clear or assigned probabilities",()=>{const r=G.predict(dog("s","Male",{color:"Blue"}),dog("d","Female")).loci.find(x=>x.id===locus);assert.equal(r.exact,false);assert.equal(r.twoCopyProbability,null);assert.equal(r.review,true);});
test("evidence entry rejects unsupported alleles, cross-species records and overwriting tests",()=>{const [s]=parents();assert.equal(G.editEvidence(s,locus,{clear:true}).ok,false);assert.equal(G.editEvidence(dog("x","Male",{species:"Rabbit"}),locus,{alleles:["N","EIC"],evidenceRef:"x"}).ok,false);assert.equal(G.editEvidence(dog("x","Male"),locus,{alleles:["B","b"],evidenceRef:"x"}).ok,false);assert.equal(G.editEvidence(dog("x","Male"),locus,{alleles:["N","EIC"]}).ok,false);});
test("reconciliation is immutable and retracts automatic evidence on disputed sire",()=>{const [s,d]=parents(),p=dog("p","Female",{sireId:"s",damId:"d"}),state={animals:[p,s,d]};let out=G.reconcile(state);assert.equal(out.changed,1);assert.equal(p.genetics,undefined);assert.equal(out.state.animals[0].genetics.loci[locus].possibleGenotypes.length,3);assert.equal(G.reconcile(out.state).changed,0);out=G.reconcile({...out.state,animals:out.state.animals.map(a=>a.id==="p"?{...a,paternityStatus:"disputed"}:a)});assert.equal(out.state.animals[0].genetics.loci[locus],undefined);});
test("fixed genotype transmits through generations without pretending inferred parent probabilities are exact",()=>{const s=withTest(dog("s","Male"),locus,["N","N"]),d=withTest(dog("d","Female"),locus,["EIC","EIC"]),p=dog("p","Male",{sireId:"s",damId:"d"}),q=dog("q","Female",{sireId:"p",damId:"d"});const out=G.reconcile({animals:[q,p,d,s]});assert.deepEqual(out.state.animals[1].genetics.loci[locus].alleles,["N","EIC"]);assert.ok(out.state.animals[0].genetics.loci[locus].possibleGenotypes.every(x=>x.probability===null));});
test("duplicate identities, foreign accounts and cycles do not transmit",()=>{const [s,d]=parents(),p=dog("p","Female",{sireId:"s",damId:"d"});for(const animals of [[p,s,d,{...s,species:"Cat"}],[p,{...s,ownerId:"foreign"},d],[p,{...s,sireId:"p"},d]])assert.equal(G.reconcile({animals}).changed,0);});
test("birth-linked puppy requires recorded parentage and unknown or multiple sire status fails closed",()=>{const [s,d]=parents(),p=dog("p","Female",{sireId:"s",damId:"d",sourceBirthId:"w"});assert.equal(G.reconcile({animals:[s,d,p]}).changed,0);p.canineParentage={damId:"d",sireRef:{type:"owned_dog",id:"s"},status:"pending_or_multiple_potential_sires"};assert.equal(G.reconcile({animals:[s,d,p]}).changed,0);p.canineParentage.status="breeder_recorded_from_all_mating_events";assert.equal(G.reconcile({animals:[s,d,p]}).changed,1);});
test("merle observation triggers review without fabricated allele probability",()=>{const out=G.predict(dog("s","Male",{color:"Blue Merle"}),dog("d","Female"));assert.match(out.merleNotice,/PMEL/);assert.equal(out.loci.some(x=>x.id.includes("merle")),false);});

test("explicit canine sire evidence must match the actual parent and breeder confirmation needs a note",()=>{const [s,d]=parents(),p=dog("p","Female",{sireId:"s",damId:"d",sourceBirthId:"w",canineParentage:{damId:"d",sireRef:{type:"owned_dog",id:"other"},status:"breeder_confirmed",evidenceNote:"record"}});assert.equal(G.reconcile({animals:[s,d,p]}).changed,0);p.canineParentage.sireRef.id="s";p.canineParentage.evidenceNote="";assert.equal(G.reconcile({animals:[s,d,p]}).changed,0);p.canineParentage.evidenceNote="record";assert.equal(G.reconcile({animals:[s,d,p]}).changed,1);});
test("dog genetics has canonical offline shell and guarded profile action",()=>{const fs=require("node:fs"),path=require("node:path"),read=x=>fs.readFileSync(path.join(__dirname,"..",x),"utf8");assert.match(read("index.html"),/canine-genetics-v2\.0\.4\.js\?v=1/);assert.match(read("service-worker.js"),/canine-genetics-v2\.0\.4\.js\?v=1/);assert.match(read("animal-profile-runtime-v1.8.3.js"),/launchAnimalFeature\(root\.HerdHarborCanineGenetics/);assert.match(read("herdharbor-app-runtime.js"),/nextState = prepareCanineInheritance\(nextState\)/);assert.match(read("herdharbor-app-runtime.js"),/candidate = prepareCanineInheritance\(candidate\)/);});

test("normalized cloud serializer preserves canine evidence, inferred domains and other species",()=>{const normalizer=require("../cloud-state-normalizer-v1.8.3.js");const [s,d]=parents(),p=dog("p","Female",{sireId:"s",damId:"d"}),rabbit={id:"r",species:"Rabbit",genetics:{loci:{B:{alleles:["B","b"]}}}};const state=G.reconcile({animals:[s,d,p,rabbit],litters:[],settings:{theme:"dark"}}).state;const mapped=normalizer.mapLegacySnapshot(state);const restored=normalizer.reassembleLegacySnapshot(mapped.records.map(row=>({namespace:row.namespace,record_id:row.record_id,payload:row.payload,payload_checksum:row.payload_checksum,record_version:1,deleted_at:null})));assert.deepEqual(restored,state);assert.equal(G.reconcile(restored).changed,0);assert.deepEqual(restored.animals[3],rabbit);});

test("MDR1 heterozygotes are not misclassified as unaffected",()=>{const l="dog-abcb1-mdr1",a=withTest(dog("s","Male"),l,["N","MDR1"]),b=withTest(dog("d","Female"),l,["N","N"]),r=G.predict(a,b).loci.find(x=>x.id===l);assert.equal(r.riskGenotypeProbability,.5);assert.equal(r.twoCopyProbability,0);assert.equal(r.review,true);});

test("linear graph traversal handles 1500 generations without an artificial ancestry depth cutoff",()=>{
 const s=withTest(dog("s","Male"),locus,["N","N"]),d=withTest(dog("d","Female"),locus,["N","N"]);
 const animals=[s,d];let reads=0,prior="s";
 for(let i=0;i<1500;i++){
  const parent=prior,id="g"+i;
  const a=dog(id,"Male",{damId:"d"});
  Object.defineProperty(a,"sireId",{enumerable:true,get(){reads++;return parent;}});
  animals.push(a);prior=id;
 }
 const result=G.reconcile({animals:animals.reverse()});
 assert.deepEqual(result.state.animals[0].genetics.loci[locus].alleles,["N","N"]);
 assert.equal(result.changed,1500);
 assert.ok(reads<1500*12,"ancestry access must remain linear, reads="+reads);
 assert.equal(G.reconcile(result.state).changed,0);
});
test("duplicate animal IDs retract only automatically derived dog records",()=>{
 const [s,d]=parents(),p=dog("p","Female",{sireId:"s",damId:"d"});
 const first=G.reconcile({animals:[s,d,p]}).state;
 const auto=first.animals[2],dup={...auto,name:"Duplicate",genetics:{loci:{...auto.genetics.loci,other:{source:"breeder",alleles:["x","x"]}}}};
 const result=G.reconcile({animals:[...first.animals,dup]});
 assert.equal(result.changed,2);
 assert.equal(result.state.animals[2].genetics.loci[locus],undefined);
 assert.equal(result.state.animals[3].genetics.loci[locus],undefined);
 assert.deepEqual(result.state.animals[3].genetics.loci.other,dup.genetics.loci.other);
 assert.equal(G.reconcile(result.state).changed,0);
});
test("a cycle through a noneligible upstream record blocks descendant inference",()=>{
 const [s,d]=parents(),p=dog("p","Female",{sireId:"s",damId:"d"});
 s.sireId="foreign";const foreign={id:"foreign",species:"Cat",sireId:"s"};
 assert.equal(G.reconcile({animals:[s,d,p,foreign]}).changed,0);
});
test("unsupported sparse alleles are rejected",()=>{const [s]=parents();assert.equal(G.editEvidence(dog("x","Male"),locus,{alleles:new Array(2),evidenceRef:"report"}).ok,false);assert.deepEqual(G.cross("__proto__",["N","N"],["N","N"]),[]);});
