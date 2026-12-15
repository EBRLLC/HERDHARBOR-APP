const test=require('node:test');const assert=require('node:assert/strict');
const {createFinalizer}=require('../lib/electronic-signature-finalization.cjs');
const {digest}=require('../lib/electronic-signature-core.cjs');
const {appendEvent,canonical}=require('../lib/electronic-signature-lifecycle.cjs');
function fixture(){
 const source=Buffer.from('%PDF-source'),values={sig:'Buyer'};
 const record={id:'r',ownerId:'o',status:'accepted',documentHash:digest(source),values,events:[appendEvent([],{type:'signature_accepted',submissionHash:digest(canonical(values))})]};
 let artifact,completed,fail=false;
 const finalize=createFinalizer({store:{getAcceptedRequest:async()=>record,completeAtomically:async args=>{if(fail)return false;completed=args;record.status='completed';return true;}},documents:{readRequestSource:async()=>source,putImmutable:async(path,bytes)=>artifact??=bytes},renderer:{render:async()=>Buffer.from('%PDF-completed')},clock:()=>1000});
 return {record,finalize,completed:()=>completed,fail:v=>fail=v};
}
test('finalization queues both recipients and repeat is safe',async()=>{const f=fixture();const r=await f.finalize('r');assert.equal(r.status,'completed');assert.deepEqual(f.completed().emailJobs,['email_owner','email_signer']);assert.equal((await f.finalize('r')).status,'completed');});
test('modified submission is rejected',async()=>{const f=fixture();f.record.values.sig='Other';await assert.rejects(f.finalize('r'),/integrity/);assert.equal(f.completed(),undefined);});
test('failed completion can retry without requiring another signature',async()=>{const f=fixture();f.fail(true);await assert.rejects(f.finalize('r'));f.fail(false);assert.equal((await f.finalize('r')).status,'completed');});
