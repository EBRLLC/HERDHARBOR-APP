'use strict';
const {digest}=require('./electronic-signature-core.cjs');
const {verifyIssuedRequest,appendEvent,canonical}=require('./electronic-signature-lifecycle.cjs');
// Trusted worker adapters: storage must support immutable put-if-absent;
// completion must atomically compare state, append audit and enqueue both emails.
function createFinalizer({store,documents,renderer,clock=Date.now}){
 return async function finalize(id){
 const record=await store.getAcceptedRequest(id);
 if(!record)throw Error('Request unavailable');
 if(record.status==='completed')return {id,status:'completed'};
 if(record.status!=='accepted')throw Error('Invalid finalization state');
 verifyIssuedRequest(record);
 const source=await documents.readRequestSource(record);
 if(digest(source)!==record.documentHash)throw Error('Source integrity failure');
 const acceptances=record.events.filter(entry=>entry.event.type==='signature_accepted');
 const accepted=acceptances[0]?.event;
 if(acceptances.length!==1||accepted.signer!==record.signerEmail||accepted.documentHash!==record.documentHash||accepted.consentVersion!==record.consentVersion||accepted.submissionHash!==digest(canonical(record.values)))throw Error('Submission integrity failure');
 const rendered=await renderer.render({source,fields:record.fields,values:record.values,context:record.context,events:record.events});
 if(!Buffer.isBuffer(rendered)||rendered.subarray(0,5).toString()!=='%PDF-'||rendered.length>40*1024*1024)throw Error('Invalid rendered PDF');
 const path=record.ownerId+'/'+record.id+'/completed.pdf';
 // First successful writer wins; retries use the persisted artifact, not newly rendered bytes.
 const stored=await documents.putImmutable(path,rendered);
 if(!Buffer.isBuffer(stored)||stored.length>40*1024*1024||stored.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid stored PDF');
 const finalHash=digest(stored);
 const event=appendEvent(record.events,{type:'document_finalized',at:new Date(clock()).toISOString(),finalHash});
 const result=await store.completeAtomically({id,expectedAuditHash:record.events.at(-1).hash,path,finalHash,event,emailJobs:['email_owner','email_signer']});
 if(!result)throw Error('Finalization conflict; retry');
 return {id,status:'completed',finalHash};
 };
}
module.exports={createFinalizer};
