import { civilToday, promotionDurationMode, effectivePromotionStatus } from "./promotionLifecycle.js";
// Períodos mensuales de promociones: días completos, incluidos ambos extremos.
const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
const monthPattern=/^(19|20)\d{2}-(0[1-9]|1[0-2])$/;

export function currentPromotionMonth(now=new Date(),timeZone="Europe/Madrid"){
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone,year:"numeric",month:"2-digit"})
  .formatToParts(now);
 const year=parts.find(part=>part.type==="year")?.value;
 const month=parts.find(part=>part.type==="month")?.value;
 return year+"-"+month;
}

export function promotionMonthRange(month){
 if(!monthPattern.test(month||""))return null;
 const [year,number]=month.split("-").map(Number);
 const last=new Date(Date.UTC(year,number,0)).getUTCDate();
 return {from:month+"-01",to:month+"-"+String(last).padStart(2,"0")};
}

export function promotionMonthFromRange(from,to){
 if(!dayPattern.test(from||"")||!dayPattern.test(to||""))return "";
 const month=from.slice(0,7),bounds=promotionMonthRange(month);
 return bounds&&from===bounds.from&&to===bounds.to?month:"";
}

// Solape inclusivo: comienza, acaba o atraviesa el período seleccionado.
export function promotionOverlapsPeriod(promo,from="",to=""){
 if((!from&&!to))return true;
 const start=promo?.start;
 if(!dayPattern.test(start||"")){
  // El Excel puede traer fechas no interpretables: preservar el borrador en
  // el mes en que se importó para que no sea invisible tras recargar la web.
  const uploaded=promo?.importedOn;
  if(String(promo?.source||"").startsWith("Excel")&&
    !Object.keys(promo?.targets||{}).length&&dayPattern.test(uploaded||""))
   return (!from||uploaded>=from)&&(!to||uploaded<=to);
  return false;
 }
 // El archivo tardío no prolonga una campaña con fecha de fin; si se
 // archiva antes, se respeta la fecha de cierre efectiva.
 const endDates=[promo?.end,promo?.closedOn].filter(Boolean);
 if(endDates.some(end=>!dayPattern.test(end)))return false;
 const end=endDates.sort()[0];
 if(end&&start>end)return false;
 // «Hasta agotar existencias» no tiene caducidad por cambio de mes mientras
 // siga abierta. Para una fecha de fin antigua ausente, mantener el límite conocido.
 const last=end||(promotionDurationMode(promo)==="stock"?null:
  (start>civilToday()?start:civilToday()));
 return (!from||!last||last>=from)&&(!to||start<=to);
}

// Seguimiento comparte con Campañas la misma definición de vigencia mensual.
// El año se conserva únicamente para interpretar enlaces históricos ?anio=AAAA.
export function promotionMatchesReportScope(promo,{status="Todos",month="",year="Todos"}={}){
 if(status!=="Todos"&&effectivePromotionStatus(promo)!==status)return false;
 if(month){
  const range=promotionMonthRange(month);
  return Boolean(range&&promotionOverlapsPeriod(promo,range.from,range.to));
 }
 return year==="Todos"||promo?.start?.slice(0,4)===year;
}

// Un cambio de período selecciona todas las campañas compatibles, no sólo
// las seleccionadas en el mes anterior (que puede tener campañas transversales).
export function promotionIdsForReportScope(promotions,scope){
 return promotions.filter(p=>promotionMatchesReportScope(p,scope)).map(p=>p.id);
}
