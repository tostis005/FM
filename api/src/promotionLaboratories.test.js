import test from "node:test";
import assert from "node:assert/strict";
import {setupPromotionLaboratories} from "./promotionLaboratories.js";
test("promociones usa el mismo ámbito autorizado del selector maestro",async()=>{
 let handle,calls=[];
 setupPromotionLaboratories({get(path,...handlers){assert.equal(path,"/api/tenant/promociones/laboratorios");handle=handlers.at(-1)}},{},{
  requireTenantModule:()=>[],readLaboratoryOptions:async(_pool,ctx,ids)=>{
   calls.push([ctx.client.slug,ids]);return [{key:"P:42",name:"Laboratorio",origins:["privado"]}];
  }
 });
 const context={client:{slug:"ampedia"},role:"gestor",allowedPharmacyIds:[1,5],warehouses:[{id:6},{id:7,active:false}]};
 async function read(ctx){
  let status=200,body;const res={status(n){status=n;return this},json(x){body=x;return this}};
  await handle({context:ctx},res,e=>{throw e});return {status,body};
 }
 assert.deepEqual(await read(context),{status:200,body:{items:[{key:"P:42",name:"Laboratorio"}]}});
 assert.deepEqual(calls,[["ampedia",[1,5,6]]]);
 assert.equal((await read({...context,role:"farmacia"})).status,403);
 assert.equal(calls.length,1);
});
