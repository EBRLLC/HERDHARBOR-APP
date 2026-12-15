const test=require('node:test');
const assert=require('node:assert/strict');
const {prepareTemplate,prepareRequest}=require('../lib/electronic-signature-template.cjs');
const {acceptSignature,appendEvent,verifyAudit}=require('../lib/electronic-signature-lifecycle.cjs');
function fixture(){
 const documentBytes=Buffer.from('%PDF-test document');
 const template=prepareTemplate({ownerId:'o',title:'Policy',bytes:documentBytes,pageCount:1,fields:[{id:'sig',kind:'signature',required:true,page:0,x:0,y:0,width:.5,height:.1}]});
 const {record,token}=prepareRequest({ownerId:'o',template,documentBytes,signerEmail:'customer@example.com',consentVersion:'1',now:500,expiresAt:2000});
 return {record,input:{token,verifiedEmail:record.signerEmail,values:{sig:'Customer'},consent:true,documentBytes}};
}
test('acceptance consumes token and preserves original record',()=>{const {record,input}=fixture();const next=acceptSignature(record,input,1000);assert.equal(next.status,'accepted');assert.equal(next.tokenHash,null);assert.equal(record.status,'sent');assert.ok(verifyAudit(next.events));assert.throws(()=>acceptSignature(next,input,1000));});
test('expired, wrong identity, altered document and absent consent fail closed',()=>{const {record,input}=fixture();assert.throws(()=>acceptSignature(record,input,2000));assert.throws(()=>acceptSignature(record,{...input,verifiedEmail:'other@example.com'},1000));assert.throws(()=>acceptSignature(record,{...input,documentBytes:Buffer.from('altered')},1000));assert.throws(()=>acceptSignature(record,{...input,consent:false},1000));});
test('audit mutation detected',()=>{const {record,input}=fixture();record.events[0].event.type='changed';assert.equal(verifyAudit(record.events),false);assert.throws(()=>acceptSignature(record,input,1000));});

test('issued layout, context, signer and consent mutations fail closed',()=>{for(const mutate of [r=>r.fields[0].x=.1,r=>r.context.snapshot.fields.customerName='changed',r=>r.consentVersion='2',r=>r.signerEmail='other@example.com',r=>r.expiresAt=3000,r=>r.templateRevision=2,r=>r.events=[]]){const {record,input}=fixture();mutate(record);assert.throws(()=>acceptSignature(record,input,1000));}});
