import { PDFDocument, PDFName, degrees } from "npm:pdf-lib@1.17.1";
import { inspectPdf, renderSignedPdf, renderAuditCertificate } from "../functions/_shared/signing-pdf.mjs";
function assert(v,message="Assertion failed"){if(!v)throw Error(message);}
async function reject(fn){try{await fn();}catch{return;}throw Error("Expected rejection");}
const sig={id:"sig",kind:"typed_signature",page:0,x:.1,y:.1,width:.6,height:.1,required:true};
Deno.test("real two-page PDF with rotated crop boxes and drawn signature",async()=>{
 const doc=await PDFDocument.create();doc.addPage([612,792]);const page=doc.addPage([612,792]);page.setCropBox(20,30,500,700);page.setRotation(degrees(90));
 const source=await doc.save({useObjectStreams:false});
 const inspected=await inspectPdf(source);assert(inspected.pages.length===2);assert(inspected.pages[1].width===700);
 const fields=[sig,{id:"draw",kind:"drawn_signature",page:1,x:.1,y:.2,width:.5,height:.2,required:true},{id:"note",kind:"multiline",page:1,x:.1,y:.5,width:.5,height:.2,required:false}];
 const completed=await renderSignedPdf(source,fields,{sig:"Customer",draw:[[[0,.2],[.6,.7],[1,.1]]],note:"First line\nSecond line"});
 const parsed=await PDFDocument.load(completed);assert(parsed.getPageCount()===2);assert(parsed.getPages()[1].getRotation().angle===90);assert(completed.length>source.length);
});
Deno.test("actual PDF parser rejects invalid source and active actions",async()=>{
 await reject(()=>inspectPdf(new TextEncoder().encode("%PDF-1.7 invalid %%EOF")));
 const doc=await PDFDocument.create();doc.addPage();doc.catalog.set(PDFName.of("OpenAction"),doc.context.obj({S:"JavaScript",JS:"danger"}));
 await reject(async()=>inspectPdf(await doc.save({useObjectStreams:false})));
});
Deno.test("rendering rejects overflow instead of dropping data",async()=>{
 const doc=await PDFDocument.create();doc.addPage([100,100]);const source=await doc.save({useObjectStreams:false});
 await reject(()=>renderSignedPdf(source,[{...sig,width:.02,height:.02}],{sig:"This cannot fit"}));
});

Deno.test("audit report is a real PDF and preserves multi-page evidence",async()=>{
 const bytes=await renderAuditCertificate({id:"request-1",title:"Agreement – test",chainValid:true,sourceHash:"a".repeat(64),events:Array.from({length:50},(_,i)=>({sequence:i+1,event_hash:"b".repeat(64),previous_hash:"a".repeat(64),event:{type:"test"}}))});
 const result=await PDFDocument.load(bytes);
 assert(result.getPageCount()>1);
});
