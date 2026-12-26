import {el,button,select,label,safeOpen,fetchPdf,bytesToBase64,openPdf,createViewer,placeOverlay} from "./signing-pdf-viewer.mjs";
const kinds=[["text","Text"],["name","Full name"],["first_name","First name"],["last_name","Last name"],["email","Email"],["phone","Phone"],["street","Street address"],["city","City"],["state","State"],["zip","ZIP"],["multiline","Multiline text"],["date","Date"],["checkbox","Checkbox"],["initials","Initials"],["typed_signature","Typed signature"],["drawn_signature","Drawn signature"],["breeder","Breeder information"],["animal","Animal information"],["sale","Sale information"]];
const sources=["customerName","customerFirstName","customerLastName","customerEmail","customerPhone","customerAddress","animalName","animalIdentifier","species","breed","birthDate","registrationNumber","businessName","breederName","breederEmail","breederPhone","breederAddress","saleNumber","purchasePrice","deposit","paymentsReceived","remainingBalance","signerEmail"];
const titles={sent:"Awaiting signature",accepted:"Processing signed PDF",completed:"Completed",cancelled:"Cancelled",expired:"Expired"};
const active=new WeakMap();
const num=(v)=>Math.round(v*10000)/10000;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const fileBytes=async file=>{if(!file||file.size>8*1024*1024)throw Error("Choose a PDF under 8 MB.");return new Uint8Array(await file.arrayBuffer());};
const localDate=value=>value?new Date(value).toLocaleString():"—";
function downloadFile(content,name,type){const u=URL.createObjectURL(new Blob([content],{type}));const a=el("a",{href:u,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),30000);}
export function clear(root){const c=active.get(root);if(c){c.dispose();active.delete(root);}root.replaceChildren();}
export function render(root,deps,linked={}){
 const owner=window.HerdHarborCloud?.getSession?.()?.user?.id;
 if(!owner){clear(root);root.textContent="Sign in to access documents.";return;}
 const key=JSON.stringify(linked||{});
 const previous=active.get(root);if(previous?.owner===owner&&previous.key===key)return;
 clear(root);
 const controller={owner,key,disposed:false,viewer:null,dispose(){this.disposed=true;this.viewer?.dispose();}};
 active.set(root,controller);
 const shell=el("div",{class:"hh-sign-root"}),status=el("p",{role:"status",class:"hh-sign-status","aria-live":"polite"}),content=el("section",{class:"hh-sign-panel"});
 let mode="requests",link={...linked},requestOffset=0,templateOffset=0,requestFilter="",searchText="";
 let tabRequest,tabTemplate,tabCreate,tabSend,viewSeq=0;
 root.append(shell);
 function current(){return !controller.disposed&&window.HerdHarborCloud?.getSession?.()?.user?.id===owner;}
 function msg(s,error=false){if(!current())return;status.textContent=s;status.classList.toggle("hh-sign-error",error);}
 async function api(action,args={}){
  if(!current())throw Error("Account changed");
  const cloud=window.HerdHarborCloud,invoke=cloud.invokeFunctionWithDiagnostics||cloud.invokeFunction;
  const result=await invoke.call(cloud,"electronic-signatures",{action,...args});
  if(!current())throw Error("Account changed");
  return result;
 }
 async function work(control,fn){if(!current()||control.disabled)return;control.disabled=true;try{await fn();}catch(e){msg(e.message||"Unable to complete the request.",true);}finally{if(current()&&control.isConnected)control.disabled=false;}}
 function replace(...children){controller.viewer?.dispose();controller.viewer=null;content.replaceChildren(...children);}
 function panel(title,description){return el("div",{},el("h2",{text:title}),description?el("p",{class:"hh-sign-muted",text:description}):null);}
 function linkedArgs(){return Object.fromEntries(["saleId","customerId","animalId"].filter(k=>link[k]).map(k=>[k,link[k]]));}
 function top(){shell.replaceChildren(el("div",{class:"page-header"},el("div",{},el("p",{class:"eyebrow",text:"HerdHarbor"}),el("h2",{text:"Documents & Signatures"}),el("p",{text:"Reusable agreements, secure customer signatures and completed documents."}))),status,el("div",{class:"hh-sign-toolbar"},tabRequest=button("Documents",()=>void requests()),tabTemplate=button("Templates",()=>void templates()),tabCreate=button("Upload PDF",()=>void editor(),true),tabSend=button("Send agreement",()=>void sendForm(),true)),content);}
 async function requests(){
  mode="requests";const seq=++viewSeq;msg("");replace(panel("Documents","Loading secure document records…"));
  try{
   const result=await api("list",{...linkedArgs(),status:requestFilter,search:searchText,offset:requestOffset});if(!current()||seq!==viewSeq)return;
   const filter=select([["","All documents"],["sent","Awaiting signature"],["accepted","Processing"],["completed","Completed"],["expired","Expired"],["cancelled","Cancelled"],["archived","Archived"]],requestFilter);
   const search=el("input",{type:"search",placeholder:"Search recipient email",value:searchText});
   const searchBtn=button("Search",()=>{searchText=search.value;requestOffset=0;void requests();});
   search.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();searchBtn.click();}});
   filter.addEventListener("change",()=>{requestFilter=filter.value;requestOffset=0;void requests();});
   const rows=el("div");
   for(const r of result.requests){const details=button("View",()=>void detail(r.id));rows.append(el("article",{class:"hh-sign-row"},el("div",{},el("strong",{text:r.signer_email}),el("p",{class:"hh-sign-muted",text:(titles[r.status]||r.status)+" · "+localDate(r.created_at)})),details));}
   if(!result.requests.length)rows.append(el("p",{text:"No matching documents. Upload a PDF or send an agreement."}));
   const previous=button("Previous",()=>{requestOffset=Math.max(0,requestOffset-20);void requests();});previous.disabled=requestOffset===0;
   const next=button("Next",()=>{requestOffset+=20;void requests();});next.disabled=!result.next;
   replace(panel("Documents",Object.keys(linkedArgs()).length?"Showing agreements linked to the selected record.":"Track signature, processing and delivery status."),Object.keys(linkedArgs()).length?button("Show all documents",()=>{link={};requestOffset=0;void requests();}):null,el("div",{class:"hh-sign-grid"},label("Status",filter),label("Search",search)),el("div",{class:"hh-sign-toolbar"},searchBtn),rows,el("div",{class:"hh-sign-toolbar"},previous,next));
  }catch(e){if(seq===viewSeq)msg(e.message,true);}
 }
 async function detail(id){
  mode="detail";const seq=++viewSeq;msg("");replace(panel("Document details","Loading…"));
  try{
   const r=await api("detail",{id});if(seq!==viewSeq||!current())return;
   const actions=el("div",{class:"hh-sign-toolbar"},button("Back to documents",()=>void requests()),button("View original PDF",()=>safeOpen(r.sourceUrl)));
   const add=(title,action,confirmText)=>{const b=button(title,()=>void work(b,async()=>{if(confirmText&&!window.confirm(confirmText))return;await api(action,{id});await detail(id);msg(action==="resend"||action==="reminder"?"Invitation queued. The previous link has been revoked.":"Document updated.");}));actions.append(b);};
   if(r.status==="sent"){add("Resend invitation","resend","Send a new secure link and revoke the previous one?");add("Send reminder","reminder","Send a reminder and revoke the previous link?");add("Cancel unsigned document","cancel","Cancel this unsigned request?");}
   if(r.status==="completed"){
    const download=button("Download completed PDF",()=>void work(download,async()=>{const d=await api("download",{id});safeOpen(d.url);}),true);actions.append(download);
   }
   if(["completed","expired","cancelled"].includes(r.status)){
    const archive=button(r.archivedAt?"Restore from archive":"Archive",()=>void work(archive,async()=>{await api("archive",{id,archived:!r.archivedAt});await requests();}));actions.append(archive);
   }
   const audit=button("Audit certificate",()=>void work(audit,async()=>{
    const a=await api("audit",{id});
    if(a.pdfBase64){const raw=atob(a.pdfBase64);downloadFile(Uint8Array.from(raw,c=>c.charCodeAt(0)),"herdharbor-audit-"+id+".pdf","application/pdf");}
    else downloadFile(JSON.stringify(a,null,2),"herdharbor-audit-"+id+".json","application/json");
   }));actions.append(audit);
   const delivery=el("div",{},el("h3",{text:"Processing and delivery"}),...r.delivery.map(j=>el("div",{class:"hh-sign-row"},el("div",{},el("strong",{text:j.kind.replaceAll("_"," ")}),el("p",{class:"hh-sign-muted",text:localDate(j.created_at)})),el("span",{text:j.state==="done"&&j.provider_id?"Accepted by email provider":j.state+" · "+j.attempts+" attempts"}))));
   replace(panel(r.title,r.signerEmail),el("p",{text:"Status: "+(titles[r.status]||r.status)}),el("p",{class:"hh-sign-muted",text:"Expires "+localDate(r.expiresAt)}),actions,delivery);
  }catch(e){if(seq===viewSeq)msg(e.message,true);}
 }
 async function templates(){
  mode="templates";const seq=++viewSeq;msg("");replace(panel("Templates","Loading…"));
  try{
   const r=await api("templates",{offset:templateOffset});if(seq!==viewSeq||!current())return;
   const rows=el("div");
   for(const t of r.templates){
    const toolbar=el("div",{class:"hh-sign-toolbar"});
    if(t.latest){
     toolbar.append(button("View / revise",()=>void editor(t.latest.id)));
     const duplicate=button("Duplicate",()=>void work(duplicate,async()=>{await api("template_duplicate",{revisionId:t.latest.id});await templates();msg("Template duplicated.");}));toolbar.append(duplicate);
     if(!t.archived_at)toolbar.append(button("Send",()=>void sendForm(t.latest.id),true));
    }
    const archive=button(t.archived_at?"Restore":"Archive",()=>void work(archive,async()=>{await api("template_archive",{templateId:t.id,archived:!t.archived_at});await templates();}));toolbar.append(archive);
    rows.append(el("article",{class:"hh-sign-row"},el("div",{},el("strong",{text:t.title}),el("p",{class:"hh-sign-muted",text:t.category+" · revision "+(t.latest?.revision||"—")+(t.archived_at?" · archived":"")})),toolbar));
   }
   if(!r.templates.length)rows.append(el("p",{text:"No templates yet. Upload a PDF created in Canva or another document editor."}));
   const previous=button("Previous",()=>{templateOffset=Math.max(0,templateOffset-20);void templates();});previous.disabled=templateOffset===0;
   const next=button("Next",()=>{templateOffset+=20;void templates();});next.disabled=!r.next;
   replace(panel("Reusable templates","Revisions never alter previously issued agreements."),rows,el("div",{class:"hh-sign-toolbar"},previous,next));
  }catch(e){if(seq===viewSeq)msg(e.message,true);}
 }
 async function editor(revisionId=null){
  mode="editor";const seq=++viewSeq;msg("");replace(panel("PDF template editor","Loading…"));
  let bytes=null,pdf=null,fields=[],templateId=null,selected=null,viewer=null,loadSeq=0;
  const name=el("input",{type:"text",maxlength:200,required:true}),category=el("input",{type:"text",maxlength:80,value:"general",required:true}),description=el("textarea",{rows:2,maxlength:2000});
  const file=el("input",{type:"file",accept:"application/pdf,.pdf"});
  const preview=el("div"),config=el("div",{class:"hh-sign-panel"}),fieldList=el("div",{class:"hh-sign-toolbar"});
  const kind=select(kinds,"typed_signature");
  const add=button("Add field to current page",()=>{if(!viewer)return;const chosen=kind.value;const f={id:crypto.randomUUID(),kind:chosen,label:kinds.find(x=>x[0]===chosen)[1],page:viewer.pageIndex,x:.08,y:.08,width:chosen==="checkbox"?.045:.38,height:chosen==="drawn_signature"?.15:chosen==="checkbox"?.045:.055,required:["typed_signature","drawn_signature","initials"].includes(chosen)};for(let attempt=0;attempt<15;attempt++){if(!fields.some(a=>a.page===f.page&&Math.min(a.x+a.width,f.x+f.width)>Math.max(a.x,f.x)&&Math.min(a.y+a.height,f.y+f.height)>Math.max(a.y,f.y)))break;f.y=Math.min(.95-f.height,f.y+.06);}fields.push(f);selected=f.id;refreshFields();viewer.redraw();});
  add.disabled=true;
  function refreshFields(){
   fieldList.replaceChildren(...fields.map(f=>button((f.label||f.kind)+" · p"+(f.page+1),()=>{selected=f.id;refreshFields();void viewer.show(f.page);})));
   config.replaceChildren(el("h3",{text:"Field settings"}));
   const f=fields.find(x=>x.id===selected);if(!f){config.append(el("p",{text:"Add or select a field on the PDF."}));return;}
   const nameInput=el("input",{type:"text",value:f.label,maxlength:120}),required=el("input",{type:"checkbox",checked:f.required});
   const source=select([["","Customer fills this field"],...sources.map(s=>[s,s.replace(/([A-Z])/g," $1")])],f.source||"");
   const readOnly=el("input",{type:"checkbox",checked:f.readOnly===true});
   const signature=["signature","typed_signature","drawn_signature","initials"].includes(f.kind);
   source.disabled=signature;readOnly.disabled=signature||!source.value;
   nameInput.addEventListener("change",()=>{f.label=nameInput.value.trim()||f.kind;refreshFields();viewer.redraw();});
   required.addEventListener("change",()=>{f.required=required.checked;});
   source.addEventListener("change",()=>{if(source.value)f.source=source.value;else{delete f.source;delete f.readOnly;}refreshFields();});
   readOnly.addEventListener("change",()=>{f.readOnly=readOnly.checked;});
   const geometry=el("div",{class:"hh-sign-grid"});
   for(const prop of ["x","y","width","height"]){
    const input=el("input",{type:"number",min:prop==="width"||prop==="height"?1:0,max:100,step:.1,value:num(f[prop]*100)});
    input.addEventListener("change",()=>{let v=Number(input.value)/100;if(!Number.isFinite(v)){input.value=f[prop]*100;return;}if(prop==="x")v=clamp(v,0,1-f.width);if(prop==="y")v=clamp(v,0,1-f.height);if(prop==="width")v=clamp(v,.01,1-f.x);if(prop==="height")v=clamp(v,.01,1-f.y);f[prop]=num(v);refreshFields();viewer.redraw();});geometry.append(label(prop+" (%)",input));
   }
   config.append(label("Field label",nameInput),el("label",{class:"hh-sign-consent"},required,"Required"),label("Prefill from existing record",source),el("label",{class:"hh-sign-consent"},readOnly,"Read-only prefilled value"),geometry,button("Remove field",()=>{fields=fields.filter(x=>x.id!==f.id);selected=null;refreshFields();viewer.redraw();}));
  }
  function overlay(layer,index){
   for(const f of fields.filter(x=>x.page===index)){
    const handle=el("span",{class:"hh-sign-field-resize","aria-hidden":"true"}),mark=el("div",{class:"hh-sign-field"+(selected===f.id?" selected":""),tabindex:"0",role:"button","aria-label":f.label},el("span",{text:f.label}),handle);
    placeOverlay(mark,f);layer.append(mark);
    mark.addEventListener("focus",()=>{selected=f.id;refreshFields();});
    mark.addEventListener("pointerdown",e=>{
     e.preventDefault();selected=f.id;refreshFields();const resize=e.target===handle,rect=layer.getBoundingClientRect(),start={x:e.clientX,y:e.clientY,left:f.x,top:f.y,width:f.width,height:f.height};
     mark.setPointerCapture(e.pointerId);mark.classList.add("selected");
     function move(ev){if(ev.pointerId!==e.pointerId)return;const dx=(ev.clientX-start.x)/rect.width,dy=(ev.clientY-start.y)/rect.height;if(resize){f.width=num(clamp(start.width+dx,.01,1-f.x));f.height=num(clamp(start.height+dy,.01,1-f.y));}else{f.x=num(clamp(start.left+dx,0,1-f.width));f.y=num(clamp(start.top+dy,0,1-f.height));}placeOverlay(mark,f);}
     function end(){mark.removeEventListener("pointermove",move);mark.removeEventListener("pointerup",end);mark.removeEventListener("pointercancel",end);refreshFields();viewer.redraw();}
     mark.addEventListener("pointermove",move);mark.addEventListener("pointerup",end);mark.addEventListener("pointercancel",end);
    });
   }
  }
  async function load(b,keepFields=false){
   const turn=++loadSeq;msg("Loading PDF preview…");const opened=await openPdf(b);if(!current()||seq!==viewSeq||turn!==loadSeq){void opened.destroy();return;}
   if(opened.numPages<1||opened.numPages>200){void opened.destroy();throw Error("PDF must contain 1–200 pages.");}
   controller.viewer?.dispose();bytes=b;pdf=opened;if(!keepFields){fields=[];selected=null;}else fields=fields.filter(f=>f.page<opened.numPages);
   viewer=createViewer(pdf,()=>{},overlay);controller.viewer=viewer;preview.replaceChildren(viewer.node);add.disabled=false;refreshFields();await viewer.show(0);msg("");
  }
  file.addEventListener("change",()=>{if(file.files?.[0])void fileBytes(file.files[0]).then(b=>load(b,false)).catch(e=>msg(e.message,true));});
  const save=button("Save reusable template",()=>void work(save,async()=>{
   if(!bytes||!pdf)throw Error("Upload a PDF first.");if(!name.value.trim())throw Error("Enter a template name.");
   if(!fields.some(f=>["signature","typed_signature","drawn_signature"].includes(f.kind)&&f.required))throw Error("Add a required signature field.");
   await api("template_save",{templateId,title:name.value.trim(),category:category.value,description:description.value,fields,pdfBase64:bytesToBase64(bytes)});
   await templates();msg("Template saved as a new immutable revision.");
  }),true);
  replace(panel(revisionId?"Revise template":"Upload PDF and place fields","Drag fields to position them. Use the resize handle or percentage controls for precision."),el("div",{class:"hh-sign-grid"},label("Template name",name),label("Category",category)),label("Description",description),label(revisionId?"Replace PDF (optional)":"PDF file",file),el("div",{class:"hh-sign-toolbar"},kind,add),fieldList,preview,config,el("div",{class:"hh-sign-toolbar"},button("Back to templates",()=>{if(!bytes||window.confirm("Discard unsaved template changes?"))void templates();}),save));
  refreshFields();
  if(revisionId)try{const result=await api("template_get",{revisionId});if(!current()||seq!==viewSeq)return;templateId=result.template.id;name.value=result.template.title;category.value=result.template.category;description.value=result.template.description;fields=result.revision.fields.map(f=>({...f}));await load(await fetchPdf(result.pdfUrl),true);}catch(e){msg(e.message,true);}
 }
 async function sendForm(revisionId=null){
  mode="send";const seq=++viewSeq;msg("");replace(panel("Send agreement","Loading templates…"));
  try{
   const t=await api("templates",{offset:0});if(seq!==viewSeq||!current())return;
   const available=t.templates.filter(x=>!x.archived_at&&x.latest);
   if(!available.length){replace(panel("Send agreement","Create a reusable template first."),button("Upload PDF",()=>void editor(),true));return;}
   const state=deps.getState()||{},sales=state.sales||[],customers=state.customers||[],animals=state.animals||[];
   const rev=select(available.map(x=>[x.latest.id,x.title+" · revision "+x.latest.revision]),revisionId);
   const relation=select([["","Standalone agreement"],["sale","Existing sale"],["customer","Existing customer"],["animal","Existing animal"]],link.saleId?"sale":link.customerId?"customer":link.animalId?"animal":"");
   const records=el("select"),email=el("input",{type:"email",required:true,placeholder:"customer@example.com",value:link.signerEmail||""}),days=el("input",{type:"number",min:1,max:30,value:7,required:true});
   const preview=el("div",{class:"hh-sign-panel"});let verified=null;
   function selection(){
    const k=relation.value,record=records.value;return k==="sale"?{saleId:record}:k==="customer"?{customerId:record}:k==="animal"?{animalId:record}:{};
   }
   const send=button("Send signing invitation",()=>void work(send,async()=>{
    if(!verified)throw Error("Preview the agreement first.");
    const result=await api("send",{...selection(),revisionId:rev.value,signerEmail:email.value,expiryDays:Number(days.value),contextHash:verified.contextHash});
    await requests();msg("Invitation queued for delivery. Request "+result.id+" is awaiting signature.");
   }),true);
   send.disabled=true;
   function invalidate(){verified=null;send.disabled=true;preview.replaceChildren(el("p",{class:"hh-sign-muted",text:"Preview the authoritative document information before sending."}));}
   function setEmail(){if(relation.value==="sale"){const sale=sales.find(s=>s.id===records.value);const c=customers.find(c=>c.id===sale?.customerId);if(c?.email)email.value=c.email;}else if(relation.value==="customer"){const c=customers.find(c=>c.id===records.value);if(c?.email)email.value=c.email;}}
   function populate(){records.replaceChildren(el("option",{value:"",text:"Choose record"}));const options=relation.value==="sale"?sales.map(s=>[s.id,s.saleNumber||s.id]):relation.value==="customer"?customers.map(c=>[c.id,c.name]):relation.value==="animal"?animals.map(a=>[a.id,a.name||a.id]):[];for(const [id,name] of options)records.append(el("option",{value:id,text:name}));records.disabled=!relation.value;}
   populate();records.value=link.saleId||link.customerId||link.animalId||"";setEmail();invalidate();
   relation.addEventListener("change",()=>{populate();invalidate();});records.addEventListener("change",()=>{setEmail();invalidate();});for(const e of [rev,email,days])e.addEventListener("input",invalidate);
   const view=button("Preview template PDF",()=>void work(view,async()=>{const result=await api("template_get",{revisionId:rev.value});safeOpen(result.pdfUrl);}));
   const previewButton=button("Preview agreement information",()=>void work(previewButton,async()=>{
    invalidate();if(!email.reportValidity()||!days.reportValidity())return;if(relation.value&&!records.value)throw Error("Choose a related record.");
    if(relation.value&&window.HerdHarborCloud?.hasUnsyncedChanges?.())throw Error("Sync your pending changes before sending a linked agreement.");
    const r=await api("preview_context",{...selection(),signerEmail:email.value});verified=r;preview.replaceChildren(el("h3",{text:"Issued record snapshot"}),...Object.entries(r.fields).filter(([,v])=>v!=="").map(([k,v])=>el("div",{class:"hh-sign-row"},el("span",{text:k.replace(/([A-Z])/g," $1")}),el("strong",{text:String(v)}))));send.disabled=false;
   }),true);
   replace(panel("Send agreement","The agreement uses a historical snapshot. Signing does not record payment or transfer ownership."),label("Template",rev),label("Related HerdHarbor record",relation),label("Choose related record",records),el("div",{class:"hh-sign-grid"},label("Signer email",email),label("Expires after (days)",days)),el("div",{class:"hh-sign-toolbar"},view,previewButton),preview,send);
  }catch(e){if(seq===viewSeq)msg(e.message,true);}
 }
 top();if(link.startSend)void sendForm();else void requests();
}
