import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("..",import.meta.url));
const source=path.join(root,"scripts/signing-toolchain/node_modules/pdfjs-dist");
const out=path.join(root,"vendor/signing-pdfjs");
const manifest=JSON.parse(await fs.readFile(path.join(source,"package.json"),"utf8"));
if(manifest.version!=="6.5.438")throw Error("Unexpected PDF.js version");
await fs.mkdir(out,{recursive:true});
for(const name of ["pdf.mjs","pdf.worker.mjs"]){await fs.copyFile(path.join(source,"legacy/build",name),path.join(out,name));}
for(const name of ["cmaps","standard_fonts","wasm","iccs"]){
 try{await fs.cp(path.join(source,name),path.join(out,name),{recursive:true});}catch(e){if(e.code!=="ENOENT"||name!=="iccs")throw e;}
}
await fs.copyFile(path.join(source,"LICENSE"),path.join(out,"LICENSE"));
console.log("Built pinned PDF.js signing viewer "+manifest.version);
