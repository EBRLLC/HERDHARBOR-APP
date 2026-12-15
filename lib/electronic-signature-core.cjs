'use strict';
const {createHash,randomBytes,timingSafeEqual}=require('node:crypto');
const kinds=new Set(['text','name','email','date','checkbox','signature','initials']);
function digest(bytes){return createHash('sha256').update(bytes).digest('hex');}
function issueToken(){const token=randomBytes(32).toString('base64url');return {token,hash:digest(token)};}
function verifyToken(token,hash){return typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)&&typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash)&&timingSafeEqual(Buffer.from(digest(token),'hex'),Buffer.from(hash,'hex'));}
function validateFields(fields,pageCount){
 if(!Number.isInteger(pageCount)||pageCount<1||!Array.isArray(fields)||fields.length<1||fields.length>200)throw Error('Invalid field layout');
 const ids=new Set();
 for(const f of fields){
 if(!f||typeof f.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(f.id)||ids.has(f.id)||!kinds.has(f.kind)||!Number.isInteger(f.page)||f.page<0||f.page>=pageCount||typeof f.required!=='boolean')throw Error('Invalid field');
 ids.add(f.id);
 if(![f.x,f.y,f.width,f.height].every(Number.isFinite)||f.x<0||f.y<0||f.width<=0||f.height<=0||f.x+f.width>1||f.y+f.height>1)throw Error('Field outside page');
 }
 if(!fields.some(f=>f.kind==='signature'&&f.required))throw Error('Required signature missing');
 return true;
}
function validateSubmission(fields,values,consent){
 if(consent!==true||!values||typeof values!=='object'||Array.isArray(values))throw Error('Consent and values required');
 const allowed=new Set(fields.map(f=>f.id));
 for(const key of Object.keys(values))if(!allowed.has(key))throw Error('Unknown field');
 for(const f of fields){
 const v=Object.hasOwn(values,f.id)?values[f.id]:undefined;
 if(f.kind==='checkbox'){if(v!==undefined&&typeof v!=='boolean'||f.required&&v!==true)throw Error('Invalid checkbox');continue;}
 if(v===undefined&&!f.required)continue;
 if(typeof v!=='string'||v.length>2000||f.required&&!v.trim())throw Error('Invalid value');
 if(f.kind==='email'&&v&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))throw Error('Invalid email');
 if(f.kind==='date'&&v&&(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v))throw Error('Invalid date');
 }
 return true;
}
module.exports={digest,issueToken,verifyToken,validateFields,validateSubmission};
