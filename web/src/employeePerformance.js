// No sumar importes parciales cuando falta PVP histórico.
function total(rows,key){
 return rows.every(row=>Number.isFinite(row[key]))?
  rows.reduce((sum,row)=>sum+row[key],0):null;
}
function metrics(sales,units,tickets){
 return {sales,units,tickets,
  average:tickets>0&&sales!=null?sales/tickets:null,
  unitsPerTicket:tickets>0&&units!=null?units/tickets:null};
}
export function summary(rows){
 return {name:"Total",pharmacy:"",sellerId:"",
  ...metrics(total(rows,"sales"),total(rows,"units"),total(rows,"tickets"))};
}
export function performanceRows(records){
 const totals=new Map();
 for(const row of records){
  const previous=totals.get(row.pharmacyId);
  totals.set(row.pharmacyId,previous===null||row.sales==null?null:(previous??0)+row.sales);
 }
 return records.map(row=>{
  const siteSales=totals.get(row.pharmacyId);
  const code=String(row.sellerId??"").trim();
  return {...row,name:code?row.sellerName||code:"Sin vendedor",
   ...metrics(row.sales,row.units,row.tickets),
   share:siteSales>0?100*row.sales/siteSales:null};
 });
}

export const employeeKey=row=>JSON.stringify([String(row.pharmacyId),String(row.sellerId??"").trim()]);
// Comparar exactamente las mismas fechas del año anterior (29/2 -> 28/2).
export function previousYear(period){
 if(!period.valid)return period;
 const shift=value=>{
  const [y,m,d]=value.split("-").map(Number);
  const day=Math.min(d,new Date(Date.UTC(y-1,m,0)).getUTCDate());
  return new Date(Date.UTC(y-1,m-1,day)).toISOString().slice(0,10);
 };
 return {...period,from:shift(period.from),to:shift(period.to)};
}
export function monthKeys(period){
 if(!period.valid)return [];
 const date=new Date(period.from.slice(0,7)+"-01T00:00:00Z");
 const months=[];
 while(date.toISOString().slice(0,7)<=period.to.slice(0,7)){
  months.push(date.toISOString().slice(0,7));
  date.setUTCMonth(date.getUTCMonth()+1);
 }
 return months;
}
function groupRecords(records,key){
 const groups=new Map();
 for(const row of records){
  const k=key(row);
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(row);
 }
 return [...groups.values()].map(group=>({...group[0],...summary(group),
  name:group[0].sellerName||group[0].sellerId||"Sin vendedor",
  pharmacy:group[0].pharmacy,sellerId:group[0].sellerId}));
}
export function employeeTotals(records){
 return performanceRows(groupRecords(records.filter(r=>r.kind==="total"),employeeKey));
}
export function categoryMatrix(records,kind="family"){
 const families=[...new Set(records.filter(r=>r.kind===kind).map(r=>r.family))]
  .sort((a,b)=>a==="Sin clasificar"?1:b==="Sin clasificar"?-1:a.localeCompare(b,"es"));
 const entries=groupRecords(records.filter(r=>r.kind===kind),r=>JSON.stringify([employeeKey(r),r.family]));
 const rows=employeeTotals(records).map(r=>({...r,categories:Object.create(null)}));
 const keyed=new Map(rows.map(r=>[employeeKey(r),r]));
 for(const r of entries){const row=keyed.get(employeeKey(r));if(row)row.categories[r.family]=r;}
 return {families,rows};
}
export function employeeEvolution(current,previous,period,key){
 const buckets=(records)=>new Map(groupRecords(records.filter(r=>r.kind==="total"&&employeeKey(r)===key),r=>r.month)
  .map(r=>[r.month,r]));
 const a=buckets(current),b=buckets(previous);
 return monthKeys(period).map(month=>{
  const prior=(Number(month.slice(0,4))-1)+month.slice(4);
  return {month,priorMonth:prior,label:month.slice(5)+"/"+month.slice(2,4),
   current:a.get(month)?.average??null,previous:b.get(prior)?.average??null};
 });
}
export function difference(current,previous){
 return Number.isFinite(current)&&Number.isFinite(previous)?current-previous:null;
}

// Ranking por columna sobre todos los empleados del período/farmacias elegidos.
// Empates a céntimos comparten puesto; no premiar ventas nulas, cero o negativas,
// ni movimientos sin vendedor identificado.
export function categoryRanks(rows,categories){
 return new Map(categories.map(category=>{
  const values=rows.filter(r=>String(r.sellerId??"").trim()&&Number.isFinite(r.categories[category]?.sales)&&Math.round(r.categories[category].sales*100)>0)
   .map(r=>[employeeKey(r),Math.round(r.categories[category].sales*100)]);
  const top=[...new Set(values.map(([,v])=>v))].sort((a,b)=>b-a).slice(0,3);
  return [category,new Map(values.filter(([,v])=>top.includes(v)).map(([key,v])=>[key,top.indexOf(v)+1]))];
 }));
}
