const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const cat=require('../feline-identity-v2.0.3.js');
test('cat identity validates unverified registry and never uses another species',()=>{
 const x=cat.validate({registeredName:'Queen',registry:'TICA',registrationNumber:'123',coatColor:'Blue',pattern:'Solid'});
 assert.equal(x.valid,true);assert.equal(x.value.verification,'breeder-entered-unverified');
 assert.equal(cat.validate({registry:'TICA'}).valid,false);
 assert.equal(cat.isCat({species:'Dog'}),false);
});
test('feline pedigree preserves uncertain external ancestors and cycle or duplicate warnings',()=>{
 const a={id:'kit',species:'Cat',sireId:'s',damId:'external'},s={id:'s',species:'Cat',sireId:'kit'};
 const rows=cat.pedigree(a,[a,s]).rows;
 assert.ok(rows.some(x=>x.status==='external-unresolved'));
 assert.ok(rows.some(x=>x.status==='cycle-review'));
 const dup=cat.pedigree(a,[a,{id:'s',species:'Cat'},{id:'s',species:'Cat'}]).rows;
 assert.ok(dup.some(x=>x.status==='duplicate-id-review'));
});
test('cat editor is isolated and wired before animal-profile runtime',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 const profile=fs.readFileSync(path.join(__dirname,'../animal-profile-runtime-v1.8.3.js'),'utf8');
 assert.ok(html.indexOf('feline-identity-v2.0.3.js')<html.indexOf('animal-profile-runtime-v1.8.3.js'));
 assert.match(profile,/FelineIdentity203\.readEditor/);
 assert.match(profile,/delete nextAnimal\.feline/);
});

test('Cat identity editor retains breeder-entered health history and requires actual dated evidence',()=>{
 const data={healthTests:[{name:'Cardiac screening',date:'2026-11-15',reference:'document-42',result:'normal',provider:'Vet'}]};
 const result=cat.validate(data);
 assert.equal(result.valid,true);
 assert.equal(result.value.healthTests[0].result,'normal');
 assert.equal(result.value.healthTests[0].status,'breeder-entered-unverified');
 assert.equal(cat.validate({healthTests:[{...data.healthTests[0],date:'2026-02-30'}]}).valid,false);
 assert.equal(cat.validate({healthTests:[{...data.healthTests[0],reference:''}]}).valid,false);
 const html=cat.editorHtml({species:'Cat',feline:data});
 assert.match(html,/data-feline-health-row/);
 assert.match(html,/data-feline-health-add/);
 assert.match(html,/document-42/);
 const formSource=fs.readFileSync(path.join(__dirname,'../feline-identity-v2.0.3.js'),'utf8');
 assert.match(formSource,/data-feline-health-field/);
 assert.match(formSource,/value\.healthTests=\[\.\.\.panel\.querySelectorAll/);
});

test('Cat animal detail reaches existing pedigree print workflow',()=>{
 const profile=fs.readFileSync(path.join(__dirname,'../animal-profile-runtime-v1.8.3.js'),'utf8');
 assert.match(profile,/detail-print-feline/);
 assert.match(profile,/HerdHarborFelineIdentity203\?\.isCat\(animal\)/);
 assert.match(profile,/\$\("#detail-print-feline"\)\?\.addEventListener\("click", \(\) => deps\.openPrintPedigreeForm\(id\)\)/);
});

test("Cat adapter uses shared parentage review and preserves four ancestor generations",()=>{
 const a={id:"a",species:"Cat",sireId:"s",paternityStatus:"unresolved-multiple-sires"};
 const s={id:"s",species:"Feline",sex:"Male"};
 const result=cat.pedigree(a,[a,s]);
 assert.equal(result.rows[0].status,"parentage-review");
 assert.equal(result.rows[0].issue,"uncertain-sire");
 assert.equal(result.requiresReview,true);
 delete a.paternityStatus;
 s.sireId="g";
 const g={id:"g",species:"Cat",sireId:"gg"},gg={id:"gg",species:"Cat",sireId:"ggg"},ggg={id:"ggg",species:"Cat"};
 const rows=cat.pedigree(a,[a,s,g,gg,ggg]).rows;
 assert.equal(rows[3].depth,4);
 assert.equal(rows[3].id,"ggg");
});
