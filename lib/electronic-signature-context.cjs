'use strict';
const {canonical}=require('./electronic-signature-lifecycle.cjs');
const {digest}=require('./electronic-signature-core.cjs');
// Adapter boundary: records must be loaded by the trusted server from canonical stores.
// Never accept owner IDs or transaction values as proof of authorization from a browser.
function createContext(ownerId,{sale=null,customer=null,animal=null,business=null}={}){
 if(typeof ownerId!=='string'||!ownerId.trim())throw Error('Owner required');
 for(const record of [sale,customer,animal,business]){
 if(record!==null&&(record.ownerId!==ownerId||typeof record.id!=='string'||!record.id))throw Error('Record ownership mismatch');
 }
 if(sale&&(!customer||sale.customerId!==customer.id||!animal||sale.animalId!==animal.id))throw Error('Sale relationships mismatch');
 const str=v=>typeof v==='string'?v:'';
 const money=v=>{if(!Number.isSafeInteger(v)||v<0)throw Error('Invalid monetary amount');return v;};
 const data={links:{saleId:sale?.id??null,customerId:customer?.id??null,animalId:animal?.id??null},fields:{
 customerName:str(customer?.name),customerEmail:str(customer?.email),animalName:str(animal?.name),animalIdentifier:str(animal?.identifier),species:str(animal?.species),breed:str(animal?.breed),businessName:str(business?.name)
 }};
 if(sale){const total=money(sale.totalMinor),paid=money(sale.paidMinor);if(!/^[A-Z]{3}$/.test(sale.currency))throw Error('Currency required');Object.assign(data.fields,{totalMinor:total,paidMinor:paid,balanceMinor:Math.max(0,total-paid),currency:sale.currency});}
 return {snapshot:JSON.parse(canonical(data)),snapshotHash:digest(canonical(data))};
}
module.exports={createContext};
