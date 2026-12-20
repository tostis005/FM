import test from "node:test";
import assert from "node:assert/strict";
import {claimAmountCents,claimTotals,validateClaimForm,suggestedClaimCents} from "./promotionClaimsModel.js";
test("euros a céntimos exactos y formatos españoles",()=>{
 for(const [text,expected] of [["123,45",12345],["11.9",1190],["2",200],["0",0],["1.005",null],["-2",null],["",null],["99999999",null]])
  assert.equal(claimAmountCents(text),expected);
});
test("un abono rechazado no aumenta el pendiente ni se pierde el histórico reclamado",()=>{
 assert.deepEqual(claimTotals([{amountCents:10000,paidCents:4000,status:"parcial"},
 {amountCents:5000,paidCents:0,status:"rechazado"},{amountCents:3000,paidCents:3000,status:"abonado"}]),
 {claimed:18000,paid:7000,pending:6000});
});
test("ambos orígenes requieren justificante e importe",()=>{
 const manual={origin:"manual",concept:"Fuera del listado",laboratoryKey:"P:123",amount:"12,50",paid:"0",status:"pendiente"};
 const file={name:"factura.pdf",size:10};
 assert.equal(validateClaimForm(manual,file),"");
 assert.match(validateClaimForm(manual,null),/justificante/);
 assert.equal(validateClaimForm(manual,null,true),"");
 const linked={...manual,origin:"promotion",promotionId:"p1",concept:""};
 assert.equal(validateClaimForm(linked,file),"");
 assert.match(validateClaimForm({...linked,amount:""},file),/importe/);
 assert.match(validateClaimForm({...manual,paid:"1"},file),/estado/);
});

test("importe propuesto se calcula de los descuentos del Excel y no de las ventas netas",()=>{
 assert.equal(suggestedClaimCents([{lineDiscount:12.45,net:100},{lineDiscount:2.55,net:30}]),1500);
 assert.equal(suggestedClaimCents([{lineDiscount:null}]),null);
 assert.equal(suggestedClaimCents([{lineDiscount:0}]),null);
});
