const test=require('node:test');const assert=require('node:assert/strict');
const {createFinalizer}=require('../lib/electronic-signature-finalization.cjs');
const {prepareTemplate,prepareRequest}=require('../lib/electronic-signature-template.cjs');
const {acceptSignature}=require('../lib/electronic-signature-lifecycle.cjs');
function fixture(){
 const source=Buffer.from('%PDF-source'),values={sig:'Buyer'};
 const template=prepareTemplate({ownerId:'o',title:'Policy',bytes:source,pageCount:1,fields:[{id:'sig',kind:'signature',required:true,page:0,x:0,y:0,width:.5,height:.1}]});
 const {record:issued,token}=prepareRequest({ownerId:'o',template,documentBytes:source,signerEmail:'buyer@example.com',consentVersion:'1',now:500,expiresAt:2000});
 const record=acceptSignature(issued,{token,verifiedEmail:issued.signerEmail,values,consent:true,documentBytes:source},800);
 let artifact,completed,fail=false;
 const finalize=createFinalizer({store:{getAcceptedRequest:async id=>id===record.id?record:null,completeAtomically:async args=>{if(fail)return false;completed=args;record.status='completed';return true;}},documents:{readRequestSource:async()=>source,putImmutable:async(path,bytes)=>artifact??=bytes},renderer:{render:async()=>Buffer.from('%PDF-completed')},clock:()=>1000});
 return {record,finalize:()=>finalize(record.id),completed:()=>completed,fail:v=>fail=v};
}
test('finalization queues both recipients and repeat is safe',async()=>{const f=fixture();const r=await f.finalize('r');assert.equal(r.status,'completed');assert.deepEqual(f.completed().emailJobs,['email_owner','email_signer']);assert.equal((await f.finalize('r')).status,'completed');});
test('modified submission is rejected',async()=>{const f=fixture();f.record.values.sig='Other';await assert.rejects(f.finalize('r'),/integrity/);assert.equal(f.completed(),undefined);});
test('failed completion can retry without requiring another signature',async()=>{const f=fixture();f.fail(true);await assert.rejects(f.finalize('r'));f.fail(false);assert.equal((await f.finalize('r')).status,'completed');});

test('finalization rejects a modified issued layout or context',async()=>{for(const mutate of [r=>r.fields[0].x=.1,r=>r.context.snapshot.fields.customerName='changed']){const f=fixture();mutate(f.record);await assert.rejects(f.finalize(),/integrity/);assert.equal(f.completed(),undefined);}});
