const test=require('node:test');const assert=require('node:assert/strict');
const {createSigningService}=require('../lib/electronic-signature-service.cjs');
const {prepareTemplate,prepareRequest}=require('../lib/electronic-signature-template.cjs');
function fixture(){
 const bytes=Buffer.from('%PDF-source');
 const template=prepareTemplate({ownerId:'o',title:'Policy',bytes,pageCount:1,fields:[{id:'sig',kind:'signature',required:true,page:0,x:0,y:0,width:.5,height:.1}]});
 const {record,token}=prepareRequest({ownerId:'o',template,documentBytes:bytes,signerEmail:'buyer@example.com',consentVersion:'1',now:500,expiresAt:2000});
 const hash=record.tokenHash;
 let accepted=0;
 const store={getRequestByTokenHash:async(id,h)=>id===record.id&&h===hash?record:null,acceptAtomically:async()=>++accepted===1};
 const service=createSigningService({store,documents:{readRequestSource:async()=>bytes},identity:{verifiedSigner:async(session)=>session==='verified'?record.signerEmail:null},clock:()=>1000});
 return {service,input:{id:record.id,token,verificationSession:'verified',values:{sig:'Buyer'},consent:true},count:()=>accepted};
}
test('concurrent submissions rely on atomic adapter and only one succeeds',async()=>{const f=fixture();const results=await Promise.allSettled([f.service.submit(f.input),f.service.submit(f.input)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);});
test('unverified identity and invalid token never reach persistence',async()=>{const f=fixture();await assert.rejects(f.service.submit({...f.input,verificationSession:'invalid'}));await assert.rejects(f.service.submit({...f.input,token:'bad'}));assert.equal(f.count(),0);});
