'use strict';
const {createHash,randomBytes,timingSafeEqual}=require('node:crypto');
const {Buffer}=require('node:buffer');
const kinds=new Set(['text','name','first_name','last_name','email','phone','street','city','state','zip','multiline','date','checkbox','signature','typed_signature','drawn_signature','initials','breeder','animal','sale']);
const signatures=new Set(['signature','typed_signature','drawn_signature']);
function digest(bytes){return createHash('sha256').update(bytes).digest('hex');}
function issueToken(){const token=randomBytes(32).toString('base64url');return {token,hash:digest(token)};}
function verifyToken(token,hash){return typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)&&typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash)&&timingSafeEqual(Buffer.from(digest(token),'hex'),Buffer.from(hash,'hex'));}
function plain(v){return !!v&&typeof v==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(v));}
function canonical(v){
 if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(plain(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 throw Error('Unsupported canonical value');
}
function validateFields(fields,pageCount){
 if(!Number.isInteger(pageCount)||pageCount<1||pageCount>200||!Array.isArray(fields)||fields.length<1||fields.length>200)throw Error('Invalid field layout');
 const ids=new Set();
 for(const f of fields){
  if(!plain(f)||typeof f.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(f.id)||['__proto__','constructor','prototype'].includes(f.id)||ids.has(f.id)||!kinds.has(f.kind)||!Number.isInteger(f.page)||f.page<0||f.page>=pageCount||typeof f.required!=='boolean')throw Error('Invalid field');
  ids.add(f.id);
  if(![f.x,f.y,f.width,f.height].every(Number.isFinite)||f.x<0||f.y<0||f.width<=0||f.height<=0||f.x+f.width>1+1e-9||f.y+f.height>1+1e-9)throw Error('Field outside page');
  if(f.label!==undefined&&(typeof f.label!=='string'||!f.label.trim()||f.label.length>120))throw Error('Invalid field label');
  if(f.readOnly!==undefined&&typeof f.readOnly!=='boolean')throw Error('Invalid read-only flag');
  if(f.source!==undefined&&(typeof f.source!=='string'||!/^[A-Za-z][A-Za-z0-9]{0,79}$/.test(f.source)||signatures.has(f.kind)||f.kind==='initials'))throw Error('Invalid prefill source');
  if(f.readOnly===true&&!f.source)throw Error('Read-only field requires a trusted source');
 }
 if(!fields.some(f=>signatures.has(f.kind)&&f.required))throw Error('Required signature missing');
 for(let i=0;i<fields.length;i++)for(let j=i+1;j<fields.length;j++){
  const a=fields[i],b=fields[j];if(a.page!==b.page)continue;
  if(Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>1e-7&&Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>1e-7)throw Error('Fields overlap');
 }
 if(Buffer.byteLength(canonical(fields))>200000)throw Error('Layout too large');
 return true;
}
function validateDrawing(v){
 if(!Array.isArray(v)||v.length<1||v.length>64)throw Error('Invalid drawn signature');
 let count=0,hasInk=false;
 for(const stroke of v){
  if(!Array.isArray(stroke)||stroke.length<2||stroke.length>1024)throw Error('Invalid signature stroke');
  count+=stroke.length;if(count>2048)throw Error('Signature drawing too complex');
  for(let i=0;i<stroke.length;i++){const p=stroke[i];if(!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>1))throw Error('Invalid signature point');if(i&&Math.hypot(p[0]-stroke[i-1][0],p[1]-stroke[i-1][1])>.001)hasInk=true;}
 }
 if(!hasInk)throw Error('Drawn signature is blank');
}
function validateSubmission(fields,values,consent){
 if(consent!==true||!plain(values))throw Error('Consent and values required');
 const allowed=new Set(fields.map(f=>f.id));
 for(const key of Object.keys(values))if(!allowed.has(key))throw Error('Unknown field');
 for(const f of fields){
  const v=Object.hasOwn(values,f.id)?values[f.id]:undefined;
  if(f.kind==='checkbox'){if(v!==undefined&&typeof v!=='boolean'||f.required&&v!==true)throw Error('Invalid checkbox');continue;}
  if(v===undefined&&!f.required)continue;
  if(f.kind==='drawn_signature'){validateDrawing(v);continue;}
  if(typeof v!=='string'||v.length>2000||f.required&&!v.trim()||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v))throw Error('Invalid value');
  if(f.kind!=='multiline'&&/[\r\n]/.test(v))throw Error('Single-line field contains a line break');
  if(f.kind==='email'&&v&&(v.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(v)||v.split('@').length!==2))throw Error('Invalid email');
  if(f.kind==='date'&&v&&(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v))throw Error('Invalid date');
 }
 if(Buffer.byteLength(canonical(values))>500000)throw Error('Submission too large');
 return true;
}
function prefillValues(fields,context){
 if(!plain(context))throw Error('Trusted context unavailable');
 const values=Object.create(null);
 for(const f of fields){
  if(!f.source)continue;
  if(!Object.hasOwn(context,f.source)){if(f.readOnly&&f.required)throw Error('Required prefill unavailable');continue;}
  const v=context[f.source];if(typeof v==='string'||typeof v==='boolean')values[f.id]=v;else if(v!==null&&v!==undefined)throw Error('Invalid trusted prefill');
 }
 return values;
}
function resolveSubmission(fields,submitted,context,consent){
 if(!plain(submitted))throw Error('Invalid submission');
 const values=prefillValues(fields,context);
 const byId=new Map(fields.map(f=>[f.id,f]));
 for(const [id,value] of Object.entries(submitted)){
  const field=byId.get(id);if(!field)throw Error('Unknown field');
  if(field.readOnly)throw Error('Read-only field cannot be submitted');
  values[id]=value;
 }
 validateSubmission(fields,values,consent);
 return JSON.parse(canonical(values));
}
module.exports={digest,issueToken,verifyToken,canonical,validateFields,validateSubmission,validateDrawing,prefillValues,resolveSubmission};
