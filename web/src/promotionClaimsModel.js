export const CLAIM_STATE_LABELS={
 pendiente:"Pendiente de envío",reclamado:"Pendiente de abono",parcial:"Abonado parcialmente",abonado:"Abonado",rechazado:"Rechazado"
};
export const CLAIM_METHOD_LABELS={cuenta:"Abono en cuenta",producto:"Abono en producto",factura:"Descuento en factura",otro:"Otro"};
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
export const outstandingCents=row=>row.status==="rechazado"?0:row.amountCents==null?null:Math.max(0,row.amountCents-row.paidCents);
export function claimTotals(rows){
 return rows.reduce((a,r)=>({claimed:a.claimed+(r.amountCents??0),paid:a.paid+r.paidCents,
  pending:a.pending+(outstandingCents(r)??0)}),{claimed:0,paid:0,pending:0});
}
export function claimMoney(cents){
 return new Intl.NumberFormat("es-ES",{style:"currency",currency:"EUR"}).format(cents/100);
}
export function validateClaimForm(form,file,editing=false){
 const amount=claimAmountCents(form.amount),paid=form.status==="abonado"?amount:claimAmountCents(form.paid);
 if(!form.laboratoryKey&&(form.origin==="manual"||!form.laboratory&&form.status!=="pendiente"))return "Selecciona un laboratorio del maestro.";
 if(form.origin==="manual"&&!form.concept.trim())return "Indica el concepto del abono.";
 if(form.origin==="promotion"&&!form.promotionId)return "No se encontró la promoción.";
 if(form.from&&form.to&&form.from>form.to)return "La fecha de fin no puede ser anterior a la de inicio.";
 if(String(form.amount??"").trim()&&(amount===null||amount<=0))return "Indica un importe válido mayor que cero.";
 if(paid===null||paid>(amount??0))return "El importe abonado no puede superar el importe reclamado.";
 if(form.status==="abonado"?amount===null||paid!==amount:form.status==="parcial"?paid<=0||paid>=amount:paid!==0)
  return "Revisa el estado y el importe abonado.";
 if(paid<paymentCents(form.payments))return "El importe abonado no puede ser inferior a los pagos del historial.";
 const hasFile=Boolean(file||form.fileName);
 const hasSent=Boolean(form.sentOn||form.originalSentOn||(editing&&form.originalStatus&&form.originalStatus!=="pendiente"&&form.fileName));
 if(["reclamado","parcial","abonado"].includes(form.status)&&(!hasFile||!hasSent))
  return "Adjunta un justificante e indica la fecha de envío al laboratorio.";
 if(form.status==="rechazado"&&form.sentOn&&!hasFile)return "Adjunta el justificante del envío al laboratorio.";
 if(form.status==="pendiente"&&(form.sentOn||form.originalSentOn))return "El abono ya tiene fecha de envío.";
 if(form.sentOn&&(form.payments||[]).some(p=>p.date<form.sentOn))return "La fecha de envío no puede ser posterior a un abono del historial.";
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

