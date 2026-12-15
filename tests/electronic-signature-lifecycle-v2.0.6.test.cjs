const test=require('node:test');
const assert=require('node:assert/strict');
const {issueToken,digest}=require('../lib/electronic-signature-core.cjs');
const {acceptSignature,appendEvent,verifyAudit}=require('../lib/electronic-signature-lifecycle.cjs');
function fixture(){
 const {token,hash}=issueToken(),documentBytes=Buffer.from('test document');
 const record={status:'sent',expiresAt:2000,tokenHash:hash,signerEmail:'customer@example.com',documentHash:digest(documentBytes),consentVersion:'1',fields:[{id:'sig',kind:'signature',required:true}],events:[appendEvent([],{type:'sent'})]};
 return {record,input:{token,verifiedEmail:record.signerEmail,values:{sig:'Customer'},consent:true,documentBytes}};
}
test('acceptance consumes token and preserves original record',()=>{const {record,input}=fixture();const next=acceptSignature(record,input,1000);assert.equal(next.status,'accepted');assert.equal(next.tokenHash,null);assert.equal(record.status,'sent');assert.ok(verifyAudit(next.events));assert.throws(()=>acceptSignature(next,input,1000));});
test('expired, wrong identity, altered document and absent consent fail closed',()=>{const {record,input}=fixture();assert.throws(()=>acceptSignature(record,input,2000));assert.throws(()=>acceptSignature(record,{...input,verifiedEmail:'other@example.com'},1000));assert.throws(()=>acceptSignature(record,{...input,documentBytes:Buffer.from('altered')},1000));assert.throws(()=>acceptSignature(record,{...input,consent:false},1000));});
test('audit mutation detected',()=>{const {record,input}=fixture();record.events[0].event.type='changed';assert.equal(verifyAudit(record.events),false);assert.throws(()=>acceptSignature(record,input,1000));});
