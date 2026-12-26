const test=require('node:test');const assert=require('node:assert/strict');const c=require('../lib/electronic-signature-core.cjs');
const sig={id:'sig',kind:'drawn_signature',page:0,x:0,y:0,width:.5,height:.2,required:true};
const fixed={id:'buyer',kind:'name',page:0,x:0,y:.3,width:.5,height:.1,required:true,source:'customerName',readOnly:true};
const stroke=[[[0.1,0.2],[0.5,0.7],[0.9,0.1]]];
test('drawn signature and trusted read-only fields',()=>{assert.ok(c.validateFields([sig,fixed],1));assert.deepEqual(c.resolveSubmission([sig,fixed],{sig:stroke},{customerName:'Buyer'},true),{buyer:'Buyer',sig:stroke});assert.throws(()=>c.resolveSubmission([sig,fixed],{sig:stroke,buyer:'Changed'},{customerName:'Buyer'},true),/Read-only/);assert.throws(()=>c.resolveSubmission([sig,fixed],{sig:stroke},{},true),/prefill/);});
test('reject blank, malformed or oversized drawing',()=>{for(const value of [[[[0,0],[0,0]]],[[[-1,0],[1,1]]],Array.from({length:65},()=>[[0,0],[1,1]]),'text'])assert.throws(()=>c.validateSubmission([sig],{sig:value},true));});
test('reject overlapping fields, unsafe IDs and invalid prefill',()=>{assert.throws(()=>c.validateFields([sig,{...fixed,y:.1}],1),/overlap/);assert.throws(()=>c.validateFields([{...sig,id:'__proto__'}],1));assert.throws(()=>c.validateFields([{...sig,source:'customerName'}],1));});
