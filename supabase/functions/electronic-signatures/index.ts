import { createClient } from "npm:@supabase/supabase-js@2.111.0";
import { Buffer } from "node:buffer";
import core from "../_shared/electronic-signature-core.cjs";
import { inspectPdf, renderSignedPdf, renderAuditCertificate, MAX_UPLOAD } from "../_shared/signing-pdf.mjs";
import { CONSENT_VERSION, CONSENT_TEXT, CONTEXT_FIELDS, buildContext, normalizeEmail, createSecrets, signingUrl } from "../_shared/signing-runtime.mjs";

const { digest, canonical, issueToken, verifyToken, validateFields, validateSubmission, resolveSubmission, prefillValues }=core;
const BUCKET="herdharbor-signing", MAX_BODY=12*1024*1024;
const env=(key:string)=>Deno.env.get(key)||"";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type AnyRecord=Record<string,any>;
class ClientError extends Error{status:number;constructor(message:string,status=400){super(message);this.status=status;}}
const fail=(message:string,status=400):never=>{throw new ClientError(message,status);};
const id=(value:unknown)=>typeof value==="string"&&UUID.test(value)?value:fail("Invalid document identifier");
const text=(value:unknown,max:number,required=false)=>{if(value==null&&!required)return "";if(typeof value!=="string"||value.length>max||required&&!value.trim())return fail("Invalid document information");return value.trim();};
const safeToken=(value:unknown)=>typeof value==="string"&&/^[A-Za-z0-9_-]{43}$/.test(value)?value:fail("Signing link is unavailable",404);
const client=()=>createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
type Admin=ReturnType<typeof client>;
function data(result:any):any{if(result.error)throw new Error("Storage or database operation failed");return result.data;}
function userData(result:any,message:string):any{if(result.error)fail(message);return result.data;}
function domain(fn:()=>any,message="Invalid document information"):any{try{return fn();}catch(e){return fail(e instanceof Error?e.message:message);}}
async function domainAsync(fn:()=>Promise<any>,message:string):Promise<any>{try{return await fn();}catch{return fail(message);}}
function allowedOrigin(request:Request){
 const origin=request.headers.get("origin");
 if(!origin)return null;
 const allowed=(env("HH_SIGNING_ORIGINS")||"https://herdharbor.com,https://www.herdharbor.com,https://app.herdharbor.com").split(",").map(s=>s.trim());
 return allowed.includes(origin)?origin:null;
}
function headers(origin:string|null){const h:Record<string,string>={"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Vary":"Origin","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-signing-worker-key","Access-Control-Allow-Methods":"POST, OPTIONS"};if(origin)h["Access-Control-Allow-Origin"]=origin;return h;}
async function readBody(request:Request):Promise<AnyRecord>{
 if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return fail("JSON request required",415);
 if(Number(request.headers.get("content-length")||0)>MAX_BODY)return fail("Request too large",413);
 const reader=request.body?.getReader();if(!reader)return fail("Request body required");
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();return fail("Request too large",413);}chunks.push(value);}}finally{reader.releaseLock();}
 let parsed;try{parsed=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{return fail("Invalid JSON");}
 if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return fail("Invalid request");
 return parsed;
}
async function owner(admin:Admin,request:Request){
 const bearer=request.headers.get("authorization")||"";
 if(!bearer.startsWith("Bearer "))return fail("Sign in first",401);
 const result=await admin.auth.getUser(bearer.slice(7));
 const u=result.data.user;
 if(result.error||!u?.id||!u.email_confirmed_at||u.is_anonymous)return fail("Verified account required",401);
 const access=data(await admin.from("account_access").select("account_status").eq("user_id",u.id).maybeSingle());
 if(!access||access.account_status!=="active")return fail("Account access unavailable",403);
 return u;
}
async function requestRow(admin:Admin,requestId:string,ownerId?:string){
 let q=admin.from("hh_signing_requests").select("*").eq("id",requestId);
 if(ownerId)q=q.eq("owner_id",ownerId);
 const r=data(await q.maybeSingle());if(!r)return fail("Document unavailable",404);return r;
}
async function revision(admin:Admin,revisionId:string,ownerId:string){
 const r=data(await admin.from("hh_signing_revisions").select("*").eq("id",revisionId).eq("owner_id",ownerId).maybeSingle());
 if(!r)return fail("Template unavailable",404);return r;
}
async function template(admin:Admin,templateId:string,ownerId:string){
 const r=data(await admin.from("hh_signing_templates").select("*").eq("id",templateId).eq("owner_id",ownerId).maybeSingle());
 if(!r)return fail("Template unavailable",404);return r;
}
async function download(admin:Admin,path:string){
 const blob=data(await admin.storage.from(BUCKET).download(path));
 return new Uint8Array(await blob.arrayBuffer());
}
async function source(admin:Admin,rev:AnyRecord){
 const bytes=await download(admin,rev.source_path);
 if(digest(bytes)!==rev.source_hash||digest(canonical(rev.fields))!==rev.layout_hash)throw Error("Source integrity failure");
 validateFields(rev.fields,rev.page_count);
 return bytes;
}
async function url(admin:Admin,path:string,seconds=300){
 const signed=data(await admin.storage.from(BUCKET).createSignedUrl(path,seconds));
 if(!signed?.signedUrl)throw Error("Download unavailable");return signed.signedUrl;
}
async function immutableUpload(admin:Admin,path:string,bytes:Uint8Array){
 const result=await admin.storage.from(BUCKET).upload(path,bytes,{contentType:"application/pdf",upsert:false});
 if(result.error){
  // An ambiguous response may have stored the object. Never overwrite it.
  const stored=await download(admin,path);
  if(digest(stored)!==digest(bytes))throw Error("Immutable object conflict");
 }
}
async function saveTemplate(admin:Admin,ownerId:string,body:AnyRecord,bytes:Uint8Array){
 const existing=body.templateId?id(body.templateId):null;
 const templateId=existing||crypto.randomUUID(),revisionId=crypto.randomUUID();
 if(existing){const t=await template(admin,existing,ownerId);if(t.archived_at)return fail("Archived template");}
 const title=text(body.title,200,true),description=text(body.description,2000),category=text(body.category||"general",80,true);
 const inspected=await domainAsync(()=>inspectPdf(bytes),"Unsupported, malformed or interactive PDF. Export a flattened PDF and try again.");
 const fields=body.fields;
 domain(()=>{validateFields(fields,inspected.pages.length);for(const f of fields)if(f.source&&!CONTEXT_FIELDS.has(f.source))throw Error("Unknown prefill source");});
 const path=ownerId+"/templates/"+templateId+"/"+revisionId+".pdf";
 await immutableUpload(admin,path,bytes);
 const saved=await admin.rpc("hh_signing_save_template",{p_owner:ownerId,p_template:templateId,p_revision:revisionId,p_title:title,p_description:description,p_category:category,p_source_hash:digest(bytes),p_layout_hash:digest(canonical(fields)),p_pages:inspected.pages.length,p_fields:fields,p_new:!existing});
 if(saved.error){
  // Check for a committed revision before removing an upload. Failed/ambiguous
  // lookups intentionally leave a private orphan for maintenance cleanup.
  const found=await admin.from("hh_signing_revisions").select("id").eq("id",revisionId).eq("owner_id",ownerId).maybeSingle();
  if(!found.error&&!found.data)await admin.storage.from(BUCKET).remove([path]);
  if(found.error||!found.data)throw Error("Template save failed");
 }
 return {templateId,revisionId,pages:inspected.pages};
}
function uploadBytes(value:unknown){
 if(typeof value!=="string"||value.length>Math.ceil(MAX_UPLOAD/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))return fail("Invalid or oversized PDF",413);
 const bytes=Buffer.from(value,"base64");
 if(bytes.length>MAX_UPLOAD||bytes.toString("base64")!==value)return fail("Invalid or oversized PDF",413);
 return bytes;
}
function publicFields(rev:AnyRecord){return rev.fields.map((f:AnyRecord)=>({id:f.id,kind:f.kind,label:f.label||f.id,page:f.page,x:f.x,y:f.y,width:f.width,height:f.height,required:f.required,readOnly:f.readOnly===true}));}
async function verifyLive(admin:Admin,requestId:string,token:string,sessionToken?:string){
 const r=await requestRow(admin,requestId);
 if(r.status!=="sent"||Date.parse(r.expires_at)<=Date.now()||!verifyToken(token,r.token_hash))return fail("Signing link is expired or unavailable",404);
 if(sessionToken){
  const c=data(await admin.from("hh_signing_challenges").select("session_hash,session_expires_at,verified_at").eq("request_id",r.id).maybeSingle());
  if(!c?.verified_at||!c.session_expires_at||Date.parse(c.session_expires_at)<=Date.now()||!verifyToken(sessionToken,c.session_hash))return fail("Verify your email again",403);
 }
 return r;
}
async function ownerAction(admin:Admin,u:any,b:AnyRecord){
 const ownerId=u.id,action=b.action;
 if(action==="list"){
  const offset=Number(b.offset||0);if(!Number.isSafeInteger(offset)||offset<0||offset>10000)return fail("Invalid page");
  let q=admin.from("hh_signing_requests").select("id,revision_id,signer_email,status,created_at,expires_at,accepted_at,completed_at,archived_at,final_hash,context_snapshot").eq("owner_id",ownerId);
  if(b.status==="archived")q=q.not("archived_at","is",null);else{q=q.is("archived_at",null);if(["sent","accepted","completed","cancelled","expired"].includes(b.status))q=q.eq("status",b.status);}
  if(b.search){const search=text(b.search,120);q=q.ilike("signer_email","%"+search.replace(/[%_\\]/g,"")+"%");}
  if(b.saleId||b.customerId||b.animalId){
   const key=b.saleId?"sales":b.customerId?"customers":"animals";
   const rec=userData(await admin.rpc("hh_signing_lookup",{p_owner:ownerId,p_key:key,p_id:text(b.saleId||b.customerId||b.animalId,160,true)}),"Related record unavailable");
   const links=data(await admin.from("hh_signing_links").select("request_id").eq("owner_id",ownerId).eq("namespace","legacy-state").eq("record_id",rec.record_id).limit(1000));
   if(!links.length)return {requests:[],next:false};q=q.in("id",links.map((x:AnyRecord)=>x.request_id));
  }
  const rows=data(await q.order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+20));
  return {requests:rows.slice(0,20).map((r:AnyRecord)=>{const {context_snapshot,...safe}=r;return {...safe,related:context_snapshot?.domain||{}};}),next:rows.length>20};
 }
 if(action==="templates"){
  const offset=Number(b.offset||0);if(!Number.isSafeInteger(offset)||offset<0||offset>10000)return fail("Invalid page");
  const templates=data(await admin.from("hh_signing_templates").select("id,title,description,category,archived_at,created_at").eq("owner_id",ownerId).order("created_at",{ascending:false}).range(offset,offset+20));
  const result=await Promise.all(templates.slice(0,20).map(async(t:AnyRecord)=>({...t,latest:data(await admin.from("hh_signing_revisions").select("id,revision,page_count,created_at").eq("owner_id",ownerId).eq("template_id",t.id).order("revision",{ascending:false}).limit(1).maybeSingle())})));
  return {templates:result,next:templates.length>20};
 }
 if(action==="template_save")return saveTemplate(admin,ownerId,b,uploadBytes(b.pdfBase64));
 if(action==="template_get"||action==="template_duplicate"){
  const rev=await revision(admin,id(b.revisionId),ownerId),t=await template(admin,rev.template_id,ownerId);
  if(action==="template_duplicate")return saveTemplate(admin,ownerId,{title:b.title||t.title+" (copy)",description:t.description,category:t.category,fields:rev.fields},await source(admin,rev));
  return {template:t,revision:{id:rev.id,revision:rev.revision,fields:rev.fields,pageCount:rev.page_count},pdfUrl:await url(admin,rev.source_path)};
 }
 if(action==="template_archive"){
  await template(admin,id(b.templateId),ownerId);
  data(await admin.from("hh_signing_templates").update({archived_at:b.archived===false?null:new Date().toISOString()}).eq("id",b.templateId).eq("owner_id",ownerId));return {ok:true};
 }
 if(action==="send"||action==="preview_context"){
  const signerEmail=domain(()=>normalizeEmail(b.signerEmail));
  const linked=userData(await admin.rpc("hh_signing_load_context",{p_owner:ownerId,p_sale:b.saleId?text(b.saleId,160,true):null,p_customer:b.customerId?text(b.customerId,160,true):null,p_animal:b.animalId?text(b.animalId,160,true):null}),"Sync the related records and confirm the selected customer and animal.");
  const ctx=domain(()=>buildContext(linked,signerEmail,b.animalId||null));
  if(action==="preview_context")return {fields:ctx.snapshot.fields,related:ctx.snapshot.domain,contextHash:ctx.hash};
  const rev=await revision(admin,id(b.revisionId),ownerId);await source(admin,rev);
  const t=await template(admin,rev.template_id,ownerId);if(t.archived_at)return fail("Template is archived");
  const days=Number(b.expiryDays??7);if(!Number.isSafeInteger(days)||days<1||days>30)return fail("Choose expiration from 1 to 30 days");
  if(b.contextHash!==ctx.hash)return fail("Related information changed. Preview the current agreement before sending.");
  domain(()=>prefillValues(rev.fields,ctx.snapshot.fields));
  const requestId=crypto.randomUUID(),issued=issueToken(),secret=createSecrets(env("HH_SIGNING_SECRET"));
  signingUrl(env("HH_SIGNING_PUBLIC_URL"),requestId,issued.token);
  const envelope=secret.seal({token:issued.token},requestId+":invite");
  userData(await admin.rpc("hh_signing_issue",{p_id:requestId,p_owner:ownerId,p_revision:rev.id,p_email:signerEmail,p_token_hash:issued.hash,p_consent_version:CONSENT_VERSION,p_consent_text:CONSENT_TEXT,p_snapshot:ctx.snapshot,p_context_hash:ctx.hash,p_expires:new Date(Date.now()+days*86400000-1000).toISOString(),p_links:ctx.links,p_invite_envelope:envelope}),"Could not issue agreement. Check the template, linked records or invitation rate limit.");
  return {id:requestId,status:"sent",delivery:"queued"};
 }
 if(action==="cancel"){
  const ok=data(await admin.rpc("hh_signing_cancel",{p_id:id(b.id),p_owner:ownerId}));if(!ok)return fail("Only an unsigned active request can be cancelled");return {ok:true};
 }
 if(action==="resend"||action==="reminder"){
  const requestId=id(b.id);await requestRow(admin,requestId,ownerId);
  const nonce=crypto.randomUUID(),kind=action==="resend"?"invite":"reminder",issued=issueToken(),secret=createSecrets(env("HH_SIGNING_SECRET"));
  const key=requestId+":"+kind+":"+nonce;
  const ok=data(await admin.rpc("hh_signing_resend",{p_id:requestId,p_owner:ownerId,p_hash:issued.hash,p_envelope:secret.seal({token:issued.token},key),p_kind:kind,p_nonce:nonce}));
  if(!ok)return fail("Request unavailable or resend cooldown active");return {ok:true,delivery:"queued",previousLinkRevoked:true};
 }
 if(action==="archive"){
  const r=await requestRow(admin,id(b.id),ownerId);
  if(!["completed","expired","cancelled"].includes(r.status))return fail("Only finished requests can be archived");
  data(await admin.from("hh_signing_requests").update({archived_at:b.archived===false?null:new Date().toISOString()}).eq("id",r.id).eq("owner_id",ownerId));return {ok:true};
 }
 if(action==="detail"||action==="download"||action==="audit"){
  const r=await requestRow(admin,id(b.id),ownerId),rev=await revision(admin,r.revision_id,ownerId),t=await template(admin,rev.template_id,ownerId);
  if(action==="download"){if(r.status!=="completed"||!r.final_path)return fail("Completed PDF is not available");return {url:await url(admin,r.final_path),sha256:r.final_hash};}
  const jobs=data(await admin.from("hh_signing_jobs").select("kind,state,attempts,created_at,completed_at,provider_id,last_error").eq("request_id",r.id).order("created_at",{ascending:false}).limit(100));
  if(action==="detail")return {id:r.id,title:t.title,signerEmail:r.signer_email,status:r.status,expiresAt:r.expires_at,completedAt:r.completed_at,related:r.context_snapshot.domain,delivery:jobs,sourceUrl:await url(admin,rev.source_path),archivedAt:r.archived_at};
  const events=data(await admin.from("hh_signing_events").select("sequence,previous_hash,event_hash,event").eq("request_id",r.id).order("sequence"));
  const submission=data(await admin.from("hh_signing_submissions").select("submission_hash,signer_email,challenge_id,verified_at,accepted_at,consent_version").eq("request_id",r.id).maybeSingle());
  const valid=data(await admin.rpc("hh_signing_verify_chain",{p_id:r.id}));
  const evidence={id:r.id,title:t.title,sourceHash:rev.source_hash,layoutHash:rev.layout_hash,contextHash:r.context_hash,finalHash:r.final_hash,consentVersion:r.consent_version,consentText:r.consent_text,chainValid:valid,events,submission};
  const pdf=await renderAuditCertificate(evidence);
  return {...evidence,pdfBase64:Buffer.from(pdf).toString("base64")};
 }
 return fail("Unknown document action",404);
}
async function signerAction(admin:Admin,b:AnyRecord){
 const requestId=id(b.id),token=safeToken(b.token),hash=digest(token);
 if(b.action==="open"){
  if(!data(await admin.rpc("hh_signing_open",{p_id:requestId,p_token_hash:hash})))return fail("Signing link is expired or unavailable",404);
  const r=await verifyLive(admin,requestId,token),rev=await revision(admin,r.revision_id,r.owner_id),t=await template(admin,rev.template_id,r.owner_id);
  return {id:r.id,title:t.title,pdfUrl:await url(admin,rev.source_path),fields:publicFields(rev),pageCount:rev.page_count,expiresAt:r.expires_at,consentVersion:r.consent_version,consentText:r.consent_text};
 }
 if(b.action==="challenge"){
  await verifyLive(admin,requestId,token);
  const secret=createSecrets(env("HH_SIGNING_SECRET")),challenge=crypto.randomUUID(),code=secret.otp(),key=requestId+":verify:"+challenge;
  const ok=data(await admin.rpc("hh_signing_challenge",{p_id:requestId,p_token_hash:hash,p_challenge:challenge,p_code_hash:secret.codeHash(requestId,challenge,code),p_envelope:secret.seal({code,challenge},key)}));
  if(!ok)return fail("Verification cooldown or attempt limit reached",429);
  return {challengeId:challenge,delivery:"queued"};
 }
 if(b.action==="verify"){
  const challenge=id(b.challengeId),code=typeof b.code==="string"&&/^\d{6}$/.test(b.code)?b.code:fail("Enter the six-digit verification code");
  const secret=createSecrets(env("HH_SIGNING_SECRET")),session=issueToken();
  const ok=data(await admin.rpc("hh_signing_verify",{p_id:requestId,p_token_hash:hash,p_challenge:challenge,p_code_hash:secret.codeHash(requestId,challenge,code),p_session_hash:session.hash}));
  if(!ok)return fail("Incorrect or expired verification code",403);
  const r=await verifyLive(admin,requestId,token,session.token),rev=await revision(admin,r.revision_id,r.owner_id);
  return {session:session.token,prefill:domain(()=>prefillValues(rev.fields,r.context_snapshot.fields))};
 }
 if(b.action==="submit"){
  const session=safeToken(b.session),r=await verifyLive(admin,requestId,token,session),rev=await revision(admin,r.revision_id,r.owner_id);
  if(b.consent!==true||b.consentVersion!==r.consent_version)return fail("Review and accept the electronic signature consent");
  if(digest(canonical(r.context_snapshot))!==r.context_hash||!data(await admin.rpc("hh_signing_verify_chain",{p_id:r.id})))throw Error("Agreement integrity failure");
  const bytes=await source(admin,rev),values=domain(()=>resolveSubmission(rev.fields,b.values,r.context_snapshot.fields,b.consent));
  await domainAsync(()=>renderSignedPdf(bytes,rev.fields,values),"One or more entries cannot be rendered in the assigned fields. Shorten the entry or contact the breeder.");
  const ok=data(await admin.rpc("hh_signing_accept",{p_id:requestId,p_token_hash:hash,p_session_hash:digest(session),p_source_hash:rev.source_hash,p_layout_hash:rev.layout_hash,p_context_hash:r.context_hash,p_consent_version:r.consent_version,p_consent:true,p_values:values,p_submission_hash:digest(canonical(values))}));
  if(!ok)return fail("Agreement is no longer available for signing",409);
  return {id:requestId,status:"accepted",message:"Signature securely accepted. Your completed agreement will be sent by email."};
 }
 return fail("Unknown signing action",404);
}
async function sendEmail(job:AnyRecord,to:string,subject:string,body:string,attachment?:Uint8Array){
 const apiKey=env("RESEND_API_KEY");if(!apiKey)throw Error("Email configuration unavailable");
 const payload:AnyRecord={from:env("HH_SIGNING_FROM")||"HerdHarbor <updates@auth.herdharbor.com>",to:[to],subject,text:body};
 if(attachment)payload.attachments=[{filename:"completed-agreement.pdf",content:Buffer.from(attachment).toString("base64")}];
 const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/json","Idempotency-Key":"herdharbor-signing:"+job.id},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error("Email provider rejected request");
 const result=await response.json();if(typeof result.id!=="string")throw Error("Email provider response unavailable");return result.id;
}
async function processJob(admin:Admin,job:AnyRecord){
 const r=await requestRow(admin,job.request_id),rev=await revision(admin,r.revision_id,r.owner_id),secret=createSecrets(env("HH_SIGNING_SECRET"));
 let providerId:string|null=null;
 if(["invite","reminder","verify"].includes(job.kind)){
  if(r.status!=="sent"||Date.parse(r.expires_at)<=Date.now())throw new ClientError("Obsolete invitation");
  const value=secret.unseal(job.secret_envelope,job.dedupe_key);
  if(job.kind==="verify"){
   const challenge=data(await admin.from("hh_signing_challenges").select("challenge_id,expires_at,verified_at,attempts,code_hash").eq("request_id",r.id).maybeSingle());
   if(!challenge||challenge.challenge_id!==value.challenge||challenge.verified_at||challenge.attempts>=5||Date.parse(challenge.expires_at)<=Date.now()||secret.codeHash(r.id,value.challenge,value.code)!==challenge.code_hash)throw new ClientError("Obsolete verification");
   providerId=await sendEmail(job,r.signer_email,"Your HerdHarbor agreement verification code","Your verification code is "+value.code+". It expires shortly. Do not share this code with anyone.");
  }else{
   if(!verifyToken(value.token,r.token_hash))throw new ClientError("Obsolete invitation");
   const link=signingUrl(env("HH_SIGNING_PUBLIC_URL"),r.id,value.token);
   providerId=await sendEmail(job,r.signer_email,job.kind==="reminder"?"Reminder: review and sign your agreement":"Please review and sign your HerdHarbor agreement","A breeder has requested your electronic signature. Open the secure agreement link, verify your email and review the document before signing.\n\n"+link+"\n\nIf you did not expect this request, you can ignore it.");
  }
 }else if(job.kind==="finalize"){
  if(r.status!=="accepted")throw new ClientError("Obsolete finalization");
  const sub=data(await admin.from("hh_signing_submissions").select("*").eq("request_id",r.id).single());
  if(!sub||sub.signer_email!==r.signer_email||sub.consent_version!==r.consent_version||digest(canonical(sub.values_json))!==sub.submission_hash||digest(canonical(r.context_snapshot))!==r.context_hash||!data(await admin.rpc("hh_signing_verify_chain",{p_id:r.id})))throw Error("Submission integrity failure");
  const bytes=await source(admin,rev);validateSubmission(rev.fields,sub.values_json,true);
  const rendered=await renderSignedPdf(bytes,rev.fields,sub.values_json);
  const path=r.owner_id+"/requests/"+r.id+"/completed.pdf";
  await immutableUpload(admin,path,rendered);
  if(!data(await admin.rpc("hh_signing_complete",{p_job:job.id,p_lease:job.lease_id,p_final_hash:digest(rendered)})))throw Error("Completion lease unavailable");
  return;
 }else if(["email_owner","email_signer"].includes(job.kind)){
  if(r.status!=="completed"||!r.final_path)throw Error("Completed document unavailable");
  const bytes=await download(admin,r.final_path);if(digest(bytes)!==r.final_hash)throw Error("Completed document integrity failure");
  let recipient=r.signer_email;
  if(job.kind==="email_owner"){
   const ownerResult=await admin.auth.admin.getUserById(r.owner_id);
   if(ownerResult.error||!ownerResult.data.user?.email||!ownerResult.data.user.email_confirmed_at)throw new ClientError("Owner email unavailable");
   recipient=normalizeEmail(ownerResult.data.user.email);
  }
  const attachment=bytes.length<=18*1024*1024?bytes:undefined;
  const message="Your agreement has been completed. SHA-256: "+r.final_hash+(attachment?"\nThe completed PDF is attached.":"\nDownload the private PDF within 24 hours: "+await url(admin,r.final_path,86400));
  providerId=await sendEmail(job,recipient,"Your completed HerdHarbor agreement",message,attachment);
 }else throw new ClientError("Unsupported job");
 if(!data(await admin.rpc("hh_signing_job_finish",{p_job:job.id,p_lease:job.lease_id,p_success:true,p_provider_id:providerId,p_retryable:false})))throw Error("Job lease unavailable");
}
async function runWorker(admin:Admin,request:Request){
 const expected=env("HH_SIGNING_WORKER_SECRET"),provided=request.headers.get("x-signing-worker-key");
 if(!expected||!provided||!verifyToken(provided,digest(expected)))return fail("Worker authorization required",403);
 const expired=data(await admin.rpc("hh_signing_expire",{p_limit:100}));
 const jobs=data(await admin.rpc("hh_signing_claim",{p_limit:2}));let done=0,failed=0;
 for(const job of jobs){try{await processJob(admin,job);done++;}catch(e){
  failed++;
  // Do not store exception text (it may include confidential request data).
  await admin.rpc("hh_signing_job_finish",{p_job:job.id,p_lease:job.lease_id,p_success:false,p_provider_id:null,p_retryable:!(e instanceof ClientError)});
 }}
 return {expired,processed:done,failed};
}
Deno.serve(async(request:Request)=>{
 const origin=allowedOrigin(request),h=headers(origin);
 const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:h});
 if(request.headers.has("origin")&&!origin)return respond({error:"Origin not allowed"},403);
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:h});
 if(request.method!=="POST")return respond({error:"Method not allowed"},405);
 try{
  const b=await readBody(request);
  if(b.action==="availability")return respond({enabled:env("HH_SIGNING_ENABLED")==="true"});
  if(env("HH_SIGNING_ENABLED")!=="true")return respond({error:"Documents & Signatures is unavailable"},503);
  const admin=client();
  if(b.action==="worker")return respond(await runWorker(admin,request));
  if(["open","challenge","verify","submit"].includes(b.action))return respond(await signerAction(admin,b));
  const u=await owner(admin,request);return respond(await ownerAction(admin,u,b));
 }catch(e){if(e instanceof ClientError)return respond({error:e.message},e.status);return respond({error:"The document service could not complete the request. No unsigned agreement was changed by the client."},500);}
});
