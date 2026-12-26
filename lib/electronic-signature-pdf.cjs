'use strict';
// Inject pinned pdf-lib runtime from the server composition root.
function createPdfRenderer({PDFDocument,StandardFonts,rgb}){
 return {async render({source,fields,values}){
 const doc=await PDFDocument.load(source,{ignoreEncryption:false,updateMetadata:false});
 const font=await doc.embedFont(StandardFonts.Helvetica);
 const pages=doc.getPages();
 for(const field of fields){
 const value=Object.hasOwn(values,field.id)?values[field.id]:undefined;
 if(value===undefined||value===false||value==='')continue;
 const page=pages[field.page];
 if(!page||page.getRotation().angle%360!==0)throw Error('Unsupported page rotation');
 const crop=page.getCropBox();
 const x=crop.x+field.x*crop.width,y=crop.y+(1-field.y-field.height)*crop.height,w=field.width*crop.width,h=field.height*crop.height;
 const text=value===true?'X':String(value);
 if(/[\r\n]/.test(text))throw Error('Multiline fields require a larger layout');
 const unit=font.widthOfTextAtSize(text,1);
 const size=Math.min(12,h*.75,(w-4)/Math.max(unit,1));
 if(size<6)throw Error('Field text does not fit');
 page.drawText(text,{x:x+2,y:y+(h-size)/2,size,font,color:rgb(0,0,0)});
 }
 return Buffer.from(await doc.save());
 }};
}
module.exports={createPdfRenderer};
