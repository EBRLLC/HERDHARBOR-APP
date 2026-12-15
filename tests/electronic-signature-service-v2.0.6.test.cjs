const test=require('node:test');const assert=require('node:assert/strict');
const {createSigningService}=require('../lib/electronic-signature-service.cjs');
const {issueToken,digest}=require('../lib/electronic-signature-core.cjs');
function fixture(){
 const {token,hash}=issueToken(),bytes=Buffer.from('source');
 const record={id:'r',status:'sent',expiresAt:2000,tokenHash:hash,signerEmail:'buyer@example.com',documentHash:digest(bytes),consentVersion:'1',fields:[{id:'sig',kind:'signature',required:true}],events:[]};
 let accepted=0;
 const store={getRequestByTokenHash:async(id,h)=>id===record.id&&h===hash?record:null,acceptAtomically:async()=>++accepted===1};
 const service=createSigningService({store,documents:{readRequestSource:async()=>bytes},identity:{verifiedSigner:async(session)=>session==='verified'?record.signerEmail:null},clock:()=>1000});
 return {service,input:{id:'r',token,verificationSession:'verified',values:{sig:'Buyer'},consent:true},count:()=>accepted};
}
test('concurrent submissions rely on atomic adapter and only one succeeds',async()=>{const f=fixture();const results=await Promise.allSettled([f.service.submit(f.input),f.service.submit(f.input)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);});
test('unverified identity and invalid token never reach persistence',async()=>{const f=fixture();await assert.rejects(f.service.submit({...f.input,verificationSession:'invalid'}));await assert.rejects(f.service.submit({...f.input,token:'bad'}));assert.equal(f.count(),0);});
