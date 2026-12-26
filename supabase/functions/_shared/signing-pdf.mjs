import { PDFDocument, PDFDict, PDFArray, PDFRawStream, PDFName, StandardFonts, rgb, degrees } from "npm:pdf-lib@1.17.1";
import core from "./electronic-signature-core.cjs";
const {validateFields,validateSubmission}=core;
export const MAX_UPLOAD=8*1024*1024;
const FORBIDDEN=new Set(["OpenAction","AA","A","JS","JavaScript","Launch","EmbeddedFiles","EmbeddedFile","Filespec","RichMedia","XFA","AcroForm","SubmitForm","ImportData","GoToR","GoToE","Sound","Movie","3D","URI","Rendition","FileAttachment","Encrypt"]);
function screenObjects(doc){
 const objects=doc.context.enumerateIndirectObjects();
 if(objects.length>30000)throw Error("PDF contains too many objects");
 const seen=new Set();
 function walk(obj,depth){
  if(!obj||seen.has(obj))return;
  if(depth>64)throw Error("PDF object nesting is excessive");
  seen.add(obj);
  if(obj instanceof PDFRawStream){walk(obj.dict,depth+1);return;}
  if(obj instanceof PDFDict){
   for(const [key,value] of obj.entries()){
    if(FORBIDDEN.has(key.decodeText())||(value instanceof PDFName&&FORBIDDEN.has(value.decodeText())))throw Error("PDF contains unsupported interactive or embedded content");
    walk(value,depth+1);
   }
  }else if(obj instanceof PDFArray){if(obj.size()>30000)throw Error("PDF array is excessive");for(let i=0;i<obj.size();i++)walk(obj.get(i),depth+1);}
 }
 for(const [,obj] of objects)walk(obj,0);
}
export async function inspectPdf(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<10||bytes.length>MAX_UPLOAD||new TextDecoder().decode(bytes.subarray(0,5))!=="%PDF-"||!/%%EOF\s*$/.test(new TextDecoder().decode(bytes.subarray(-2048))))throw Error("Invalid or oversized PDF");
 const doc=await PDFDocument.load(bytes,{ignoreEncryption:false,updateMetadata:false,throwOnInvalidObject:true});
 if(doc.isEncrypted)throw Error("Encrypted PDF is unsupported");
 screenObjects(doc);
 const pages=doc.getPages();
 if(!pages.length||pages.length>200)throw Error("PDF page count must be 1–200");
 return {doc,pages:pages.map(p=>{const box=p.getCropBox(),rotation=((p.getRotation().angle%360)+360)%360;if(![0,90,180,270].includes(rotation)||![box.x,box.y,box.width,box.height].every(Number.isFinite)||box.width<=0||box.height<=0||box.width>14400||box.height>14400)throw Error("Unsupported PDF page geometry");return {width:rotation%180?box.height:box.width,height:rotation%180?box.width:box.height,rotation};})};
}
function transform(page){
 const b=page.getCropBox(),r=((page.getRotation().angle%360)+360)%360;
 const width=r%180?b.height:b.width,height=r%180?b.width:b.height;
 const point=(x,y)=>{switch(r){case 0:return {x:b.x+x,y:b.y+b.height-y};case 90:return {x:b.x+y,y:b.y+x};case 180:return {x:b.x+b.width-x,y:b.y+y};case 270:return {x:b.x+b.width-y,y:b.y+b.height-x};default:throw Error("Unsupported rotation");}};
 return {point,width,height,rotation:r};
}
function wrap(text,font,size,width){
 const lines=[];
 for(const paragraph of text.replace(/\r\n?/g,"\n").split("\n")){
  if(!paragraph){lines.push("");continue;}
  let line="";
  for(const ch of paragraph){
   if(font.widthOfTextAtSize(ch,size)>width)throw Error("Field text does not fit");
   if(line&&font.widthOfTextAtSize(line+ch,size)>width){lines.push(line);line="";}
   line+=ch;
  }
  lines.push(line);
 }
 return lines;
}
function drawValue(page,font,field,value){
 if(value===undefined||value===false||value==="")return;
 const tr=transform(page),x=field.x*tr.width,y=field.y*tr.height,w=field.width*tr.width,h=field.height*tr.height;
 if(w<6||h<6)throw Error("Field is too small");
 const pad=Math.min(2,w/8,h/8);
 if(field.kind==="drawn_signature"){
  for(const stroke of value)for(let i=1;i<stroke.length;i++){
   const a=stroke[i-1],b=stroke[i];
   page.drawLine({start:tr.point(x+pad+a[0]*(w-2*pad),y+pad+a[1]*(h-2*pad)),end:tr.point(x+pad+b[0]*(w-2*pad),y+pad+b[1]*(h-2*pad)),thickness:Math.min(1.3,h/10),color:rgb(0,0,0)});
  }
  return;
 }
 const text=value===true?"X":String(value);
 const multiline=field.kind==="multiline";
 let selected;
 for(let size=Math.min(14,Math.floor((h-2*pad)/1.2));size>=6;size--){
  const lines=multiline?wrap(text,font,size,w-2*pad):[text];
  if(lines.every(l=>font.widthOfTextAtSize(l,size)<=w-2*pad)&&lines.length*size*1.2<=h-2*pad){selected={size,lines};break;}
 }
 if(!selected)throw Error("Field text does not fit; enlarge the field");
 const {size,lines}=selected;
 const baseline=y+pad+(h-2*pad-lines.length*size*1.2)/2+size;
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(!line)continue;
  page.drawText(line,{...tr.point(x+pad,baseline+i*size*1.2),size,font,rotate:degrees(tr.rotation),color:rgb(0,0,0)});
 }
}
export async function renderSignedPdf(source,fields,values,{fontBytes,fontkit}={}){
 const {doc,pages:geometry}=await inspectPdf(source);
 validateFields(fields,geometry.length);validateSubmission(fields,values,true);
 let font;
 if(fontBytes&&fontkit){doc.registerFontkit(fontkit);font=await doc.embedFont(fontBytes,{subset:true});}
 else font=await doc.embedFont(StandardFonts.Helvetica);
 const pages=doc.getPages();
 for(const field of fields)drawValue(pages[field.page],font,field,values[field.id]);
 const result=await doc.save({useObjectStreams:false});
 if(result.length>40*1024*1024)throw Error("Completed PDF is too large");
 return result;
}

/** Human-readable evidence report, not a claim of certificate-backed digital signing. */
export async function renderAuditCertificate(evidence){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 // Preserve unsupported characters losslessly as Unicode escape notation rather than dropping them.
 const safe=value=>String(value??"Not recorded").replace(/[^\x20-\x7e\r\n]/gu,c=>"U+"+c.codePointAt(0).toString(16).toUpperCase().padStart(4,"0"));
 let page,y;
 function next(){
  page=doc.addPage([612,792]);y=748;
  page.drawText("HERDHARBOR  /  DOCUMENT AUDIT REPORT",{x:42,y,size:12,font:bold,color:rgb(.07,.2,.33)});y-=28;
 }
 function line(value,heavy=false){
  const f=heavy?bold:font;
  for(const part of wrap(safe(value),f,10,528)){
   if(y<48)next();page.drawText(part||" ",{x:42,y,size:10,font:f});y-=15;
  }
 }
 next();
 line("Agreement: "+evidence.title,true);line("Request: "+evidence.id);
 line("Audit chain: "+(evidence.chainValid===true?"Verified against stored events":"NOT VERIFIED"));
 line("This report records electronic signature evidence. It is not a certificate-authority digital signature.");
 for(const [label,key] of [["Original SHA-256","sourceHash"],["Field layout SHA-256","layoutHash"],["Issued context SHA-256","contextHash"],["Completed PDF SHA-256","finalHash"],["Consent version","consentVersion"],["Consent text","consentText"]])line(label+": "+(evidence[key]??"Not recorded"));
 y-=8;line("Submission evidence",true);line(JSON.stringify(evidence.submission??null));
 y-=8;line("Audit events (ordered)",true);
 for(const event of evidence.events??[]){line("Event "+event.sequence,true);line("Previous hash: "+(event.previous_hash??"None"));line("Event hash: "+event.event_hash);line(JSON.stringify(event.event));y-=8;}
 const pages=doc.getPages();pages.forEach((p,i)=>p.drawText("Page "+(i+1)+" of "+pages.length,{x:42,y:28,size:9,font}));
 return await doc.save({useObjectStreams:false});
}
