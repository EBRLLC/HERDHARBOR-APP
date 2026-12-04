const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const contract = require('../breeding-integrity-v2.0.3.js');
const base = () => ({
  animals: [
    {id:'buck',species:'Rabbit',sex:'Male'},
    {id:'doe',species:'Rabbit',sex:'Female'},
    {id:'dog',species:'Dog',sex:'Male'}
  ],
  breedings:[],litters:[]
});
test('accepts valid same-species parents, breeding and litter', () => {
  const before=base(), after=structuredClone(before);
  after.animals.push({id:'kit',species:'Rabbit',sireId:'buck',damId:'doe'});
  after.breedings.push({id:'b1',maleId:'buck',femaleId:'doe'});
  after.litters.push({id:'l1',breedingId:'b1',sireId:'buck',damId:'doe'});
  assert.deepEqual(contract.validateMutation(before,after).errors,[]);
});
test('rejects cross-species, self-parent, duplicate identity and breeding ancestry mismatch', () => {
  const before=base(), after=structuredClone(before);
  after.animals.push({id:'kit',species:'Rabbit',sireId:'dog',damId:'kit'});
  after.animals.push({id:'buck',species:'Rabbit'});
  after.breedings.push({id:'b1',maleId:'dog',femaleId:'doe'});
  after.litters.push({id:'l1',breedingId:'b1',sireId:'buck',damId:'doe'});
  const codes=contract.validateMutation(before,after).errors.map(item=>item.code);
  assert.ok(codes.includes('duplicate-id'));
  assert.ok(codes.includes('cross-species-parent'));
  assert.ok(codes.includes('self-parent'));
  assert.ok(codes.includes('cross-species-breeding'));
  assert.ok(codes.includes('litter-parentage-mismatch'));
});
test('unknown or external pedigree references survive, without invented local animals', () => {
  const before=base(), after=structuredClone(before);
  after.animals.push({id:'imported-kit',species:'Rabbit',sireId:'EXT-ABC',damId:null});
  assert.equal(contract.validateMutation(before,after).ok,true);
  assert.equal(after.animals.length,4);
});
test('unchanged legacy duplicates do not block unrelated new breeding correction', () => {
  const before=base();
  before.animals.push({id:'old',species:'Rabbit'},{id:'old',species:'Rabbit'});
  const after=structuredClone(before);
  after.breedings.push({id:'b2',maleId:'buck',femaleId:'doe'});
  assert.equal(contract.validateMutation(before,after).ok,true);
});
test('browser loads integrity API before breeding-litter runtime and runtime validates transactional mutations', () => {
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const source=fs.readFileSync(path.join(__dirname,'../breeding-litter-runtime-v1.8.3.js'),'utf8');
  assert.ok(html.indexOf('breeding-integrity-v2.0.3.js') >= 0);
  assert.ok(html.indexOf('breeding-integrity-v2.0.3.js') < html.indexOf('breeding-litter-runtime-v1.8.3.js'));
  assert.match(source,/integrity\.validateMutation\(snapshot, stateNow\(\)\)/);
  assert.match(source,/restoreState\(snapshot\)/);
});

test('historic Feline and Guinea Pig aliases preserve same-species parentage',()=>{
 const before={animals:[
  {id:'tom',species:'Feline'},{id:'queen',species:'Cat'},
  {id:'boar',species:'Guinea Pig'},{id:'sow',species:'Cavies'},
  {id:'rabbit',species:'Rabbit'}
 ],breedings:[],litters:[]};
 const after=structuredClone(before);
 after.animals.push({id:'kitten',species:'Cats',sireId:'tom',damId:'queen'});
 after.animals.push({id:'pup',species:'Cavy',sireId:'boar',damId:'sow'});
 assert.equal(contract.validateMutation(before,after).ok,true);
 after.animals.find(a=>a.id==='pup').sireId='rabbit';
 assert.ok(contract.validateMutation(before,after).errors.some(e=>e.code==='cross-species-parent'));
});

test("dependent animal, breeding and litter edges are checked when the parent changes",()=>{
 const before=base();
 before.animals.push({id:"kit",species:"Rabbit",sireId:"buck",damId:"doe"});
 before.breedings.push({id:"b",maleId:"buck",femaleId:"doe"});
 before.litters.push({id:"l",breedingId:"b",sireId:"buck",damId:"doe"});
 const after=structuredClone(before);
 after.animals[0].species="Cat";
 let issues=contract.validateMutation(before,after).errors;
 for(const collection of ["animals","breedings","litters"])assert.ok(issues.some(i=>i.collection===collection));
 after.animals[0].species="Rabbit";
 after.animals[0].sex="Female";
 issues=contract.validateMutation(before,after).errors;
 for(const collection of ["animals","breedings","litters"])assert.ok(issues.some(i=>i.collection===collection&&i.code==="parent-sex-conflict"));
});
test("historical defects stay repairable and do not block unrelated edits",()=>{
 const before=base();
 before.animals.push({id:"old",species:"Rabbit",sireId:"dog",name:"Old"});
 const after=structuredClone(before);
 after.animals[3].name="New name";
 assert.equal(contract.validateMutation(before,after).ok,true);
 after.animals[3].sireId="buck";
 assert.equal(contract.validateMutation(before,after).ok,true);
});
test("detects identical duplicates, circular imports and previously unresolved edges",()=>{
 const before=base();
 const duplicate=structuredClone(before);
 duplicate.animals.push(structuredClone(duplicate.animals[0]));
 assert.ok(contract.validateMutation(before,duplicate).errors.some(i=>i.code==="duplicate-id"));
 before.animals.push({id:"kit",species:"Rabbit",sireId:"missing"});
 const after=structuredClone(before);
 after.animals.push({id:"missing",species:"Rabbit",sireId:"kit"});
 assert.ok(contract.validateMutation(before,after).errors.some(i=>i.code==="ancestry-cycle"));
 const prior=structuredClone(after), unrelated=structuredClone(after);
 unrelated.animals[0].name="Buck";
 assert.equal(contract.validateMutation(prior,unrelated).ok,true);
});
test("rejects cross-account parentage and edits to linked breeding ancestry",()=>{
 const before=base();
 before.animals[0].ownerId="one";before.animals[1].ownerId="one";
 before.animals.push({id:"kit",species:"Rabbit",ownerId:"one",sireId:"buck",damId:"doe"});
 before.animals.push({id:"buck2",species:"Rabbit",sex:"Male",ownerId:"one"});
 before.breedings.push({id:"b",maleId:"buck",femaleId:"doe"});
 before.litters.push({id:"l",breedingId:"b",sireId:"buck",damId:"doe"});
 const after=structuredClone(before);
 after.animals[0].ownerId="two";after.breedings[0].maleId="buck2";
 const issues=contract.validateMutation(before,after).errors;
 assert.ok(issues.some(i=>i.code==="cross-account-parent"));
 assert.ok(issues.some(i=>i.code==="litter-parentage-mismatch"));
});
test("animal create/edit uses shared guard before mutating canonical state",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../animal-profile-runtime-v1.8.3.js"),"utf8");
 assert.match(source,/integrity\?\.validateMutation\?\.\(liveState, \{ \.\.\.liveState, animals: nextAnimals \}\)/);
 assert.equal((source.match(/!checkSharedIntegrity\(nextAnimals\)/g)||[]).length,2);
});
