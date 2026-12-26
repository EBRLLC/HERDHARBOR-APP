const assetRoot=new URL("./vendor/signing-pdfjs/",import.meta.url);
let library;
export async function openPdf(bytes){
 library??=import(new URL("pdf.mjs",assetRoot).href);
 const pdfjs=await library;
 pdfjs.GlobalWorkerOptions.workerSrc=new URL("pdf.worker.mjs",assetRoot).href;
 const task=pdfjs.getDocument({data:new Uint8Array(bytes).slice(),isEvalSupported:false,enableXfa:false,cMapUrl:new URL("cmaps/",assetRoot).href,cMapPacked:true,standardFontDataUrl:new URL("standard_fonts/",assetRoot).href,wasmUrl:new URL("wasm/",assetRoot).href,iccUrl:new URL("iccs/",assetRoot).href});
 return task.promise;
}
export function el(tag,attrs={},...children){
 const e=document.createElement(tag);
 for(const [key,value] of Object.entries(attrs)){
  if(value===undefined||value===null)continue;
  if(key==="class")e.className=value;else if(key==="text")e.textContent=value;else if(key==="on")for(const [event,handler] of Object.entries(value))e.addEventListener(event,handler);else if(key==="checked"||key==="disabled"||key==="required")e[key]=Boolean(value);else e.setAttribute(key,String(value));
 }
 for(const item of children.flat())if(item!==null&&item!==undefined)e.append(item instanceof Node?item:document.createTextNode(String(item)));
 return e;
}
export function button(text,fn,primary=false){return el("button",{type:"button",class:primary?"hh-sign-button hh-sign-primary":"hh-sign-button",text,on:{click:fn}});}
export function select(options,value){const e=el("select");for(const o of options)e.append(el("option",{value:o[0],text:o[1]}));e.value=value??options[0]?.[0]??"";return e;}
export function label(title,input){return el("label",{class:"hh-sign-label"},el("span",{text:title}),input);}
export function safeOpen(url){const u=new URL(url);if(u.protocol!=="https:")throw Error("Invalid download URL");window.open(u.href,"_blank","noopener,noreferrer");}
export async function fetchPdf(url){
 const u=new URL(url);if(u.protocol!=="https:"||!u.hostname.endsWith(".supabase.co"))throw Error("Invalid private document URL");
 const r=await fetch(u,{cache:"no-store",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(30000)});
 if(!r.ok)throw Error("Document preview unavailable. Reopen the document.");
 const size=Number(r.headers.get("content-length")||0);if(size>40*1024*1024)throw Error("Document too large");
 const bytes=new Uint8Array(await r.arrayBuffer());if(bytes.length>40*1024*1024)throw Error("Document too large");return bytes;
}
export function bytesToBase64(bytes){let binary="";for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(binary);}
export function createViewer(doc,onPage=()=>{},onOverlay=()=>{}){
 let pageIndex=0,generation=0,renderTask,disposed=false;
 const pageLabel=el("span",{class:"hh-sign-page-label","aria-live":"polite"});
 const canvas=el("canvas",{class:"hh-sign-pdf-canvas","aria-label":"Document page"});
 const overlay=el("div",{class:"hh-sign-overlay"}),frame=el("div",{class:"hh-sign-page"},canvas,overlay);
 const status=el("p",{class:"hh-sign-status",role:"status"});
 const prev=button("Previous page",()=>void show(pageIndex-1)),next=button("Next page",()=>void show(pageIndex+1));
 const node=el("div",{class:"hh-sign-viewer"},el("div",{class:"hh-sign-toolbar"},prev,pageLabel,next),status,frame);
 async function show(index){
  if(disposed||index<0||index>=doc.numPages)return;
  const token=++generation;pageIndex=index;renderTask?.cancel();status.textContent="Rendering document…";prev.disabled=index===0;next.disabled=index===doc.numPages-1;pageLabel.textContent="Page "+(index+1)+" of "+doc.numPages;overlay.replaceChildren();
  try{
   const page=await doc.getPage(index+1);if(disposed||token!==generation)return;
   const original=page.getViewport({scale:1}),width=Math.min(1000,Math.max(320,node.clientWidth||760)),scale=Math.min(width/original.width,1600/original.height);
   const viewport=page.getViewport({scale}),ratio=Math.min(devicePixelRatio||1,2);
   canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);frame.style.aspectRatio=String(original.width)+" / "+String(original.height);
   const ctx=canvas.getContext("2d",{alpha:false});renderTask=page.render({canvas,canvasContext:ctx,viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0]});
   await renderTask.promise;if(disposed||token!==generation)return;
   status.textContent="";onPage(pageIndex);onOverlay(overlay,pageIndex);
  }catch(e){if(!disposed&&token===generation&&e?.name!=="RenderingCancelledException")status.textContent="Unable to render this page. Please reload the document.";}
 }
 function redraw(){if(!disposed){overlay.replaceChildren();onOverlay(overlay,pageIndex);}}
 function dispose(){if(disposed)return;disposed=true;generation++;renderTask?.cancel();void doc.destroy();}
 return {node,show,redraw,dispose,get pageIndex(){return pageIndex;},get pageCount(){return doc.numPages;}};
}
export function placeOverlay(node,field){node.style.left=field.x*100+"%";node.style.top=field.y*100+"%";node.style.width=field.width*100+"%";node.style.height=field.height*100+"%";}
export function drawPad(onChange){
 let strokes=[],active=null;
 const canvas=el("canvas",{class:"hh-sign-pad",width:720,height:200,"aria-label":"Draw signature with your mouse or finger"});
 const ctx=canvas.getContext("2d");ctx.lineWidth=2.6;ctx.lineCap="round";ctx.lineJoin="round";ctx.strokeStyle="#172b40";
 function render(){ctx.clearRect(0,0,canvas.width,canvas.height);for(const stroke of strokes){if(stroke.length<2)continue;ctx.beginPath();ctx.moveTo(stroke[0][0]*canvas.width,stroke[0][1]*canvas.height);for(const p of stroke.slice(1))ctx.lineTo(p[0]*canvas.width,p[1]*canvas.height);ctx.stroke();}}
 const point=e=>{const b=canvas.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-b.left)/b.width)),Math.max(0,Math.min(1,(e.clientY-b.top)/b.height))].map(n=>Math.round(n*10000)/10000);};
 canvas.addEventListener("pointerdown",e=>{if(active!==null||strokes.length>=64)return;e.preventDefault();active=e.pointerId;canvas.setPointerCapture(active);strokes.push([point(e)]);});
 canvas.addEventListener("pointermove",e=>{if(active!==e.pointerId)return;e.preventDefault();const s=strokes.at(-1),p=point(e);if(s.length<1024&&strokes.reduce((n,a)=>n+a.length,0)<2048&&Math.hypot(p[0]-s.at(-1)[0],p[1]-s.at(-1)[1])>.001){s.push(p);render();}});
 const end=e=>{if(active!==e.pointerId)return;active=null;strokes=strokes.filter(s=>s.length>1);render();onChange(strokes.map(s=>s.map(p=>p.slice())));};
 canvas.addEventListener("pointerup",end);canvas.addEventListener("pointercancel",end);canvas.addEventListener("lostpointercapture",end);
 return el("div",{class:"hh-sign-drawing"},canvas,button("Clear signature",()=>{strokes=[];active=null;render();onChange([]);}));
}
