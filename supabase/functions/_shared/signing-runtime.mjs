import { randomInt, randomBytes, createHmac, createCipheriv, createDecipheriv } from "node:crypto";
import { Buffer } from "node:buffer";
import core from "./electronic-signature-core.cjs";
const {digest,canonical}=core;
export const CONSENT_VERSION="hh-esign-1";
export const CONSENT_TEXT="I consent to electronic records and signatures for this agreement. I have reviewed the agreement and intend my electronic signature and submitted information to be associated with it. I can retain the completed PDF and may contact the breeder to request a paper copy or withdraw consent before submitting. I have access to a browser, email and a PDF reader.";
export const CONTEXT_FIELDS=new Set(["customerName","customerFirstName","customerLastName","customerEmail","customerPhone","customerAddress","animalName","animalIdentifier","species","breed","birthDate","registrationNumber","businessName","breederName","breederEmail","breederPhone","breederAddress","saleNumber","purchasePrice","deposit","paymentsReceived","remainingBalance","signerEmail"]);
const asString=(x,max=2000)=>typeof x==="string"?x.slice(0,max):"";
function minor(n){if(!Number.isFinite(n)||n<0||n>1e9)throw Error("Invalid sale amount");return Math.round(n*100);}
function amount(n){return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n/100);}
export function financialSnapshot(sale,payments){
 if(!Array.isArray(sale.items)||!Array.isArray(payments))throw Error("Invalid sale context");
 // Same subtotal, discount, tax and payment rules as sales-customer-runtime.
 const num=(v,fallback=0)=>{const n=Number(v||fallback);if(!Number.isFinite(n)||n<0)throw Error("Invalid sale amount");return n;};
 const total=Math.max(0,sale.items.reduce((sum,item)=>sum+num(item.unitPrice)*num(item.quantity,1),0)-num(sale.discount)+num(sale.tax));
 const paid=payments.reduce((sum,p)=>sum+num(p.amount),0);
 const deposit=payments.filter(p=>String(p.type).toLowerCase()==="deposit").reduce((sum,p)=>sum+num(p.amount),0);
 return {purchasePrice:amount(minor(total)),paymentsReceived:amount(minor(paid)),remainingBalance:amount(minor(Math.max(0,total-paid))),deposit:amount(minor(deposit))};
}
export function buildContext(data,signerEmail,animalId=null){
 const profile=data.profile||{},customer=data.customer?.value||{},sale=data.sale?.value||null,animals=data.animals||[];
 const chosen=animalId?animals.filter(a=>a.value.id===animalId):animals;
 if(animalId&&chosen.length!==1)throw Error("Animal unavailable");
 const combine=fn=>chosen.map(a=>asString(fn(a.value))).filter(Boolean).join(", ");
 const names=asString(customer.name).trim().split(/\s+/);
 const fields={customerName:asString(customer.name),customerFirstName:names[0]||"",customerLastName:names.slice(1).join(" "),customerEmail:asString(customer.email),customerPhone:asString(customer.phone),customerAddress:asString(customer.address),animalName:combine(a=>a.name),animalIdentifier:combine(a=>a.earTagNumber||a.tag||a.tattoo||a.id),species:combine(a=>a.species),breed:combine(a=>a.breed),birthDate:combine(a=>a.birthDate||a.dateOfBirth||a.dob),registrationNumber:combine(a=>a.registrationNumber),businessName:asString(profile.operationName),breederName:asString(profile.ownerName),breederEmail:asString(profile.email),breederPhone:asString(profile.phone),breederAddress:asString(profile.address),saleNumber:asString(sale?.saleNumber),signerEmail};
 if(customer.email&&String(customer.email).trim().toLowerCase()!==signerEmail)throw Error("Signer email does not match the linked customer");
 if(sale)Object.assign(fields,financialSnapshot(sale,data.payments));
 const links=[data.sale,data.customer,...animals].filter(Boolean).map(x=>({namespace:"legacy-state",record_id:x.record_id}));
 const snapshot={fields,links,domain:{saleId:sale?.id||null,customerId:customer.id||null,animalIds:animals.map(x=>x.value.id)}};
 return {snapshot,hash:digest(canonical(snapshot)),links};
}
export function normalizeEmail(value){const email=typeof value==="string"?value.trim().toLowerCase():"";if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||email.split("@").length!==2)throw Error("Invalid email");return email;}
export function createSecrets(raw){
 const key=Buffer.from(raw||"","base64");
 if(key.length!==32)throw Error("Signing secret is not configured");
 const derive=purpose=>createHmac("sha256",key).update("herdharbor-signing:"+purpose).digest();
 const cipherKey=derive("outbox-v1"),codeKey=derive("verification-v1");
 const otp=()=>String(randomInt(0,1000000)).padStart(6,"0");
 const codeHash=(id,challenge,code)=>createHmac("sha256",codeKey).update(id+":"+challenge+":"+code).digest("hex");
 function seal(value,aad){
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",cipherKey,iv);cipher.setAAD(Buffer.from(aad));
  const bytes=Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString("base64url");
 }
 function unseal(envelope,aad){
  const bytes=Buffer.from(envelope,"base64url");if(bytes.length<29||bytes.length>4000)throw Error("Invalid envelope");
  const decipher=createDecipheriv("aes-256-gcm",cipherKey,bytes.subarray(0,12));decipher.setAAD(Buffer.from(aad));decipher.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString("utf8"));
 }
 return {otp,codeHash,seal,unseal};
}
export function signingUrl(base,id,token){
 const url=new URL(base);
 if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)throw Error("Signing portal URL is not configured");
 url.hash=new URLSearchParams({id,token}).toString();return url.toString();
}
