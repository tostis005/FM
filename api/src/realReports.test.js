import test from "node:test";
import assert from "node:assert/strict";
import {setupRealReports} from "./realReports.js";

function create({missingCost=false,truncatedBuys=false,staleStock=false}={}){
 const routes={};const app={get(path,...handlers){routes[path]=handlers.at(-1)}};
 const tableFields={
  articulos:["farmacia_codigo","origen_id","nombre","codigo_nacional","familia","pvp","pmc",
    ...(staleStock?["stock_actual","sincronizado_en"]:[])],
  fm_ventas_analitica:["farmacia_codigo","articulo_id","fecha","unidades","importe"],
  fm_recepciones_analitica:["farmacia_codigo","articulo_id","proveedor_id","proveedor_nombre","unidades","coste_unitario","importe","fecha"],
  proveedores:["farmacia_codigo","origen_id","nombre"]
 };
 const queries=[];
 const pool={async query(sql,params=[]){
  queries.push({sql,params});
  const max=Math.max(0,...[...sql.matchAll(/\$(\d+)/g)].map(m=>Number(m[1])));
  assert.equal(params.length,max,"Fallan parámetros SQL: "+sql.slice(0,120));
  if(sql.includes("information_schema.columns"))
   return {rows:(tableFields[params[1]]||[]).map(column_name=>({column_name}))};
  if(sql.includes("to_regclass"))return {rows:[{tbl:null}]};
  if(staleStock&&sql.includes("max(sincronizado_en) AS last"))
   return {rows:[{code:"ABA",last:"2026-10-01T10:00:00.000Z",total:1,priced:1,recent:0}]};
  if(staleStock&&sql.includes("WITH latest AS MATERIALIZED")&&
    sql.includes('AS "pharmacyId"'))
   return {rows:[{pharmacyId:"1",cn:"654321",nationalCode:"654321",sourceId:"654321",
    name:"Amoxicilina",family:"Antibióticos",pmc:1,pvp:6,units:12,
    stockValue:12,unpricedItems:0}]};
  if(staleStock&&sql.includes("WITH latest AS MATERIALIZED")&&
    sql.includes("SELECT count(*)::int AS articles"))
   return {rows:[{articles:1,units:12,unpriced:0,value:12}]};
  if(sql.includes("SELECT DISTINCT familia"))return {rows:[{familia:"Antibióticos"}]};
  if(sql.includes("AS \"pharmacyId\"")&&sql.includes(".fm_ventas_analitica"))
   return {rows:[{pharmacyId:"1",cn:"654321",name:"Amoxicilina",family:"Antibióticos",
    pvp:6,pmc:missingCost?0:1,laboratory:"Lab A",units:20,value:120,basis:120}]};
  if(sql.includes('SELECT f.id::text AS "pharmacyId",t.proveedor_id AS "providerId"'))
   return {rows:[{pharmacyId:"1",providerId:"2",name:"Distribuidora",value:60,units:30,products:1}]};
  if(sql.includes("AS \"pharmacyId\"")&&sql.includes(".fm_recepciones_analitica")){
   if(missingCost)return {rows:[]};
   if(sql.includes('sum(t.cost)::float8 AS cost')&&!sql.includes(' AS "providerId"'))
    return {rows:[{pharmacyId:"1",cn:"654321",cost:300,pricedUnits:100}]};
   const sample={pharmacyId:"1",cn:"654321",name:"Amoxicilina",family:"Antibióticos",
    pvp:6,pmc:1,laboratory:"Lab A",providerId:"2",supplier:"Distribuidora",
    units:30,value:60,cost:45,pricedUnits:30,lines:4};
   return {rows:truncatedBuys?Array.from({length:3000},(_,i)=>({...sample,providerId:String(i)})):[sample]};
  }
  if(sql.includes("date_trunc('month'")&&sql.includes(".fm_ventas_analitica"))
   return {rows:[{month:"2026-10",units:20,amount:120}]};
  if(sql.includes("date_trunc('month'")&&sql.includes(".fm_recepciones_analitica"))
   return {rows:[{month:"2026-10",units:30,amount:60,lines:4}]};

  throw Error("SQL inesperado: "+sql.slice(0,180));
 }};
 setupRealReports(app,pool,{requireTenant:()=>[]});
 const req={query:{desde:"2026-10-01",hasta:"2026-10-18",modulo:"compras",farmacias:"1"},
  context:{client:{slug:"ampedia",schema:"ampedia"},role:"superadministrador",
  modules:{},allowedPharmacyIds:[1],pharmacies:[{id:"1",sourceCode:"ABA"}]}};
 async function call(changes={}){
  let status=200,result;const res={status(n){status=n;return this},json(v){result=v;return this}};
  let error;await routes["/api/analytics/reportes"]({...req,...changes},res,e=>{error=e});
  if(error)throw error;
  return {status,result};
 }
 return {call,queries,req};
}

test("Compras devuelve PUC y KPI sin ejecutar las consultas pesadas de Ventas",async()=>{
 const {call,queries}=create();
 const {status,result}=await call();
 assert.equal(status,200);
 assert.equal(result.kpis.ventas,null,"Compras no debe fingir una venta total cuando no solicita esa serie");
 assert.equal(result.kpis.compras,60);
 assert.equal(result.kpis.unidadesCompradas,30);
 assert.equal(result.kpis.lineasCompra,4);
 assert.equal(result.kpis.margen,null);
 assert.equal(result.salesRows.length,0);
 assert.equal(result.kpis.proveedores,1);
 assert.equal(result.buyRows[0].puc,1.5);
 assert.equal(result.buyRows[0].abcdClass,null,
   "ABCD de ventas no debe bloquear la carga de compras");
 assert.equal(result.supplierRows.length,0);
 assert.ok(!queries.some(x=>x.sql.includes('FROM "ampedia".ventas')),
   "Compras no debe escanear ventas");
 assert.ok(!queries.some(x=>x.sql.includes('GROUP BY f.id,t.proveedor_id')),
   "Compras no debe duplicar la agregación de proveedores");
 assert.equal(queries.filter(x=>!x.sql.includes("information_schema")).length,2,
   "Solo se ejecutan detalle y total mensual de compras");
 const b=create();
 const dashboard=await b.call({query:{...b.req.query,modulo:"dashboard"}});
 assert.equal(dashboard.result.kpis.margen,90);
 assert.equal(dashboard.result.salesRows[0].purchaseCost,1.5);
 assert.equal(dashboard.result.salesRows[0].saleUnitPrice,6);
 assert.equal(dashboard.result.salesRows[0].pvpMarginPct,75);
 assert.equal(dashboard.result.salesRows[0].abcdClass,"A");
 assert.equal(result.availability.stock,false);
 assert.equal(result.kpis.stock,null);
 assert.ok(queries.some(x=>x.sql.includes(".articulos")));
 assert.ok(queries.every(x=>!x.sql.includes('GROUP BY f.id,t.proveedor_id')));
});
test("Compras devuelve artículos sin esperar el agregado mensual cuando la página pide solo detalle",async()=>{
 const {call,queries,req}=create();
 const result=(await call({query:{...req.query,soloDetalle:"1"}})).result;
 assert.equal(result.available,true);
 assert.equal(result.buyRows.length,1);
 assert.equal(result.buyRows[0].cn,"654321");
 assert.equal(result.buyRows[0].value,60);
 assert.equal(result.kpis.compras,null,"Los KPI proceden del resumen rápido independiente");
 assert.deepEqual(result.monthly,[]);
 assert.equal(queries.filter(x=>!x.sql.includes("information_schema")).length,1,
  "El detalle no puede quedar bloqueado por un segundo escaneo mensual");
});
test("no accede a otra farmacia",async()=>{
 const {call,req}=create();
 const {status,result}=await call({query:{...req.query,farmacias:"2"}});
 assert.equal(status,403);assert.match(result.error,/no autorizada/i);
});
test("no accede a módulo no autorizado",async()=>{
 const {call,req}=create();
 const {status,result}=await call({context:{...req.context,role:"farmacia",
  modules:{ventas:true}},query:{...req.query,modulo:"compras"}});
 assert.equal(status,403);assert.match(result.error,/no habilitado/i);
});

test("ABCD usa ventas completas por farmacia aunque haya filtro de búsqueda/familia",async()=>{
 const {call,queries,req}=create();
 const {status,result}=await call({query:{...req.query,modulo:"dashboard",buscar:"amoxicilina",familias:"Antibióticos"}});
 assert.equal(status,200);
 assert.equal(result.salesRows[0].abcdClass,"A");
 assert.ok(queries.some(({sql})=>sql.includes('GROUP BY f.id,')&&
  sql.includes('AS "pharmacyId"')&&sql.includes(".fm_ventas_analitica")&&!sql.includes("ILIKE")),
  "el ranking no debe recortarse a los artículos visibles");
});

test("consultas trimestrales preagrupan ventas por artículo antes de resolver CN",async()=>{
 const {call,queries,req}=create();
 await call({query:{...req.query,modulo:"dashboard"}});
 const sales=queries.find(x=>x.sql.includes('AS "pharmacyId"')&&x.sql.includes('FROM "ampedia".fm_ventas_analitica t'));
 assert.ok(sales,"se ejecuta la consulta de ventas por artículo");
 assert.match(sales.sql,/GROUP BY f\.id,upper\(btrim\(t\.farmacia_codigo\)\),t\.articulo_id/);
 assert.match(sales.sql,/\) t\s+JOIN farmetrica\.farmacias f/);
 assert.match(sales.sql,/LEFT JOIN LATERAL/);
 const monthly=queries.find(x=>x.sql.includes("date_trunc('month'")&&x.sql.includes('"ampedia".fm_ventas_analitica t'));
 assert.ok(monthly);
 assert.doesNotMatch(monthly.sql,/LEFT JOIN LATERAL/,"los totales mensuales no necesitan fichas de artículos");
});
test("filtro de artículos conserva la restricción por fecha y farmacia antes de agrupar",async()=>{
 const {call,queries,req}=create();
 await call({query:{...req.query,modulo:"dashboard",buscar:"amoxicilina",familias:"Antibióticos"}});
 const sales=queries.find(x=>x.sql.includes('AS "pharmacyId"')&&x.sql.includes('FROM "ampedia".fm_ventas_analitica t'));
 assert.match(sales.sql,/f\.id=ANY\(\$3::int\[\]\)/);
 assert.match(sales.sql,/t\.fecha >= \$1::date/);
 assert.match(sales.sql,/coalesce\(art\.familia,''\)=ANY\(\$5::text\[\]\)/);
});

test("los módulos ahorran consultas ajenas a sus indicadores y conservan los datos operativos",async()=>{
 const a=create();
 const provider=await a.call({query:{...a.req.query,modulo:"proveedores"}});
 assert.equal(provider.status,200);
 assert.equal(provider.result.supplierRows.length,1);
 assert.equal(provider.result.kpis.articulosComprados,null,"Proveedores no necesita repetir un detalle de compras");
 assert.equal(provider.result.kpis.compras,60,"Los totales deben salir del período completo");
 assert.equal(provider.result.kpis.ventas,null);
 assert.equal(provider.result.kpis.lineasCompra,4);
 assert.equal(provider.result.availability.rowsTruncated,false,
   "No marcar proveedores como truncado cuando se omitieron ventas deliberadamente");
 assert.ok(!a.queries.some(q=>q.sql.includes('FROM "ampedia".fm_ventas_analitica t')),
   "Proveedores no debe escanear todas las ventas");
 assert.ok(!a.queries.some(q=>q.sql.includes(' AS supplier,')&&q.sql.includes('.compras')),
   "Proveedores no debe ejecutar de nuevo el detalle de compras");
 assert.ok(!a.queries.some(q=>q.sql.includes("SELECT DISTINCT familia")),
   "Las familias se consultan sólo cuando se filtran productos");

 const b=create();
 const stock=await b.call({query:{...b.req.query,modulo:"stock"}});
 assert.equal(stock.status,200);
 assert.equal(stock.result.salesRows.length,1,"Stock necesita demanda real");
 assert.equal(stock.result.buyRows.length,1,"Stock necesita compras para coste unitario");
 assert.equal(stock.result.kpis.compras,null,"Stock no solicita el gasto mensual");
 assert.ok(!b.queries.some(q=>q.sql.includes("date_trunc('month'")&&
   q.sql.includes('"ampedia".compras')),"Stock no necesita serie mensual de compras");
 assert.ok(!b.queries.some(q=>q.sql.includes('GROUP BY f.id,t.proveedor_id')),
   "Stock no debe cargar un ranking de proveedores");
});

test("compra y proveedores ordenan globalmente ANTES del LIMIT, sin interpolar texto del navegador",async()=>{
 for(const [module,order,direction,pattern] of [
  ["compras","puc","asc",/ORDER BY sum\(t\.cost\)\/NULLIF\(sum\(t\.priced_units\),0\) ASC NULLS LAST/],
  ["proveedores","products","desc",/ORDER BY count\(DISTINCT /]
 ]){
  const x=create();
  const {status}=await x.call({query:{...x.req.query,modulo:module,orden:order,direccion:direction}});
  assert.equal(status,200);
  const sql=x.queries.find(q=>module==="compras"?
    q.sql.includes(" AS supplier,"):q.sql.includes('AS "providerId"')&&q.sql.includes(" AS products"));
  assert.ok(sql);
  assert.match(sql.sql,pattern);
  assert.ok(sql.sql.indexOf("ORDER BY")<sql.sql.lastIndexOf("LIMIT"));
 }
 const a=create();
 const invalid=await a.call({query:{...a.req.query,orden:"value;DROP"}});
 assert.equal(invalid.status,400);
});

test("rentabilidad no oculta ventas cuando no existe un coste verificable",async()=>{
 const {call,req}=create({missingCost:true});
 const {result,status}=await call({query:{...req.query,modulo:"rentabilidad"}});
 assert.equal(status,200);
 assert.equal(result.salesRows.length,1);
 assert.equal(result.profitRows.length,1);
 assert.equal(result.profitRows[0].margin,null);
 assert.equal(result.profitRows[0].purchaseCost,null,"PMC 0 no equivale a coste de adquisición gratuito");
 assert.equal(result.kpis.margen,null,"no publicar margen inventado");
 assert.equal(result.kpis.coberturaCostes,0);
});
test("margen no depende del top-3000 de compras ordenado por otro campo",async()=>{
 const {call,req,queries}=create({truncatedBuys:true});
 const {result,status}=await call({query:{...req.query,modulo:"rentabilidad"}});
 assert.equal(status,200);
 assert.equal(result.availability.rowsTruncated,true);
 assert.equal(result.salesRows[0].purchaseCost,3);
 assert.equal(result.salesRows[0].margin,60);
 assert.equal(result.kpis.margen,60,"suma calculada con costes completos y ventas completas");
 assert.ok(queries.some(x=>x.sql.includes('sum(t.cost)::float8 AS cost')),
  "calcular costes de todo el universo, independientemente del orden y del LIMIT");
});

test("Stock muestra referencias conocidas cuando la instantánea está caducada, sin fingir indicadores",async()=>{
 const a=create({staleStock:true});
 const {status,result}=await a.call({query:{...a.req.query,modulo:"stock"}});
 assert.equal(status,200);
 assert.equal(result.stockRows.length,1,"El catálogo no debe desaparecer por falta de frescura");
 assert.equal(result.stockRows[0].cn,"654321");
 assert.equal(result.stockRows[0].units,12);
 assert.equal(result.availability.stock,false,"La instantánea caducada no se presenta como actual");
 assert.equal(result.availability.stockSource,"articulos");
 assert.equal(result.availability.stockAsOf,"2026-10-01T10:00:00.000Z");
 assert.equal(result.kpis.stock,null,"No mostrar valoración actual a partir de stock caducado");
 assert.equal(result.kpis.stockArticulos,null);
 assert.match(result.availability.snapshotReason,/48 horas/);
});
