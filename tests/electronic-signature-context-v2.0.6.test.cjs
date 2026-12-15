const test=require('node:test');const assert=require('node:assert/strict');
const {createContext}=require('../lib/electronic-signature-context.cjs');
function fixture(){return {sale:{id:'s',ownerId:'o',customerId:'c',animalId:'a',totalMinor:15000,paidMinor:5000,currency:'USD'},customer:{id:'c',ownerId:'o',name:'Buyer'},animal:{id:'a',ownerId:'o',species:'rabbit'}};}
test('transaction snapshot uses integer money and survives source edits',()=>{const f=fixture(),a=createContext('o',f);assert.equal(a.snapshot.fields.balanceMinor,10000);f.sale.paidMinor=15000;assert.equal(a.snapshot.fields.balanceMinor,10000);assert.notEqual(a.snapshotHash,createContext('o',f).snapshotHash);});
test('reject foreign records and mismatched sale links',()=>{const f=fixture();assert.throws(()=>createContext('other',f));f.customer.id='different';assert.throws(()=>createContext('o',f));});
test('standalone documents do not require a sale',()=>{assert.equal(createContext('o').snapshot.links.saleId,null);});
