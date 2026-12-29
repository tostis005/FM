// Los límites son fechas ISO (días inclusivos). Solo un mes completo puede
// sustituirse por un consolidado mensual. Una cobertura ausente nunca significa cero.
const DAY=86400000;
const iso=t=>new Date(t).toISOString().slice(0,10);
const shift=(d,n)=>iso(Date.parse(d)+n*DAY);
const nextMonth=d=>iso(Date.UTC(+d.slice(0,4),+d.slice(5,7),1));
export const sellOutMonthEnd=mon=>shift(nextMonth(mon+"-01"),-1);

// v4 se publica mes a mes. v3 es únicamente respaldo durante el precalentado.
export function sellOutSegments(from,to,legacy,recent,months=[]){
 const available=new Set(months.map(m=>typeof m==="string"?m:m.mon));
 const result=[];
 for(let lo=from;lo<=to;){
  const month=lo.slice(0,7),last=sellOutMonthEnd(month),hi=last<to?last:to;
  const complete=lo.endsWith("-01")&&hi===last;
  const version=complete&&available.has(month)?4:
   complete&&legacy&&lo>=legacy.lo&&hi<=legacy.hi?3:0;
  const prev=result.at(-1);
  if(prev&&((prev.version|| (prev.cached?3:0))===version))prev.to=hi;
  else result.push({from:lo,to:hi,...(version?{cached:true}:{}),...(version===4?{version:4}:{})});
  lo=shift(hi,1);
 }
 return result.flatMap(part=>{
  if(!recent||part.cached||part.from>recent.lo||part.to<recent.hi)return [part];
  return [...(part.from<recent.lo?[{from:part.from,to:shift(recent.lo,-1)}]:[]),
   {from:recent.lo,to:recent.hi,recent:true},
   ...(part.to>recent.hi?[{from:shift(recent.hi,1),to:part.to}]:[])];
 });
}

// Primero los huecos que v3 no cubre. Renovar el último mes cerrado con
// mayor frecuencia y rotar los demás (cada 48h) para recoger rectificaciones.
export function planSellOutMonths(months,{once=false,limit=4}={}){
 const candidates=months.map((m,i)=>{
  const age=m.age==null?Infinity:Number(m.age);
  const missing=!m.matches||m.age==null;
  const due=once||missing||age>=(i===0?3:i===1?12:48);
  const priority=missing&&!m.legacy?0:missing?1:i===0?2:i===1?3:4;
  return {...m,age,due,priority};
 }).filter(m=>m.due);
 return candidates.sort((a,b)=>a.priority-b.priority||(b.age-a.age)||b.mon.localeCompare(a.mon))
  .slice(0,once?undefined:limit).map(m=>m.mon);
}

// Los lotes siguen siendo pequeños incluso durante el precalentado. Si un
// candidato falla no saturamos PostgreSQL con reintentos inmediatos.
export function sellOutWarmupDelay({missing=0,advanced=0}={}){
 return missing>0?(advanced>0?10000:120000):1800000;
}
