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
test("los pendientes se pueden crear sin importe o archivo; el envío requiere justificante",()=>{
 const manual={origin:"manual",concept:"Fuera del listado",laboratoryKey:"P:123",amount:"",paid:"0",status:"pendiente"};
 const file={name:"factura.pdf",size:10};
 assert.equal(validateClaimForm(manual,null),"");
 const linked={...manual,origin:"promotion",promotionId:"p1",laboratoryKey:""};
 assert.equal(validateClaimForm(linked,null,true),"");
 const sent={...manual,status:"reclamado",sentOn:"2026-12-10"};
 assert.match(validateClaimForm(sent,null),/justificante/);
 assert.equal(validateClaimForm(sent,file),"");
 assert.equal(validateClaimForm({...sent,amount:"100",status:"abonado"},file),"");
 assert.match(validateClaimForm({...sent,status:"abonado"},file),/importe/);
 assert.equal(validateClaimForm({...sent,amount:"100",paid:"50",status:"parcial"},file),"");
 assert.match(validateClaimForm({...sent,amount:"100",paid:"50",status:"parcial",payments:[{amountCents:6000}]},file),/historial/);
});

test("importe propuesto se calcula de los descuentos del Excel y no de las ventas netas",()=>{
 assert.equal(suggestedClaimCents([{lineDiscount:12.45,net:100},{lineDiscount:2.55,net:30}]),1500);
 assert.equal(suggestedClaimCents([{lineDiscount:null}]),null);
 assert.equal(suggestedClaimCents([{lineDiscount:0}]),null);
});

test("los importes por determinar no se muestran ni suman como deuda conocida",()=>{
 const rows=[{amountCents:null,paidCents:0,status:"pendiente"},{amountCents:500,paidCents:100,status:"parcial"}];
 assert.deepEqual(claimTotals(rows),{claimed:500,paid:100,pending:400});
});
