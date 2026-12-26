import test from "node:test";
import assert from "node:assert/strict";
import {normalizeClaimBody,parseClaimUpload,claimFileName,claimPaymentsValid,claimDocumentValid} from "./promotionClaimsRules.js";
const body={id:"4a2d178e-bcfb-4368-8ee8-d91bd9dab205",concept:"Promoción externa",
 laboratoryKey:"P:21",amountCents:12345,paidCents:0,status:"pendiente",notes:"Factura diciembre",
 from:"2026-12-01",to:"2026-12-31"};
const upload=(metadata,bytes=Buffer.from("pdf"))=>({body:bytes,get:()=>encodeURIComponent(JSON.stringify(metadata))});
test("manual con maestro, importe exacto y justificante cuando se envía",()=>{
 assert.ok(normalizeClaimBody(body));
 assert.ok(parseClaimUpload({body}));
 const parsed=parseClaimUpload(upload({...body,fileName:"Liquidación.pdf"}));
 assert.equal(parsed.data.promotionId,null);
 assert.equal(parsed.data.amountCents,12345);
 assert.equal(parsed.file.name,"Liquidación.pdf");
});
test("reclamación desde promoción tiene identificador y nombre del servidor",()=>{
 const parsed=parseClaimUpload(upload({...body,concept:"",promotionId:"campaign-1",fileName:"Ventas.xlsx"}));
 assert.equal(parsed.data.promotionId,"campaign-1");
});
test("edición sin re-subir archivo conserva comprobación de revisión",()=>{
 assert.ok(parseClaimUpload({body:{...body,revision:1}},{editing:true}));
 assert.equal(parseClaimUpload({body},{editing:true}),null);
});
test("rechaza datos incoherentes, estados e importes inválidos",()=>{
 for(const bad of [{laboratoryKey:"no-lab"},{amountCents:0},{paidCents:1},{amountCents:1.5},
  {status:"abonado"},{status:"parcial",paidCents:12345},{status:"otro"},
  {from:"2026-02-31"},{from:"2027-01-01"},{concept:""}])
  assert.equal(normalizeClaimBody({...body,...bad}),null,JSON.stringify(bad));
 assert.ok(normalizeClaimBody({...body,status:"abonado",paidCents:12345}));
 assert.ok(normalizeClaimBody({...body,status:"parcial",paidCents:5000}));
});
test("rechaza adjunto vacío, demasiado grande, nombre de ruta y extensiones ejecutables",()=>{
 for(const fileName of ["../archivo.pdf","bad.exe","bad\n.pdf","foo/archivo.xlsx",""]){
  assert.equal(claimFileName(fileName),null);
  assert.equal(parseClaimUpload(upload({...body,fileName})),null);
 }
 assert.equal(parseClaimUpload(upload({...body,fileName:"archivo.pdf"},Buffer.alloc(0))),null);
 assert.equal(parseClaimUpload(upload({...body,fileName:"archivo.pdf"},Buffer.alloc(15*1024*1024+1))),null);
});

test("abonos nuevos requieren fecha, método, importe y preservan el histórico",()=>{
 const a={date:"2026-12-15",method:"cuenta",amountCents:5000};
 const b={date:"2026-12-18",method:"producto",amountCents:7345};
 const normalized=normalizeClaimBody({...body,status:"parcial",paidCents:5000,sentOn:"2026-12-12",payments:[a]});
 assert.ok(claimPaymentsValid(normalized));
 assert.equal(claimPaymentsValid({...normalized,sentOn:null}),false);
 assert.equal(claimPaymentsValid({...normalized,paidCents:6000}),false);
 const stored={paidCents:5000,sentOn:"2026-12-12",payments:[a]};
 assert.ok(claimPaymentsValid({...normalized,status:"abonado",paidCents:12345,payments:[a,b]},stored));
 assert.equal(claimPaymentsValid({...normalized,status:"abonado",paidCents:12345,payments:[{...a,method:"otro"},b]},stored),false);
 assert.equal(normalizeClaimBody({...body,payments:[{...a,method:"invalid"}]}),null);
 assert.ok(claimPaymentsValid({...normalized,status:"parcial",paidCents:5000,payments:[],sentOn:null},{paidCents:5000,payments:[]}));
});


test("registro pendiente sin importe, envío con justificante y actualización simple de saldo",()=>{
 const auto={...body,promotionId:"promo1",laboratoryKey:null,amountCents:null};
 assert.ok(normalizeClaimBody(auto));
 assert.ok(normalizeClaimBody({...body,amountCents:null}));
 const sent=normalizeClaimBody({...body,status:"reclamado",amountCents:null,sentOn:"2026-12-10"});
 assert.ok(sent);
 assert.equal(claimDocumentValid(sent,null),false);
 assert.ok(claimDocumentValid(sent,{name:"prueba.pdf"}));
 const paid=normalizeClaimBody({...body,status:"abonado",paidCents:12345,sentOn:"2026-12-10"});
 assert.ok(claimPaymentsValid(paid,{payments:[{date:"2026-12-15",method:"cuenta",amountCents:5000}],paidCents:5000}));
 assert.ok(claimDocumentValid(paid,null,{fileName:"prueba.pdf",sentOn:"2026-12-10"}));
 assert.equal(claimPaymentsValid({...paid,paidCents:4000},{payments:[{date:"2026-12-15",method:"cuenta",amountCents:5000}]}),false);
 assert.equal(normalizeClaimBody({...paid,amountCents:null}),null);
});
