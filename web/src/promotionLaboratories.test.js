import test from "node:test";
import assert from "node:assert/strict";
import {promotionLaboratoryName,matchPromotionLaboratory,promotionLaboratoryOptions} from "./promotionLaboratories.js";
const items=[{key:"P:1",name:"LABORATORIOS Ejemplo S.L."},{key:"P:2",name:"Otro"}];
test("recupera el laboratorio importado sin inventar una vinculación",()=>{
 assert.equal(promotionLaboratoryName({subtitle:"Ejemplo"}),"Ejemplo");
 assert.equal(matchPromotionLaboratory({subtitle:"Ejemplo"},items).key,"P:1");
 assert.equal(matchPromotionLaboratory({subtitle:"Ej"},items),null);
 assert.equal(matchPromotionLaboratory({subtitle:"Ejemplo"},[...items,{key:"P:3",name:"Ejemplo"}]),null);
 assert.equal(matchPromotionLaboratory({laboratoryKey:"P:2",subtitle:"Ejemplo"},items).key,"P:2");
});
test("agrupa nombres históricos equivalentes para el filtro de promociones",()=>{
 assert.deepEqual(promotionLaboratoryOptions([{subtitle:"Ejemplo"},{laboratory:"LABORATORIOS Ejemplo S.L."},{laboratory:"Otro"}]),[{key:"EJEMPLO",name:"Ejemplo"},{key:"OTRO",name:"Otro"}]);
});
