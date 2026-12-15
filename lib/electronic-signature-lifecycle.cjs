'use strict';
const {digest,verifyToken,validateFields,validateSubmission}=require('./electronic-signature-core.cjs');
function canonical(v){
 if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v&&typeof v==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(v)))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 throw Error('Unsupported audit value');
}
function appendEvent(events,event){
 const previous=events.length?events[events.length-1].hash:null;
 const record={sequence:events.length+1,previous,event};
 return {...record,hash:digest(canonical(record))};
}
function verifyAudit(events){
 try{return events.every((e,i)=>e.hash===appendEvent(events.slice(0,i),e.event).hash&&e.sequence===i+1&&e.previous===(i?events[i-1].hash:null));}catch{return false;}
}
// Bind all render inputs to the immutable issued request, not just the source PDF.
function verifyIssuedRequest(record){
 if(!record||!Array.isArray(record.events)||!record.events.length||!verifyAudit(record.events))throw Error('Audit integrity failure');
 const issued=record.events[0].event;
 if(issued.type!=='request_created'||issued.requestId!==record.id||issued.ownerId!==record.ownerId||
    issued.templateId!==record.templateId||issued.templateRevision!==record.templateRevision||
    issued.documentHash!==record.documentHash||issued.signerEmail!==record.signerEmail||
    issued.consentVersion!==record.consentVersion||issued.expiresAt!==record.expiresAt||
    issued.pageCount!==record.pageCount)throw Error('Issued request integrity failure');
 validateFields(record.fields,record.pageCount);
 if(issued.layoutHash!==digest(canonical(record.fields))||
    !record.context||issued.contextHash!==record.context.snapshotHash||
    issued.contextHash!==digest(canonical(record.context.snapshot)))throw Error('Issued layout or context integrity failure');
 return issued;
}
// Pure domain transition. Caller must load trusted records and persist using atomic CAS.
// verifiedEmail must come from a server-side verification session, never request input.
function acceptSignature(record,{token,verifiedEmail,values,consent,documentBytes},now){
 if(!Number.isFinite(now)||record.status!=='sent'||!Number.isFinite(record.expiresAt)||now>=record.expiresAt||!verifyToken(token,record.tokenHash))throw Error('Signing unavailable');
 if(typeof verifiedEmail!=='string'||verifiedEmail!==record.signerEmail)throw Error('Identity not verified');
 if(digest(documentBytes)!==record.documentHash)throw Error('Document integrity failure');
 verifyIssuedRequest(record);
 validateSubmission(record.fields,values,consent);
 const event=appendEvent(record.events,{type:'signature_accepted',at:new Date(now).toISOString(),signer:verifiedEmail,documentHash:record.documentHash,submissionHash:digest(canonical(values)),consentVersion:record.consentVersion});
 return {...record,status:'accepted',tokenHash:null,values:JSON.parse(canonical(values)),events:[...record.events,event]};
}
module.exports={canonical,appendEvent,verifyAudit,verifyIssuedRequest,acceptSignature};
