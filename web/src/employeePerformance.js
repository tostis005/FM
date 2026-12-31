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
const categorySiteKey=(site,name)=>JSON.stringify([String(site),name]);
// Las farmacias tienen IDs locales; sólo unificar variantes tipográficas del
// mismo nombre si no hay dos categorías distintas con esa clave en una farmacia.
const categoryLabelKey=name=>String(name).replace(/^\s*\d{1,3}[. :\-]+/,"")
 .normalize("NFD").replace(/\p{Diacritic}/gu,"").toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
function catalogIndex(catalog,site){
 if(!Array.isArray(catalog))return null;
 const local=new Map(),ambiguous=new Set(),labels=new Map();
 for(const c of catalog){
  const key=categoryLabelKey(c.name),k=categorySiteKey(c.pharmacyId,key);
  if(local.has(k)&&local.get(k)!==String(c.categoryId))ambiguous.add(key);
  local.set(k,String(c.categoryId));
  const old=labels.get(key);
  if(!old||c.name.length<old.length||(c.name.length===old.length&&c.name.localeCompare(old,"es")<0))labels.set(key,c.name);
 }
 const raw=catalog.filter(c=>site==null||String(c.pharmacyId)===String(site));
 const entries=raw.map(c=>({...c,name:ambiguous.has(categoryLabelKey(c.name))?c.name:labels.get(categoryLabelKey(c.name))}));
 return {names:[...new Set(entries.map(c=>c.name))],sites:new Set(entries.map(c=>categorySiteKey(c.pharmacyId,c.name))),entries,
  rawNames:new Map(raw.map((c,i)=>[categorySiteKey(c.pharmacyId,c.name),entries[i].name])),
  ids:new Map(entries.map(c=>[categorySiteKey(c.pharmacyId,String(c.categoryId)),c.name]))};
}
function linkedCategoryRecords(records,kind,master){
 return records.filter(r=>r.kind===kind).flatMap(r=>{
  if(!master)return [r];
  // El nombre del maestro puede cambiar entre el cierre y la consulta.
  const name=r.categoryId!=null?master.ids.get(categorySiteKey(r.pharmacyId,String(r.categoryId))):
   master.rawNames.get(categorySiteKey(r.pharmacyId,r.family));
  return name==null?[]:[{...r,family:name}];
 });
}
function unlinkedSites(records,linked,master){
 if(!master)return new Set();
 const sites=new Set(master.entries.map(c=>String(c.pharmacyId)));
 const matched=new Set(linked.map(r=>String(r.pharmacyId)));
 return new Set(records.filter(r=>r.kind==="total"&&r.tickets>0&&sites.has(String(r.pharmacyId))&&!matched.has(String(r.pharmacyId))).map(r=>String(r.pharmacyId)));
}
export function categoryLinkWarning(records,catalog){
 const master=catalogIndex(catalog);
 return unlinkedSites(records,linkedCategoryRecords(records,"category",master),master).size>0;
}
export function categoryMatrix(records,kind="family",catalog){
 const master=kind==="category"?catalogIndex(catalog):null;
 const categoryRecords=linkedCategoryRecords(records,kind,master);
 const unlinked=unlinkedSites(records,categoryRecords,master);
 const families=(master?master.names:[...new Set(categoryRecords.map(r=>r.family))])
  .sort((a,b)=>a==="Sin clasificar"?1:b==="Sin clasificar"?-1:a.localeCompare(b,"es"));
 const entries=groupRecords(categoryRecords,r=>JSON.stringify([employeeKey(r),r.family]));
 const rows=employeeTotals(records).map(r=>({...r,categories:Object.create(null)}));
 const keyed=new Map(rows.map(r=>[employeeKey(r),r]));
 // Sólo un cero cuando la categoría existe en esa farmacia y no hay ventas
 // vinculadas. Una categoría ausente del maestro local sigue siendo desconocida.
 const linkedSites=new Set(categoryRecords.map(r=>String(r.pharmacyId)));
 for(const row of rows)for(const name of families){
  const site=String(row.pharmacyId);
  if(master?!unlinked.has(site)&&master.sites.has(categorySiteKey(site,name)):linkedSites.has(site))row.categories[name]=metrics(0,0,0);
 }
 for(const r of entries){const row=keyed.get(employeeKey(r));if(row)row.categories[r.family]=r;}
 return {families,rows};
}
export function employeeEvolution(current,previous,period,key,metric="average"){
 const buckets=(records)=>new Map(groupRecords(records.filter(r=>r.kind==="total"&&(!key||employeeKey(r)===key)),r=>r.month)
  .map(r=>[r.month,r]));
 const a=buckets(current),b=buckets(previous);
 return monthKeys(period).map(month=>{
  const prior=(Number(month.slice(0,4))-1)+month.slice(4);
  return {month,priorMonth:prior,label:month.slice(5)+"/"+month.slice(2,4),
   current:a.get(month)?.[metric]??null,previous:b.get(prior)?.[metric]??null};
 });
}
export function difference(current,previous){
 return Number.isFinite(current)&&Number.isFinite(previous)?current-previous:null;
}

// Ranking por columna sobre todos los empleados del período/farmacias elegidos.
// Empates a céntimos comparten puesto; no premiar ventas nulas, cero o negativas,
// ni movimientos sin vendedor identificado.
export function categoryRanks(rows,categories,metric="sales"){
 return new Map(categories.map(category=>{
  const values=rows.filter(r=>String(r.sellerId??"").trim()&&Number.isFinite(r.categories[category]?.[metric])&&Math.round(r.categories[category][metric]*100)>0)
   .map(r=>[employeeKey(r),Math.round(r.categories[category][metric]*100)]);
  const top=[...new Set(values.map(([,v])=>v))].sort((a,b)=>b-a).slice(0,3);
  return [category,new Map(values.filter(([,v])=>top.includes(v)).map(([key,v])=>[key,top.indexOf(v)+1]))];
 }));
}

export function growth(current,previous){
 return Number.isFinite(current)&&Number.isFinite(previous)&&previous>0?100*(current-previous)/previous:null;
}
// El código de vendedor es local a la farmacia. Nunca fusionar dos códigos
// iguales de establecimientos distintos sin un maestro de personal común.
export function compareEmployees(current,previous,onlyCurrent=false){
 const a=new Map(current.map(r=>[employeeKey(r),r])),b=new Map(previous.map(r=>[employeeKey(r),r]));
 const keys=onlyCurrent?[...a.keys()]:[...new Set([...a.keys(),...b.keys()])];
 return keys.map(key=>{
  const now=a.get(key),prior=b.get(key),row={...(now||prior),hasCurrent:!!now,hasPrior:!!prior};
  for(const field of ["sales","tickets","average","units","unitsPerTicket","share"]){
   row[field]=now?.[field]??null;
   row[field+"Prior"]=prior?.[field]??null;
   row[field+"Change"]=difference(now?.[field],prior?.[field]);
   row[field+"Growth"]=growth(now?.[field],prior?.[field]);
  }
  return row;
 });
}
const normalizedCategory=name=>String(name).normalize("NFD").replace(/\p{Diacritic}/gu,"").toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
const primaryNames=["DERMOCOSMETICA","CAPILAR","CORPORAL","INFANTIL","ORTOPEDIA BOTIQUIN","DENTAL","COMPLEMENTOS ORALES","COMPLEMENTOS ALIMENTICIOS"];
// El servidor ya limita las categorías al primer nivel comercial activo. El nombre únicamente
// sirve para conservar el orden del Excel, nunca para excluir categorías.
export function orderCategories(names){
 const order=new Map(primaryNames.map((n,i)=>[n,i]));
 const rank=n=>order.get(normalizedCategory(n))??Infinity;
 return [...names].sort((a,b)=>(rank(a)-rank(b))||a.localeCompare(b,"es"));
}
export function selectCategories(options,selection){
 const selected=options.filter(name=>selection?.includes(name));
 return orderCategories(selected.length?selected:options);
}
export function categoryComparison(current,previous,{key,kind="category",catalog,priorCatalog,priorReady=true}={}){
 const pharmacy=key?JSON.parse(key)[0]:null;
 const master=kind==="category"?catalogIndex(catalog,pharmacy):null;
 const priorMaster=kind==="category"?catalogIndex(priorCatalog,pharmacy):null;
 const totals=(records,lookup)=>{
  const linked=linkedCategoryRecords(records,kind,lookup);
  const categories=linked.filter(r=>!key||employeeKey(r)===key);
  const missing=unlinkedSites(records,linked,lookup);
  return {values:new Map(groupRecords(categories,r=>r.family).map(r=>[r.family,r])),
   unknown:name=>lookup?.entries.some(c=>c.name===name&&missing.has(String(c.pharmacyId)))};

 };
 const a=totals(current,master),b=totals(previous,priorMaster);
 const names=master?master.names:[...new Set([...a.values.keys(),...b.values.keys()])];
 return names.sort((x,y)=>x.localeCompare(y,"es")).map(name=>{
  const now=a.unknown(name)?null:a.values.get(name)??(master?.names.includes(name)?metrics(0,0,0):null);
  const prior=priorReady&&!b.unknown(name)?(b.values.get(name)??(priorMaster?.names.includes(name)?metrics(0,0,0):null)):null;
  return {name,sales:now?.sales??null,priorSales:prior?.sales??null,
   variation:difference(now?.sales,prior?.sales),growth:growth(now?.sales,prior?.sales),
   tickets:now?.tickets??null,priorTickets:prior?.tickets??null,
   average:now?.average??null,priorAverage:prior?.average??null};
 });
}

export function comparisonSummary(rows){
 const aggregate=(prior)=>{
  const active=rows.filter(r=>prior?r.hasPrior:r.hasCurrent);
  if(!active.length)return {};
  return summary(active.map(r=>Object.fromEntries(["sales","units","tickets"].map(k=>[k,r[prior?k+"Prior":k]]))));
 };
 const actual=aggregate(false),historical=aggregate(true),row={name:"Total",pharmacy:"",sellerId:""};
 for(const field of ["sales","tickets","average","units","unitsPerTicket"]){
  row[field]=actual[field]??null;row[field+"Prior"]=historical[field]??null;
  row[field+"Change"]=difference(actual[field],historical[field]);
  row[field+"Growth"]=growth(actual[field],historical[field]);
 }
 return row;
}

// Filtro único de categoría/familia: los tickets de una agrupación son los
// documentos que contienen esa agrupación, nunca la suma de varias columnas.
// Reutilizar los totales de origen cuando no hay filtro.
export function scopedEmployeeRecords(records,{kind="category",catalog,group=""}={}){
 const totals=groupRecords(records.filter(r=>r.kind==="total"),r=>JSON.stringify([employeeKey(r),r.month]));
 if(!group)return totals;
 const master=kind==="category"?catalogIndex(catalog):null;
 const linked=linkedCategoryRecords(records,kind,master);
 const unavailable=unlinkedSites(records,linked,master);
 const linkedSites=new Set(linked.map(r=>String(r.pharmacyId)));
 const key=r=>JSON.stringify([employeeKey(r),r.month]);
 const selected=new Map(groupRecords(linked.filter(r=>r.family===group),key).map(r=>[key(r),r]));
 return totals.map(r=>{
  const found=selected.get(key(r)),site=String(r.pharmacyId);
  const known=master?master.sites.has(categorySiteKey(site,group))&&!unavailable.has(site):linkedSites.has(site);
  const value=found?metrics(found.sales,found.units,found.tickets):known?metrics(0,0,0):metrics(null,null,null);
  return {...r,...value,kind:"total",family:null,categoryId:null};
 });
}
export function employeeGroupOptions(records,kind,catalog){
 const master=kind==="category"?catalogIndex(catalog):null;
 const names=master?master.names:[...new Set(linkedCategoryRecords(records,kind,null).map(r=>r.family).filter(Boolean))];
 return kind==="category"?orderCategories(names):names.sort((a,b)=>a.localeCompare(b,"es"));
}
export function filterEmployeeRecords(records,keys){
 const selected=new Set(keys);
 return records.filter(r=>selected.has(employeeKey(r)));
}
export function reportCategoryComparison(current,previous,{kind="category",catalog,priorCatalog,groups,keys,priorReady,
 matrix=categoryMatrix(current,kind,catalog),priorMatrix=priorReady?categoryMatrix(previous,kind,priorCatalog):null}){
 // Una pasada por período. Las celdas de la matriz ya diferencian
 // categorías desconocidas de categorías sin movimientos.
 const collect=m=>m?categoryMatrixSummary(filterEmployeeRecords(m.rows,keys),m.families).categories:{};
 const now=collect(matrix),before=priorMatrix&&priorReady?collect(priorMatrix):Object.create(null);
 return groups.map(name=>{
  const a=now[name]||{},b=before[name]||{};
  return {name,sales:a.sales??null,priorSales:b.sales??null,variation:difference(a.sales,b.sales),growth:growth(a.sales,b.sales),
   tickets:a.tickets??null,priorTickets:b.tickets??null,average:a.average??null,priorAverage:b.average??null};
 });
}
export function reportComparisonSummary(rows,allCurrent,allPrior,priorReady){
 const out=comparisonSummary(rows);
 const sites=new Set(rows.map(r=>String(r.pharmacyId)));
 const denominator=items=>summary(items.filter(r=>sites.has(String(r.pharmacyId)))).sales;
 const share=(amount,base)=>Number.isFinite(amount)&&base>0?100*amount/base:null;
 const setEmpty=(prior)=>{
  if(rows.some(r=>prior?r.hasPrior:r.hasCurrent))return;
  const suffix=prior?"Prior":"";
  for(const field of ["sales","tickets","units"])out[field+suffix]=0;
 };
 setEmpty(false);if(priorReady)setEmpty(true);
 for(const field of ["sales","tickets","average","units","unitsPerTicket"]){
  out[field+"Change"]=difference(out[field],out[field+"Prior"]);
  out[field+"Growth"]=growth(out[field],out[field+"Prior"]);
 }
 out.share=share(out.sales,denominator(allCurrent));
 out.sharePrior=priorReady?share(out.salesPrior,denominator(allPrior)):null;
 return out;
}
export function categoryMatrixSummary(rows,names){
 const categories=Object.create(null);
 for(const name of names){
  const cells=rows.map(r=>r.categories[name]);
  const sum=field=>cells.every(x=>Number.isFinite(x?.[field]))?cells.reduce((acc,x)=>acc+x[field],0):null;
  categories[name]=metrics(sum("sales"),sum("units"),sum("tickets"));
 }
 return {name:"Total",pharmacy:"",sellerId:"",categories};
}

// Las referencias nunca se recalculan sobre los empleados visibles. Para cada
// farmacia se usan sus documentos y el PVP, con el mismo filtro de categoría.
// La referencia conjunta pondera todos los tickets de las farmacias elegidas.
function benchmarkValues(actual,prior,priorReady){
 const a=summary(actual),b=priorReady?summary(prior):{};
 return {pharmacyAverage:a.average,pharmacyTickets:a.tickets,
  pharmacyAveragePrior:b.average??null,pharmacyTicketsPrior:b.tickets??null};
}
export function employeeBenchmarks(rows,allCurrent,allPrior,priorReady){
 const currentAll=summary(allCurrent),previousAll=priorReady?summary(allPrior):{};
 const bySite=items=>{
  const map=new Map();
  for(const item of items){
   const site=String(item.pharmacyId);
   if(!map.has(site))map.set(site,[]);
   map.get(site).push(item);
  }
  return map;
 };
 const current=bySite(allCurrent),previous=bySite(allPrior);
 return rows.map(row=>({...row,...benchmarkValues(current.get(String(row.pharmacyId))||[],previous.get(String(row.pharmacyId))||[],priorReady),
  groupAverage:currentAll.average,groupAveragePrior:previousAll.average??null}));
}
export function employeeBenchmarkSummary(rows,allCurrent,allPrior,priorReady){
 const sites=new Set(rows.map(r=>String(r.pharmacyId)));
 return {...reportComparisonSummary(rows,allCurrent,allPrior,priorReady),
  ...benchmarkValues(allCurrent.filter(r=>sites.has(String(r.pharmacyId))),allPrior.filter(r=>sites.has(String(r.pharmacyId))),priorReady),
  groupAverage:summary(allCurrent).average,groupAveragePrior:priorReady?summary(allPrior).average:null};
}

// Cada segmento viene agregado por documento en SQL. No sumar tickets entre
// categorías ni segmentos: un documento mixto pertenece a ambos segmentos.
export function employeeSegmentSummary(records,catalog,group,keys,scopeRecords){
 const selected=new Set(keys),master=group?catalogIndex(catalog):null;
 const relevant=records.filter(r=>(group?r.kind==="category_segment"&&master?.ids.get(categorySiteKey(r.pharmacyId,String(r.categoryId)))===group:r.kind==="segment")&&selected.has(employeeKey(r)));
 const missing=scopeRecords.some(r=>selected.has(employeeKey(r))&&!Number.isFinite(r.tickets));
 const result={};
 for(const segment of ["MEDICACION","PARAFARMACIA","SIN_DETERMINAR"]){
  const rows=relevant.filter(r=>r.family===segment);
  result[segment]=missing?metrics(null,null,null):summary(rows);
 }
 return {...result,unclassified:relevant.some(r=>r.family==="SIN_DETERMINAR"&&r.tickets>0),incomplete:missing};
}

// Los cierres ya cuentan documentos distintos por segmento. Agrupar una vez
// por mes y vendedor evita recorrer todo el histórico por cada empleado.
export function segmentReport(records,catalog,group,keys,scope,yearOffset=0){
 const selected=new Set(keys),index=group?catalogIndex(catalog):null;
 const base=filterEmployeeRecords(scope,keys);
 const segments=records.filter(r=>(group?
  r.kind==="category_segment"&&index?.ids.get(categorySiteKey(r.pharmacyId,String(r.categoryId)))===group:r.kind==="segment")&&selected.has(employeeKey(r)));
 const dimensions=["Consolidado","MEDICACION","PARAFARMACIA"];
 const buckets=(rows,getKey)=>{
  const map=new Map();
  for(const r of rows){
   const k=getKey(r);
   if(!map.has(k))map.set(k,[]);
   map.get(k).push(r);
  }
  return map;
 };
 function by(getKey){
  const parts=buckets(segments,getKey);
  return new Map([...buckets(base,getKey)].map(([k,items])=>{
   const full=summary(items);
   const result=dimensions.map((id,i)=>{
    const rows=i?(parts.get(k)||[]).filter(r=>r.family===id):items;
    return {...items[0],...(!i?full:full.tickets==null?metrics(null,null,null):summary(rows)),
     name:items[0].sellerName||items[0].sellerId||"Sin vendedor",pharmacy:items[0].pharmacy,
     sellerId:items[0].sellerId,segment:id,kind:"total"};
   });
   return [k,result];
  }));
 }
 return {monthly:by(r=>String(Number(r.month.slice(0,4))+yearOffset)+r.month.slice(4)),employees:by(employeeKey),total:by(()=>"all")};
}
export function segmentComparisons(a,b,dimension){
 return [...new Set([...a[dimension].keys(),...b[dimension].keys()])].sort().flatMap(key=>{
  const now=a[dimension].get(key),prior=b[dimension].get(key);
  return (now||prior).map((r,i)=>{
   const x=now?.[i]||{},y=prior?.[i]||{};
   return {id:JSON.stringify([key,i]),name:r.name,pharmacy:r.pharmacy,segment:r.segment,period:key,
    sales:x.sales??null,priorSales:y.sales??null,growth:growth(x.sales,y.sales),
    tickets:x.tickets??null,priorTickets:y.tickets??null,delta:difference(x.tickets,y.tickets),
    average:x.average??null,priorAverage:y.average??null,change:difference(x.average,y.average)};
  });
 });
}

export function unpackCategories(body){
 if(!Array.isArray(body?.values)||!Array.isArray(body.sellers))return body;
 const rows=body.values.map(([id,month,kind,categoryId,family,sales,units,tickets])=>{
  const seller=body.sellers[id];
  if(!seller)throw Error("Falta el empleado en el desglose de categorías");
  return {pharmacyId:seller.pharmacyId,pharmacy:seller.pharmacy,sellerId:seller.sellerId,
   sellerName:seller.sellerName,month,kind,categoryId,family,sales,units,tickets};
 });
 return {rows,categories:body.categories};
}
