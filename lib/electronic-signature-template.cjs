'use strict';
const {randomUUID}=require('node:crypto');
const {digest,issueToken,validateFields}=require('./electronic-signature-core.cjs');
const {canonical,appendEvent}=require('./electronic-signature-lifecycle.cjs');
const {createContext}=require('./electronic-signature-context.cjs');
function prepareTemplate({ownerId,title,bytes,pageCount,fields,revision=1}){
 if(typeof ownerId!=='string'||!ownerId||typeof title!=='string'||!title.trim()||title.length>200)throw Error('Invalid template identity');
 if(!Buffer.isBuffer(bytes)||bytes.length>20*1024*1024||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid PDF upload');
 if(!Number.isSafeInteger(revision)||revision<1||pageCount>200)throw Error('Invalid revision or page count');
 validateFields(fields,pageCount);
 const layout=JSON.parse(canonical(fields));
 return {id:randomUUID(),ownerId,title:title.trim(),revision,pageCount,fields:layout,documentHash:digest(bytes),layoutHash:digest(canonical(layout))};
}
// PDF parsing and malware screening must precede this call; header checks alone are insufficient.
function prepareRequest({ownerId,template,documentBytes,signerEmail,records,consentVersion,now,expiresAt}){
 if(!template||template.ownerId!==ownerId||digest(documentBytes)!==template.documentHash||digest(canonical(template.fields))!==template.layoutHash)throw Error('Template integrity failure');
 validateFields(template.fields,template.pageCount);
 if(typeof signerEmail!=='string'||signerEmail.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signerEmail)||typeof consentVersion!=='string'||!consentVersion.trim())throw Error('Invalid signing identity or consent version');
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>30*86400000)throw Error('Invalid expiry');
 const context=createContext(ownerId,records);
 if(context.snapshot.fields.customerEmail&&context.snapshot.fields.customerEmail.trim().toLowerCase()!==signerEmail.trim().toLowerCase())throw Error('Customer email mismatch');
 const {token,hash}=issueToken();
 const id=randomUUID();
 const record={id,ownerId,templateId:template.id,templateRevision:template.revision,pageCount:template.pageCount,status:'sent',signerEmail:signerEmail.trim().toLowerCase(),documentHash:template.documentHash,fields:JSON.parse(canonical(template.fields)),context,consentVersion,expiresAt,tokenHash:hash,events:[appendEvent([],{type:'request_created',at:new Date(now).toISOString(),requestId:id,ownerId,templateId:template.id,templateRevision:template.revision,pageCount:template.pageCount,signerEmail:signerEmail.trim().toLowerCase(),consentVersion,expiresAt,documentHash:template.documentHash,layoutHash:template.layoutHash,contextHash:context.snapshotHash})]};
 return {record,token};
}
module.exports={prepareTemplate,prepareRequest};
