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
