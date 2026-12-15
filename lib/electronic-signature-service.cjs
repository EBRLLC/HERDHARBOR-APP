'use strict';
const {prepareRequest}=require('./electronic-signature-template.cjs');
const {acceptSignature}=require('./electronic-signature-lifecycle.cjs');
const {digest,verifyToken}=require('./electronic-signature-core.cjs');
// Dependencies are trusted server adapters, not browser-provided objects.
function createSigningService({store,documents,identity,clock=Date.now}){
 async function send(actor,command){
  const ownerId=await identity.requireOwner(actor);
  const template=await store.getTemplate(ownerId,command.templateId);
  if(!template||template.ownerId!==ownerId)throw Error('Template unavailable');
  const documentBytes=await documents.readTemplate(template);
  const records=await store.loadContext(ownerId,command.links||{});
  const {record,token}=prepareRequest({ownerId,template,documentBytes,records,signerEmail:command.signerEmail,consentVersion:await store.currentConsentVersion(),now:clock(),expiresAt:command.expiresAt});
  // Adapter must persist immutable source and request plus invitation job atomically
  // (or stage source first and clean orphaned objects). Never log raw token.
  await store.createRequestWithInvitation(record,documentBytes,token);
  return {id:record.id,status:record.status};
 }
 async function submit({id,token,verificationSession,values,consent}){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('Signing unavailable');
  const record=await store.getRequestByTokenHash(id,digest(token));
  if(!record||record.status!=='sent'||clock()>=record.expiresAt||!verifyToken(token,record.tokenHash))throw Error('Signing unavailable');
  const verifiedEmail=await identity.verifiedSigner(verificationSession,id,record.signerEmail);
  const documentBytes=await documents.readRequestSource(record);
  const accepted=acceptSignature(record,{token,verifiedEmail,values,consent,documentBytes},clock());
  // Compare-and-set must recheck expiry using database clock and enqueue finalization
  // in the same transaction. Losing a race must not create a second signature.
  if(!await store.acceptAtomically({before:record,after:accepted}))throw Error('Signing unavailable');
  return {id,status:'accepted'};
 }
 return {send,submit};
}
module.exports={createSigningService};
