export const CLAIM_STATE_LABELS={
 pendiente:"Pendiente de envío",reclamado:"Pendiente de abono",parcial:"Abonado parcialmente",abonado:"Abonado",rechazado:"Rechazado"
};
export const CLAIM_METHOD_LABELS={cuenta:"Abono en cuenta",producto:"Abono en producto",factura:"Descuento en factura",otro:"Otro"};
// La promoción ya es un registro persistente. Mostrar su seguimiento antes de
// materializar el expediente evita altas masivas y duplicar importes históricos.
export function claimTrackingRows(rows,promotions){
 const existing=new Set(rows.filter(r=>r.promotionId).map(r=>String(r.promotionId)));
 const automatic=promotions.filter(p=>p.id!=null&&!existing.has(String(p.id))).map(p=>({
  id:"promotion:"+p.id,promotionId:String(p.id),concept:p.name,
  laboratory:p.laboratory||p.subtitle||"",from:p.start||"",to:p.end||"",
  status:"pendiente",amountCents:null,paidCents:0,automatic:true,
  canRegister:p.managerCanEdit!==false&&["Activa","Finalizada"].includes(p.status),
  updatedAt:p.updatedAt||p.start||""
 }));
 return [...rows,...automatic];
}
export const paymentCents=payments=>(payments||[]).reduce((sum,p)=>sum+p.amountCents,0);
export const CLAIM_MAX_BYTES=15*1024*1024;
export const CLAIM_FILE_ACCEPT=".pdf,.xlsx,.xls,.csv,.zip,.png,.jpg,.jpeg,.docx,.txt";
export function claimAmountCents(value){
 const normalized=String(value??"").trim().replace(",",".");
 if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(normalized))return null;
 const [euros,decimal=""]=normalized.split(".");
 const amount=Number(euros)*100+Number(decimal.padEnd(2,"0"));
 return Number.isSafeInteger(amount)&&amount<=2147483647?amount:null;
}
export function claimAmountInput(cents){
 return Number.isInteger(cents)?(cents/100).toFixed(2):"";
}
export const outstandingCents=row=>row.status==="rechazado"?0:row.amountCents-row.paidCents;
export function claimTotals(rows){
 return rows.reduce((a,r)=>({claimed:a.claimed+r.amountCents,paid:a.paid+r.paidCents,
  pending:a.pending+outstandingCents(r)}),{claimed:0,paid:0,pending:0});
}
export function claimMoney(cents){
 return new Intl.NumberFormat("es-ES",{style:"currency",currency:"EUR"}).format(cents/100);
}
export function validateClaimForm(form,file,editing=false){
 const amount=claimAmountCents(form.amount),paid=claimAmountCents(form.paid);
 if(!form.laboratoryKey)return "Selecciona un laboratorio del maestro.";
 if(form.origin==="manual"&&!form.concept.trim())return "Indica el concepto de la reclamación.";
 if(form.origin==="promotion"&&!form.promotionId)return "Selecciona la promoción.";
 if(form.from&&form.to&&form.from>form.to)return "La fecha de fin no puede ser anterior a la de inicio.";
 if(amount===null||amount<=0)return "Indica un importe a reclamar mayor que cero.";
 if(paid===null||paid>amount)return "El importe abonado no puede superar el importe reclamado.";
 if(form.status==="abonado"?paid!==amount:form.status==="parcial"?paid<=0||paid>=amount:paid!==0)
  return "Revisa el estado y el importe abonado.";
 if(!editing&&!file)return "Adjunta un justificante de la reclamación.";
 if(form.payments){
  if(form.status==="reclamado"&&!form.sentOn&&!form.legacySent)return "Indica la fecha de envío al laboratorio.";
  if(form.status==="pendiente"&&form.sentOn)return "Cambia el estado a pendiente de abono para registrar el envío.";
  if(form.payments.slice(form.savedPaymentCount||0).some(p=>!form.sentOn||p.date<form.sentOn))return "Indica una fecha de envío anterior o igual a los abonos.";
 }
 if(file&&(!file.size||file.size>CLAIM_MAX_BYTES||
    !/\.(pdf|xlsx|xls|csv|zip|png|jpe?g|docx|txt)$/i.test(file.name)))
  return "Selecciona un archivo permitido de hasta 15 MB.";
 return "";
}

// Propuesta a partir del mismo descuento teórico que se incluye en el Excel.
// No equivale por sí sola a una obligación de pago del laboratorio.
export function suggestedClaimCents(lines){
 if(!lines.length)return null;
 let cents=0;
 for(const line of lines){
  if(line.lineDiscount===null||line.lineDiscount===undefined||line.lineDiscount==="")return null;
  const amount=Number(line.lineDiscount);
  if(!Number.isFinite(amount)||amount<0)return null;
  cents+=Math.round(amount*100);
  if(!Number.isSafeInteger(cents)||cents>2147483647)return null;
 }
 return cents>0?cents:null;
}
