const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Inheritance = require('../rabbit-genetics-inheritance-v2.0.3.js');

const allPairs = [['B','B'],['B','b'],['b','b']];
const engine = {
  LOCI: { B: { predictionModel: 'mendelian' } },
  EDITABLE_LOCI: ['B'],
  normalizeGenetics(g) {
    return { loci: { B: { alleles: g?.loci?.B?.alleles || ['_','_'] } } };
  },
  possiblePairsForLocus(animal) {
    const p = animal?.genetics?.loci?.B?.alleles;
    if (!p || p.every(a => a === '_')) return allPairs;
    return allPairs.filter(candidate => {
      const remaining = candidate.slice();
      return p.every(allele => {
        if (allele === '_') return true;
        const index = remaining.indexOf(allele);
        if (index < 0) return false;
        remaining.splice(index, 1);
        return true;
      });
    });
  },
  crossLocus(locus, sire, dam) {
    const results = new Map();
    for (const a of sire) for (const b of dam) {
      const alleles = [a,b].sort((x,y) => ['B','b'].indexOf(x) - ['B','b'].indexOf(y));
      const key = alleles.join('/');
      results.set(key,(results.get(key)||0)+0.25);
    }
    return { exact:true, outcomes:[...results].map(([key,probability]) => ({ alleles:key.split('/'),probability })) };
  }
};
const rabbit=(id, pair, other={}) => ({
  id,species:'Rabbit',...other,
  genetics:pair ? { loci:{ B:{alleles:pair,status:'confirmed',source:'dna'} } } : {loci:{}}
});
const locus=a => a.genetics?.loci?.B;

test('parent genotypes yield reversible, non-DNA-confirmed kit inference', () => {
  const state={animals:[
    rabbit('sire',['B','B']),
    rabbit('dam',['b','b']),
    rabbit('kit',null,{sireId:'sire',damId:'dam'})
  ]};
  assert.ok(Inheritance.reconcile(state,engine).changed>0);
  assert.deepEqual(locus(state.animals[2]).alleles,['B','b']);
  assert.equal(locus(state.animals[2]).status,'strongly-inferred');
  assert.equal(locus(state.animals[2]).source,'family-inferred');
  assert.equal(Inheritance.reconcile(state,engine).changed,0);
  state.animals[2].damId=null;
  state.animals[2].sireId=null;
  assert.ok(Inheritance.reconcile(state,engine).changed>0);
  assert.equal(locus(state.animals[2]),undefined);
});

test('duplicate rabbit identities never supply arbitrary genetic parentage', () => {
  const state={animals:[
    rabbit('duplicate',['B','B']),
    rabbit('duplicate',['b','b']),
    rabbit('dam',['b','b']),
    rabbit('kit',null,{sireId:'duplicate'})
  ]};
  Inheritance.reconcile(state,engine);
  assert.equal(locus(state.animals[3]),undefined);
  assert.equal(locus(state.animals[0]).source,'dna');
  assert.equal(locus(state.animals[1]).source,'dna');
});

test('unrelated species and manually confirmed evidence are not altered', () => {
  const dog={id:'dog',species:'Dog',genetics:{loci:{B:{alleles:['B','B'],source:'dna'}}}};
  const kit=rabbit('kit',['b','b'],{sireId:'sire',damId:'dam'});
  const state={animals:[rabbit('sire',['B','B']),rabbit('dam',['B','B']),kit,dog]};
  const before=JSON.stringify(dog);
  const result=Inheritance.reconcile(state,engine);
  assert.ok(result.conflicts>0);
  assert.equal(locus(kit).source,'dna');
  assert.equal(JSON.stringify(dog),before);
});

test('installed shell loads inheritance before application runtime and runtime invokes reconciliation', () => {
  const index=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const runtime=fs.readFileSync(path.join(__dirname,'../herdharbor-app-runtime.js'),'utf8');
  const geneticsScript=index.indexOf('rabbit-genetics-inheritance-v2.0.3.js');
  const appScript=index.indexOf('herdharbor-app-runtime.js');
  assert.ok(geneticsScript>=0 && appScript>geneticsScript);
  assert.match(runtime,/HerdHarborRabbitInheritance/);
  assert.match(runtime,/inheritance\.reconcile\(candidate, genetics\)/);
  assert.match(runtime,/canonicalStateStore\.commit\(nextState/);
});

test('installed production genetics engine performs reversible inheritance with real allele normalization', () => {
  const realEngine = require('../rabbit-genetics-runtime-v1.6.1.js');
  const state = {animals: [
    rabbit('real-sire', ['B','B']),
    rabbit('real-dam', ['b','b']),
    rabbit('real-kit', null, {sireId:'real-sire',damId:'real-dam'})
  ]};
  assert.equal(typeof realEngine.possiblePairsForLocus, 'function');
  assert.equal(typeof realEngine.crossLocus, 'function');
  assert.ok(Inheritance.reconcile(state, realEngine).changed > 0);
  assert.deepEqual(locus(state.animals[2]).alleles, ['B','b']);
  assert.equal(locus(state.animals[2]).source, 'family-inferred');
  assert.equal(Inheritance.reconcile(state, realEngine).changed, 0);
  state.animals[2].sireId = null;
  state.animals[2].damId = null;
  assert.ok(Inheritance.reconcile(state, realEngine).changed > 0);
  assert.equal(locus(state.animals[2]), undefined);
});

test('browser script dependencies are ordered before app execution', () => {
  const index = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const advanced = index.indexOf('rabbit-genetics-engine-advanced-v1.6.1.js');
  const compat = index.indexOf('rabbit-genetics-engine-compat-v1.6.1.js');
  const runtimeEngine = index.indexOf('rabbit-genetics-runtime-v1.6.1.js');
  const inheritance = index.indexOf('rabbit-genetics-inheritance-v2.0.3.js');
  const app = index.indexOf('herdharbor-app-runtime.js');
  assert.ok(advanced >= 0 && compat > advanced && runtimeEngine > compat);
  assert.ok(inheritance > runtimeEngine && app > inheritance);
});

test("an upstream ancestry loop retracts inferred kit genetics even when it does not include the kit",()=>{
 const sire=rabbit("s",["B","B"]),dam=rabbit("d",["b","b"]),kit=rabbit("k",null,{sireId:"s",damId:"d"});
 const state={animals:[sire,dam,kit,rabbit("a",null)]};
 Inheritance.reconcile(state,engine);
 assert.deepEqual(locus(kit).alleles,["B","b"]);
 sire.sireId="a";state.animals[3].sireId="s";
 Inheritance.reconcile(state,engine);
 assert.equal(locus(kit),undefined);
 assert.equal(locus(sire).source,"dna");
});
test("whitespace-equivalent parent identifiers are ambiguous, not first or last record wins",()=>{
 const state={animals:[rabbit("s",["B","B"]),rabbit(" s ",["b","b"]),rabbit("d",["b","b"]),rabbit("k",null,{sireId:"s",damId:"d"})]};
 Inheritance.reconcile(state,engine);
 assert.equal(locus(state.animals[3]),undefined);
});

test("rabbit ancestry propagates through multiple generations in one pass independent of array order",()=>{
 const sire=rabbit("s",["B","B"]),dam=rabbit("d",["b","b"]),mate=rabbit("m",["b","b"]);
 const child=rabbit("child",null,{sireId:"s",damId:"d"});
 const grand=rabbit("grand",null,{sireId:"child",damId:"m"});
 const great=rabbit("great",null,{sireId:"grand",damId:"m"});
 const state={animals:[great,grand,child,mate,dam,sire]};
 Inheritance.reconcile(state,engine);
 assert.deepEqual(locus(child).alleles,["B","b"]);
 const rows=grand.genetics.evidence.find(e=>e.locus==="B").possibleGenotypes;
 assert.deepEqual(rows.map(r=>r.alleles),[["B","b"],["b","b"]]);
 assert.ok(rows.every(r=>r.probability===null));
 assert.ok(great.genetics.evidence.some(e=>e.locus==="B"));
 assert.equal(Inheritance.reconcile(state,engine).changed,0);
 child.sireId="";
 Inheritance.reconcile(state,engine);
 assert.equal(locus(child),undefined);
 assert.deepEqual(locus(grand).alleles,["b","_"]);
 // The independently recorded mate still supplies b, but the old
 // grandparent constraint must no longer be counted as source evidence.
 assert.ok(!grand.genetics.evidence.some(e=>e.possibleGenotypes?.some(r=>r.probability!==null)));
 assert.equal(Inheritance.reconcile(state,engine).changed,0);
});
test("stale inferred domains cannot sustain themselves after founder evidence is removed",()=>{
 const s=rabbit("s",["B","B"]),d=rabbit("d",["b","b"]),a=rabbit("a",null,{sireId:"s",damId:"d"});
 const b=rabbit("b",null,{sireId:"s",damId:"d"}),c=rabbit("c",null,{sireId:"a",damId:"b"});
 const state={animals:[c,b,a,s,d]};
 Inheritance.reconcile(state,engine);
 assert.deepEqual(locus(a).alleles,["B","b"]);
 assert.ok(c.genetics.evidence.some(e=>e.locus==="B"));
 s.genetics.loci={};d.genetics.loci={};
 Inheritance.reconcile(state,engine);
 for(const animal of [a,b,c]) {
  assert.equal(locus(animal),undefined);
  assert.equal((animal.genetics.evidence||[]).filter(e=>e.source==="family-inferred").length,0);
 }
 assert.equal(Inheritance.reconcile(state,engine).changed,0);
});

test("canonical rabbit cache invalidates when another species introduces an ambiguous identity",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../herdharbor-app-runtime.js"),"utf8");
 const block=source.slice(source.indexOf("  let lastInheritanceInput = null;"),source.indexOf("  function scheduleLoadedGenetics()"));
 const api=new Function("window",block+";return {prepareRabbitInheritance,rabbitInheritanceInput,cache(value){lastInheritanceInput=rabbitInheritanceInput(value);lastInheritanceEngine=window.HerdHarborBreedingIntelligenceCore;}};")({HerdHarborRabbitInheritance:Inheritance,HerdHarborBreedingIntelligenceCore:engine});
 const input={animals:[rabbit("s",["B","B"]),rabbit("d",["b","b"]),rabbit("k",null,{sireId:"s",damId:"d"})]};
 const inferred=api.prepareRabbitInheritance(input);
 assert.deepEqual(locus(inferred.animals[2]).alleles,["B","b"]);
 api.cache(inferred);
 const conflict={...inferred,animals:[...inferred.animals,{id:"s",species:"Dog"}]};
 const corrected=api.prepareRabbitInheritance(conflict);
 assert.equal(locus(corrected.animals[2]),undefined);
 assert.deepEqual(locus(inferred.animals[2]).alleles,["B","b"]);
});

test("rabbit ancestry supports 400 recorded generations and retracts duplicate automatic records",()=>{
 const sire=rabbit("s",["B","B"]),dam=rabbit("d",["B","B"]),animals=[sire,dam];let previous="s";
 for(let i=0;i<400;i++){const a=rabbit("r"+i,null,{sireId:previous,damId:"d"});animals.push(a);previous=a.id;}
 const state={animals:animals.reverse()};Inheritance.reconcile(state,engine);
 assert.deepEqual(locus(state.animals[0]).alleles,["B","B"]);
 const duplicate=structuredClone(state.animals[0]);state.animals.push(duplicate);
 Inheritance.reconcile(state,engine);assert.equal(locus(duplicate),undefined);assert.equal(locus(state.animals[0]),undefined);assert.equal(locus(sire).source,"dna");
});
