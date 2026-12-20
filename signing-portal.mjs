import {el,button,label,fetchPdf,openPdf,createViewer,placeOverlay,drawPad} from "./signing-pdf-viewer.mjs";
const root=document.querySelector("#hh-sign-portal");
const endpoint="https://okynebbksifqppwicghj.supabase.co/functions/v1/electronic-signatures";
const hash=new URLSearchParams(location.hash.slice(1)),id=hash.get("id"),token=hash.get("token");
history.replaceState(null,"",location.pathname);
const status=el("p",{class:"hh-sign-status",role:"status","aria-live":"polite"});
const title=el("h1",{text:"Review and sign your agreement"});
const body=el("section",{class:"hh-sign-panel"});
root.append(title,status,body);
let dirty=false,accepted=false,session=null,challengeId=null,documentInfo=null,viewer=null,visited=new Set(),values=Object.create(null),controls=new Map();
window.addEventListener("beforeunload",e=>{if(dirty&&!accepted){e.preventDefault();e.returnValue="";}});
function message(value,error=false){status.textContent=value;status.classList.toggle("hh-sign-error",error);}
async function call(action,input={}){
 const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,id,token,...input}),cache:"no-store",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(45000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(result.error||"The signing service is unavailable. Please reopen the invitation.");
 return result;
}
async function work(control,fn){if(control.disabled)return;control.disabled=true;try{await fn();}catch(e){message(e.message||"Unable to complete the request.",true);}finally{if(control.isConnected)control.disabled=false;}}
function renderFields(prefill){
 const form=el("form",{class:"hh-sign-form"});
 form.append(el("h2",{text:"Complete your agreement"}));
 for(const f of documentInfo.fields){
  let input,container;
  const initial=prefill?.[f.id];if(initial!==undefined&&!f.readOnly)values[f.id]=initial;
  if(f.readOnly){input=el("input",{type:"text",readonly:"",value:String(initial??"")});}
  else if(f.kind==="drawn_signature"){
   container=drawPad(strokes=>{dirty=true;if(strokes.length)values[f.id]=strokes;else delete values[f.id];});
  }else if(f.kind==="checkbox"){
   input=el("input",{type:"checkbox",checked:initial===true,required:f.required});input.addEventListener("change",()=>{dirty=true;values[f.id]=input.checked;});
  }else{
   input=f.kind==="multiline"?el("textarea",{rows:3,maxlength:2000,required:f.required}):el("input",{type:f.kind==="email"?"email":f.kind==="date"?"date":f.kind==="phone"?"tel":"text",maxlength:2000,required:f.required});
   input.value=initial??"";input.addEventListener("input",()=>{dirty=true;values[f.id]=input.value;});
  }
  const block=label((f.label||f.kind)+" · page "+(f.page+1)+(f.required?" *":"")+(f.readOnly?" (prefilled)":""),container||input);
  if(input)controls.set(f.id,input);else controls.set(f.id,container.querySelector("canvas"));
  form.append(block);
 }
 const consent=el("input",{type:"checkbox",required:true});
 consent.addEventListener("change",()=>{dirty=true;});
 form.append(el("label",{class:"hh-sign-consent"},consent,el("span",{text:documentInfo.consentText})));
 const submit=el("button",{type:"submit",class:"hh-sign-button hh-sign-primary",text:"Sign and submit agreement"});
 form.append(submit);
 form.addEventListener("submit",e=>{e.preventDefault();void work(submit,async()=>{
  if(!form.reportValidity())return;
  if(visited.size!==documentInfo.pageCount)throw Error("Review every document page before signing.");
  for(const f of documentInfo.fields){if(f.required&&!f.readOnly&&f.kind==="drawn_signature"&&!values[f.id]?.length)throw Error("Draw the required signature.");}
  const result=await call("submit",{session,values,consent:consent.checked,consentVersion:documentInfo.consentVersion});
  if(result.status!=="accepted")throw Error("Signature acceptance was not confirmed.");
  accepted=true;dirty=false;session=null;values=Object.create(null);controls.clear();viewer?.dispose();body.replaceChildren(el("h2",{text:"Agreement signed"}),el("p",{text:"Your signature has been securely accepted. HerdHarbor will prepare and email the completed PDF. You do not need to sign again."}));message("Signature accepted.");
 });});
 body.append(form);
}
async function main(){
 if(!id||!token||!/^[A-Za-z0-9_-]{43}$/.test(token)){message("Open the secure link in your signing invitation.",true);return;}
 message("Loading agreement…");
 documentInfo=await call("open");title.textContent=documentInfo.title||"Review and sign";
 const bytes=await fetchPdf(documentInfo.pdfUrl),pdf=await openPdf(bytes);
 if(pdf.numPages!==documentInfo.pageCount)throw Error("Document page count does not match the agreement.");
 const review=el("p",{text:"Read every page of the agreement. You must verify your email before filling in the fields."});
 const send=button("Email me a verification code",()=>void work(send,async()=>{
  if(visited.size!==documentInfo.pageCount)throw Error("Review every document page first.");
  const result=await call("challenge");challengeId=result.challengeId;codeBox.hidden=false;message("Verification email queued. Enter the six-digit code when it arrives.");
 }),true);send.disabled=true;
 viewer=createViewer(pdf,index=>{visited.add(index);send.disabled=visited.size!==documentInfo.pageCount;},(overlay,index)=>{
  for(const f of documentInfo.fields.filter(x=>x.page===index)){const mark=el("button",{type:"button",class:"hh-sign-field",text:f.label||f.kind,on:{click:()=>controls.get(f.id)?.focus?.()}});placeOverlay(mark,f);overlay.append(mark);}
 });
 const codeInput=el("input",{type:"text",inputmode:"numeric",autocomplete:"one-time-code",maxlength:6,pattern:"[0-9]{6}",required:true});
 const verify=button("Verify email",()=>void work(verify,async()=>{
  if(!challengeId||!/^\d{6}$/.test(codeInput.value))throw Error("Enter the six-digit verification code.");
  const result=await call("verify",{challengeId,code:codeInput.value});session=result.session;codeInput.value="";send.remove();codeBox.remove();review.textContent="Email verified. Complete the required fields and consent below.";message("Email verified.");renderFields(result.prefill);
 }),true);
 const codeBox=el("div",{class:"hh-sign-form",hidden:""},label("Verification code",codeInput),verify);
 body.append(review,viewer.node,send,codeBox);message("");await viewer.show(0);
}
main().catch(e=>message(e.message||"Unable to open agreement.",true));
