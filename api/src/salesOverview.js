import {retailLines} from "./retailSales.js";
import {nameCommercialRows} from "./commercialNames.js";
import {discountedSaleSQL,saleHeaderFilter} from "./salesAmounts.js";
// Panorama de ventas por familias del maestro y por tickets completos.
import {validSalesDateRange} from "./salesAnalysisPeriod.js";
import {familyNameSlug,cleanFamilyName} from "./familyMatching.js";

const SCHEMA=/^[a-z][a-z0-9_]{1,62}$/;
const numeric=v=>Number.isFinite(Number(v))?Number(v):0;
const fallback=name=>String(name||"").toLocaleLowerCase("es")
 .replace(/ñ/g,"\u0001").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
 .replace(/\u0001/g,"ñ").replace(/\s+/g," ").trim();
const accents=s=>(String(s).match(/[áéíóúÁÉÍÓÚ]/g)||[]).length;
function salesScope(req,res){
 const c=req.context;
 if(c.role!=="superadministrador"&&!c.modules?.ventas&&!c.modules?.dashboard){
  res.status(403).json({error:"Módulo de ventas no habilitado"});return null;
 }
 const from=String(req.query.desde||""),to=String(req.query.hasta||"");
 const raw=String(req.query.farmacias||"");
 if(!validSalesDateRange(from,to)||raw.length>2000||
  (raw&&raw.split(",").some(x=>!/^[1-9]\d{0,8}$/.test(x)))){
  res.status(400).json({error:"Período o farmacias no válidos"});return null;
 }
 const allowed=(c.allowedPharmacyIds||[]).map(Number);
 const requested=raw?raw.split(",").map(Number):allowed;
 if(requested.some(id=>!allowed.includes(id))){
  res.status(403).json({error:"Farmacia no autorizada"});return null;
 }
 const ids=[...new Set(requested)];
 const codesById=new Map((c.pharmacies||[]).map(p=>[
  Number(p.id),String(p.databaseCode||p.sourceCode||"").trim().toUpperCase()]));
 if(ids.some(id=>!codesById.get(id))){
  res.status(503).json({error:"Falta correspondencia ERP de una farmacia"});return null;
 }
 const schema=String(c.client?.schema||"");
 if(!SCHEMA.test(schema))throw Error("Esquema de cliente no válido");
 return {from,to,ids,codes:[...new Set(ids.map(id=>codesById.get(id)))],
  schema,tenant:c.client.slug};
}
export function buildSalesFamilyRankingSQL(schema){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 const q='"'+schema+'"';
 return [
  // Primero resolver familias -> identificadores ERP de producto, usando la
  // PK del maestro. Luego agregar directamente por familia, no por cada CN.
  "WITH mapped AS MATERIALIZED (",
  " SELECT link.farmacia_codigo,link.articulo_origen_id,link.familia_id",
  " FROM farmetrica.familias_globales_articulos link",
  " JOIN farmetrica.familias_globales g",
  " ON g.cliente_slug=link.cliente_slug AND g.id=link.familia_id AND g.activo",
  " WHERE link.cliente_slug=$4 AND link.farmacia_codigo=ANY($3::text[])",
  "), amounts AS (",
  " SELECT link.familia_id,",
  " sum(v.importe)::float8 AS sales,",
  " sum(CASE WHEN nullif(btrim(v.articulo_id),'') IS NOT NULL THEN v.unidades ELSE 0 END)::float8 AS units,",
  " count(*)::bigint AS lines",
  " FROM "+q+".fm_ventas_analitica v",
  " LEFT JOIN mapped link ON link.farmacia_codigo=v.farmacia_codigo",
  " AND link.articulo_origen_id=v.articulo_id",
  " WHERE v.farmacia_codigo=ANY($3::text[])",
  " AND v.fecha >= $1::date AND v.fecha < $2::date+interval '1 day'",
  " GROUP BY link.familia_id",
  ") SELECT g.id::text AS \"familyId\",g.nombre AS name,g.segmento AS segment,",
  " a.sales,a.units,a.lines FROM amounts a",
  " LEFT JOIN farmetrica.familias_globales g",
  " ON g.cliente_slug=$4 AND g.id=a.familia_id",
  " ORDER BY a.sales DESC NULLS LAST"
 ].join("\n");
}
export function mergeSalesFamilyRows(rows=[]){
 const groups=new Map();
 let totalSales=0,totalUnits=0,totalLines=0,classifiedLines=0;
 for(const r of rows){
  const sales=numeric(r.sales),units=numeric(r.units),lines=numeric(r.lines);
  totalSales+=sales;totalUnits+=units;totalLines+=lines;
  const classified=r.familyId!=null;
  if(classified)classifiedLines+=lines;
  const original=classified?String(r.name||"").trim():"Sin clasificar";
  const key=classified?(familyNameSlug(original,"")||"name:"+fallback(original)):"sin-clasificar";
  const name=classified?cleanFamilyName(original,""):original;
  const prev=groups.get(key)||{key,name,sales:0,units:0,lines:0,
   classified,segments:[]};
  if(accents(name)>accents(prev.name))prev.name=name;
  prev.sales+=sales;prev.units+=units;prev.lines+=lines;
  if(classified&&r.segment&&!prev.segments.includes(r.segment))
   prev.segments.push(r.segment);
  groups.set(key,prev);
 }
 const families=[...groups.values()].sort((a,b)=>
  Number(b.classified)-Number(a.classified)||
  b.sales-a.sales||a.name.localeCompare(b.name,"es"));
 return {families,totalSales,totalUnits,totalLines,classifiedLines,
  coveragePct:totalLines?Math.round(classifiedLines/totalLines*1000)/10:0};
}
export function buildSalesTicketsSQL(schema){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 const q='"'+schema+'"';
 return [
  "WITH documents AS MATERIALIZED (",
  " SELECT upper(btrim(v.farmacia_codigo)) AS code,v.sistema_origen,v.documento_id,",
  " sum(v.importe)::float8 AS sales,",
  " sum(CASE WHEN nullif(btrim(v.articulo_id),'') IS NOT NULL THEN v.unidades ELSE 0 END)::float8 AS units",
  " FROM "+q+".fm_ventas_analitica v",
  " WHERE v.fecha >= $1::date AND v.fecha < $2::date+interval '1 day'",
  " AND v.farmacia_codigo=ANY($3::text[])",
  " GROUP BY 1,2,3",
  ") SELECT code,count(*)::bigint AS tickets,",
  " sum(sales)::float8 AS sales,sum(units)::float8 AS units",
  " FROM documents GROUP BY code ORDER BY sales DESC"
 ].join("\n");
}
// Ticket medio: contar cabeceras indexadas, sin GROUP BY de líneas por documento.
export function buildSalesTicketCountsSQL(schema){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 const q='"'+schema+'"';
 return [
  "SELECT h.farmacia_codigo AS code,count(*)::bigint AS tickets",
  " FROM "+q+".fm_ventas_cabeceras h",
  " WHERE h.farmacia_codigo=ANY($3::text[])",
  " AND h.fecha >= $1::date AND h.fecha < $2::date+interval '1 day'",
  " AND "+saleHeaderFilter(schema),
  " AND h.lineas_completas AND NOT h.eliminado_logicamente",
  " AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')",
  " AND EXISTS(SELECT 1 FROM "+q+".fm_ventas_lineas l",
  " WHERE l.farmacia_codigo=h.farmacia_codigo AND l.sistema_origen=h.sistema_origen",
  " AND l.documento_id=h.documento_id AND NOT l.eliminada_logicamente",
  " AND coalesce(l.anulada,false)=false)",
  " GROUP BY h.farmacia_codigo"
 ].join("\n");
}
// Recuento real de operaciones: una cabecera/documento, no una línea de venta.
// Los filtros son exactamente los utilizados para el ticket medio rápido.
export function buildSalesTicketHeatmapSQL(schema){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 const q='"'+schema+'"';
 return [
  "SELECT extract(isodow FROM h.fecha)::int AS weekday,",
  " extract(hour FROM h.fecha)::int AS hour,count(*)::bigint AS tickets,",
  " coalesce(sum(valid_lines.units),0)::float8 AS units,",
  " coalesce(sum(valid_lines.sales),0)::float8 AS sales",
  " FROM "+q+".fm_ventas_cabeceras h",
  " JOIN LATERAL (",
  " SELECT count(*)::bigint AS count,",
  " coalesce(sum(CASE WHEN nullif(btrim(l.articulo_origen_id),'') IS NOT NULL",
  " THEN CASE WHEN l.devuelta IS TRUE THEN -abs(l.cantidad) ELSE l.cantidad END",
  " ELSE 0 END),0)::numeric AS units,",
  " coalesce(sum("+discountedSaleSQL+"),0)::numeric AS sales",
  " FROM "+q+".fm_ventas_lineas l",
  " WHERE l.farmacia_codigo=h.farmacia_codigo AND l.sistema_origen=h.sistema_origen",
  " AND l.documento_id=h.documento_id AND NOT l.eliminada_logicamente",
  " AND coalesce(l.anulada,false)=false",
  " ) valid_lines ON valid_lines.count>0",
  " WHERE h.farmacia_codigo=ANY($3::text[])",
  " AND h.fecha >= $1::date AND h.fecha < $2::date+interval '1 day'",
  " AND "+saleHeaderFilter(schema),
  " AND h.lineas_completas AND NOT h.eliminado_logicamente",
  " AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')",
  " GROUP BY 1,2 ORDER BY 1,2"
 ].join("\n");
}
export function summarizeSalesTicketHeatmap(rows){
 const cells=(rows||[]).map(r=>({
  weekday:numeric(r.weekday),hour:numeric(r.hour),
  tickets:numeric(r.tickets),units:numeric(r.units),sales:numeric(r.sales)
 })).filter(r=>Number.isInteger(r.weekday)&&r.weekday>=1&&r.weekday<=7&&
  Number.isInteger(r.hour)&&r.hour>=0&&r.hour<=23&&r.tickets>=0);
 return {cells,total:cells.reduce((sum,r)=>sum+r.tickets,0),
  totalUnits:cells.reduce((sum,r)=>sum+r.units,0),
  totalSales:cells.reduce((sum,r)=>sum+r.sales,0)};
}

// Recuento independiente de cabeceras por vendedor y franja de evolución.
// Sólo se consulta al seleccionar "Ventas (tickets)": no se recuentan líneas.
export function buildSalesTicketActivitySQL(schema){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 const q='"'+schema+'"';
 return [
  "SELECT CASE WHEN GROUPING(h.empleado_id)=0 THEN 'seller' ELSE 'period' END AS kind,",
  " h.farmacia_codigo AS code,h.empleado_id::text AS \"sellerId\",",
  " to_char(date_trunc($4::text,h.fecha),'YYYY-MM-DD\"T\"HH24:MI') AS bucket,",
  " count(*)::bigint AS tickets",
  " FROM "+q+".fm_ventas_cabeceras h",
  " WHERE h.farmacia_codigo=ANY($3::text[])",
  " AND h.fecha >= $1::date AND h.fecha < $2::date+interval '1 day'",
  " AND "+saleHeaderFilter(schema),
  " AND h.lineas_completas AND NOT h.eliminado_logicamente",
  " AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')",
  " AND EXISTS(SELECT 1 FROM "+q+".fm_ventas_lineas l",
  " WHERE l.farmacia_codigo=h.farmacia_codigo AND l.sistema_origen=h.sistema_origen",
  " AND l.documento_id=h.documento_id AND NOT l.eliminada_logicamente",
  " AND coalesce(l.anulada,false)=false)",
  " GROUP BY GROUPING SETS ((h.farmacia_codigo,h.empleado_id),",
  " (date_trunc($4::text,h.fecha)))"
 ].join("\n");
}
export function summarizeSalesTicketActivity(rows,pharmacies,ids,granularity){
 const codes=new Map((pharmacies||[]).filter(p=>ids.includes(Number(p.id))).map(p=>[
  String(p.databaseCode||p.sourceCode||"").trim().toUpperCase(),String(p.id)]));
 const width={hour:16,day:10,month:7,year:4}[granularity]||7;
 const sellers=[],series=[];
 for(const r of rows||[]){
  if(r.kind==="seller"){
   const pharmacyId=codes.get(String(r.code||"").trim().toUpperCase());
   if(pharmacyId)sellers.push({pharmacyId,sellerId:r.sellerId??null,tickets:numeric(r.tickets)});
  }else if(r.kind==="period"){
   series.push({bucket:String(r.bucket||"").slice(0,width),tickets:numeric(r.tickets)});
  }
 }
 return {sellers,series};
}
// Cada documento cuenta una sola vez EN CADA familia presente, aunque tenga
// cinco líneas de esa misma familia. Un ticket mixto aparece en dos familias.
export function buildSalesFamilyTicketSQL(schema){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 const q='"'+schema+'"';
 return [
  "WITH ticket_families AS (",
  " SELECT DISTINCT v.farmacia_codigo,v.sistema_origen,v.documento_id,",
  " coalesce(nullif(regexp_replace(",
  " translate(lower(btrim(g.nombre)),'áàäéèëíìïóòöúùüñ','aaaeeeiiiooouuun'),",
  " '[[:space:]]+',' ','g'),''),'sin clasificar') AS family",
  " FROM "+q+".fm_ventas_analitica v",
  " LEFT JOIN farmetrica.familias_globales_articulos a",
  " ON a.cliente_slug=$4 AND a.farmacia_codigo=v.farmacia_codigo",
  " AND a.articulo_origen_id=v.articulo_id",
  " LEFT JOIN farmetrica.familias_globales g",
  " ON g.cliente_slug=a.cliente_slug AND g.id=a.familia_id AND g.activo",
  " WHERE v.farmacia_codigo=ANY($3::text[])",
  " AND v.fecha >= $1::date AND v.fecha < $2::date+interval '1 day'",
  ") SELECT family AS key,count(*)::bigint AS tickets",
  " FROM ticket_families GROUP BY family"
 ].join("\n");
}
export function summarizeSalesFamilyTicketRows(rows){
 return {families:(rows||[]).map(r=>({key:String(r.key||""),tickets:numeric(r.tickets)}))};
}

export function summarizeSalesTicketCounts(rows,pharmacies,ids){
 const codes=new Map((pharmacies||[]).filter(p=>ids.includes(Number(p.id))).map(p=>[
  String(p.databaseCode||p.sourceCode||"").trim().toUpperCase(),{id:String(p.id),name:p.name}
 ]));
 const sites=(rows||[]).map(row=>{
  const p=codes.get(String(row.code||"").toUpperCase());
  return p?{...p,tickets:numeric(row.tickets)}:null;
 }).filter(Boolean);
 return {tickets:sites.reduce((n,p)=>n+p.tickets,0),pharmacies:sites};
}
export function summarizeSalesTickets(rows,pharmacies,ids){
 const names=new Map((pharmacies||[]).filter(p=>ids.includes(Number(p.id))).map(p=>[
  String(p.databaseCode||p.sourceCode||"").trim().toUpperCase(),
  {id:String(p.id),name:p.name}
 ]));
 const result=rows.map(r=>{
  const p=names.get(String(r.code||"").toUpperCase());
  return {id:p?.id||null,name:p?.name||"Farmacia",
   sales:numeric(r.sales),tickets:numeric(r.tickets),units:numeric(r.units),
   ticketMedio:numeric(r.tickets)?numeric(r.sales)/numeric(r.tickets):0};
 }).filter(r=>r.id).sort((a,b)=>b.sales-a.sales);
 const tickets=result.reduce((n,r)=>n+r.tickets,0);
 const sales=result.reduce((n,r)=>n+r.sales,0);
 const units=result.reduce((n,r)=>n+r.units,0);
 return {pharmacies:result,kpis:{tickets,sales,units,
  ticketMedio:tickets?sales/tickets:0,unidadesPorTicket:tickets?units/tickets:0}};
}
// Una fila por documento antes de atribuir la venta al empleado de cabecera.
// La misma base de PVP de Sell out conserva los descuentos históricos.
export function employeePerformanceSQL(schema){
 const lines=retailLines(schema,"$3","$1","$2",{includeDocument:true});
 return `WITH tickets AS (
  SELECT farmacia_codigo,sistema_origen,documento_id,
   CASE WHEN count(venta)=count(*) THEN sum(venta) END AS sales,
   CASE WHEN count(unidades)=count(*) THEN sum(unidades) END AS units
  FROM ${lines} v
  GROUP BY farmacia_codigo,sistema_origen,documento_id
 )
 SELECT t.farmacia_codigo AS code,h.empleado_id::text AS "sellerId",
  count(*)::int AS tickets,
  CASE WHEN count(t.sales)=count(*) THEN sum(t.sales)::float8 END AS sales,
  CASE WHEN count(t.units)=count(*) THEN sum(t.units)::float8 END AS units
 FROM tickets t JOIN "${schema}".fm_ventas_cabeceras h
 USING (farmacia_codigo,sistema_origen,documento_id)
 WHERE h.farmacia_codigo=ANY($3::text[])
 AND h.fecha >= $1::date AND h.fecha < $2::date+interval '1 day'
 GROUP BY t.farmacia_codigo,h.empleado_id`;
}

// Desglose mensual y por familia: una operación por documento completo y una
// operación por cada familia presente. No sumar tickets de familias distintas.
export function employeePerformanceDetailSQL(schema){
 const lines=retailLines(schema,"$3","$1","$2",{includeDocument:true,includeSeller:true});
 return `WITH documents AS (
  SELECT v.farmacia_codigo,v.sistema_origen,v.documento_id,
   to_char(v.fecha,'YYYY-MM-DD') AS day,
   v.vendedor_id::text AS "sellerId",
   GROUPING(g.nombre) AS is_total,g.nombre AS family,
   CASE WHEN count(v.venta)=count(*) THEN sum(v.venta) END AS sales,
   CASE WHEN count(v.unidades)=count(*) THEN sum(v.unidades) END AS units
  FROM ${lines} v
  LEFT JOIN farmetrica.familias_globales_articulos a
   ON a.cliente_slug=$4 AND a.farmacia_codigo=v.farmacia_codigo AND a.articulo_origen_id=v.articulo_id
  LEFT JOIN farmetrica.familias_globales g
   ON g.cliente_slug=a.cliente_slug AND g.id=a.familia_id AND g.activo
  GROUP BY v.farmacia_codigo,v.sistema_origen,v.documento_id,
   to_char(v.fecha,'YYYY-MM-DD'),v.vendedor_id,
   GROUPING SETS ((),(g.nombre))
 )
 SELECT farmacia_codigo AS code,"sellerId",left(day,7) AS month,day,
  CASE WHEN is_total=1 THEN 'total' ELSE 'family' END AS kind,
  CASE WHEN is_total=0 THEN coalesce(family,'Sin clasificar') END AS family,
  count(*)::int AS tickets,
  CASE WHEN count(sales)=count(*) THEN sum(sales)::float8 END AS sales,
  CASE WHEN count(units)=count(*) THEN sum(units)::float8 END AS units
 FROM documents GROUP BY farmacia_codigo,"sellerId",day,is_total,family`;
}

// El resumen mensual usa sólo los tickets, sin acceder al maestro de familias.
// vendedor_id y fecha ya proceden de la cabecera en fm_ventas_analitica.
export function employeeMonthlySQL(schema){
 const lines=retailLines(schema,"$3","$1","$2",{includeDocument:true,includeSeller:true});
 return `WITH documents AS (
  SELECT farmacia_codigo,sistema_origen,documento_id,
   to_char(fecha,'YYYY-MM-DD') AS day,vendedor_id::text AS "sellerId",
   CASE WHEN count(venta)=count(*) THEN sum(venta) END AS sales,
   CASE WHEN count(unidades)=count(*) THEN sum(unidades) END AS units
  FROM ${lines} v
  GROUP BY farmacia_codigo,sistema_origen,documento_id,day,vendedor_id
 )
 SELECT farmacia_codigo AS code,"sellerId",left(day,7) AS month,day,'total' AS kind,NULL::text AS family,
  count(*)::int AS tickets,
  CASE WHEN count(sales)=count(*) THEN sum(sales)::float8 END AS sales,
  CASE WHEN count(units)=count(*) THEN sum(units)::float8 END AS units
 FROM documents GROUP BY farmacia_codigo,"sellerId",day`;
}

// Sólo se muestran categorías ERP cuyo padre es 1. Las asignaciones de sus
// descendientes se atribuyen a la categoría principal, sin duplicar artículos
// cuando existan varias líneas o varias subcategorías de la misma categoría.
// El catálogo no depende de las ventas ni de los cierres históricos. Se consulta
// directamente al maestro para incluir incluso categorías sin artículos o ventas.
// Clasificación de gestión del informe de empleados. Las categorías inferidas
// (entorno 2) describen perfiles de clientes; no son asignaciones de artículos.
// Los grupos se reconstruyen sólo con ramas comerciales/familias identificadas.
// No se asignan grupos desconocidos por similitud ni se duplica una venta.
const employeeReportGroups=[
 [
  "DERMOCOSMÉTICA",
  "dermo",
  [
   "DERMOCOSMETICA",
   "DERMO",
   "COSMETICA",
   "FACIAL",
   "HOMBRES",
   "OJOS Y PESTANAS",
   "ACCESORIOS DE BELLEZA",
   "ACCESORIOS BELLEZA"
  ]
 ],
 [
  "CAPILAR",
  "capilar",
  [
   "CAPILAR",
   "HIGIENE CAPILAR"
  ]
 ],
 [
  "CORPORAL",
  "corporal",
  [
   "CORPORAL",
   "HIGIENE CORPORAL"
  ]
 ],
 [
  "INFANTIL",
  "infantil",
  [
   "INFANTIL",
   "BEBE Y MAMA",
   "ACCESORIOS DEL BEBE",
   "ALIMENTACION BEBE",
   "CUIDADO DE LA MADRE",
   "CUIDADO DEL BEBE"
  ]
 ],
 [
  "ORTOPEDIA BOTIQUIN",
  "ortopedia-botiquin",
  [
   "ORTOPEDIA BOTIQUIN",
   "ORTOPEDIA",
   "BOTIQUIN",
   "ORTOPEDIA FCIA"
  ]
 ],
 [
  "DENTAL",
  "dental",
  [
   "DENTAL",
   "BUCAL",
   "HIGIENE BUCAL"
  ]
 ],
 [
  "COMPLEMENTOS ORALES",
  "complementos-orales",
  [
   "COMPLEMENTOS ORALES",
   "VITAMINAS Y COMPLEMENTOS"
  ]
 ]
];
const reportGroupValues=employeeReportGroups.flatMap(([label,id,names])=>names.map(name=>`('${name}','excel:${id}','${label}')`)).join(",");
const reportNameKey=column=>`regexp_replace(regexp_replace(translate(upper(btrim(${column})),'ÁÉÍÓÚÜÑ','AEIOUUN'),'^[0-9]+[. :\\-]+','','g'),'[^A-Z0-9]+',' ','g')`;
const employeeCategoryLabels=(schema,sites,{families=false}={})=>`category_nodes AS MATERIALIZED (
 SELECT DISTINCT upper(btrim(farmacia_codigo)) AS farmacia_codigo,btrim(origen_id) AS origen_id,btrim(categoria_padre_id) AS categoria_padre_id,nombre,
  CASE WHEN btrim(nivel) ~ '^[0-9]+$' THEN btrim(nivel)::numeric END AS nivel
 FROM "${schema}".categorias
 WHERE upper(btrim(farmacia_codigo))=ANY(${sites}::text[]) AND nullif(btrim(origen_id),'') IS NOT NULL
  AND btrim(entorno)='1' AND lower(btrim(activa)) IN ('1','true','t')
), report_groups(alias,category_id,name) AS (VALUES ${reportGroupValues}),
 principal AS (
 SELECT DISTINCT n.farmacia_codigo,n.origen_id,g.category_id,g.name
 FROM category_nodes n JOIN report_groups g ON btrim(${reportNameKey("n.nombre")})=g.alias
 WHERE n.nivel IN (1,2)
 )${families?`, family_groups AS MATERIALIZED (
 SELECT DISTINCT upper(btrim(f.farmacia_codigo)) AS farmacia_codigo,btrim(f.origen_id) AS family_id,g.category_id,g.name
 FROM "${schema}".familias f JOIN report_groups g ON btrim(${reportNameKey("f.nombre")})=g.alias
 WHERE upper(btrim(f.farmacia_codigo))=ANY(${sites}::text[])
 )`:""}, category_labels AS (
 SELECT DISTINCT farmacia_codigo,category_id AS origen_id,name FROM principal
 ${families?"UNION SELECT DISTINCT farmacia_codigo,category_id AS origen_id,name FROM family_groups":""}
 )`;
export function employeeCategoryCatalogSQL(schema,options={}){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 return `WITH ${employeeCategoryLabels(schema,"$1",options)}
 SELECT farmacia_codigo AS code,origen_id AS "categoryId",name
 FROM category_labels ORDER BY code,name,"categoryId"`;
}
async function employeeCategoryFeatures(schema,conn){
 const {rows}=await conn.query({text:`SELECT table_name,column_name FROM information_schema.columns
 WHERE table_schema=$1 AND table_name IN ('articulos','familias')`,values:[schema],query_timeout:5000});
 const has=(table,cols)=>cols.every(column=>rows.some(r=>r.table_name===table&&r.column_name===column));
 const articles=has("articulos",["farmacia_codigo","origen_id"]);
 return {articles,brands:["marca","marca_comercial"].filter(k=>has("articulos",[k])),families:articles&&has("articulos",["familia"])&&has("familias",["farmacia_codigo","origen_id","nombre"])};
}
// Con el maestro de artículos, resolver equivalencias explícitas de Farmatic
// y variantes de relleno numérico inequívocas. Nunca inferir CN.
export async function employeeCategorySQLForSchema(schema,conn){
 if(!SCHEMA.test(schema))throw Error("Esquema SQL no permitido");
 // Los índices de fecha y documento de la venta necesitan un nested loop.
 // Desactivarlo obliga a recorrer millones de líneas para períodos pequeños.
 // Evitar merge joins sobre la farmacia sola en los maestros normalizados.
 await conn.query("SET LOCAL enable_nestloop = on");
 await conn.query("SET LOCAL enable_mergejoin = off");
 await conn.query("SET LOCAL jit = off");
 return employeeCategorySQL(schema,{...await employeeCategoryFeatures(schema,conn),brands:null,segments:true});
}
export function employeeCategorySQL(schema,{articles=false,families=false,segments=false,brands=null}={}){
 const lines=retailLines(schema,"$3","$1","$2",{includeDocument:true,includeSeller:true});
 const q='"'+schema+'"';
 // Una sola clave inequívoca para las uniones de referencias normalizadas.
 // Evita que el planificador elija unir sólo por farmacia y pruebe cada CN
 // contra todas las referencias de esa farmacia.
 const refKey=(site,ref)=>`length(${site})::text||':'||${site}||${ref}`;
 const numericKey=id=>`CASE WHEN ${id} ~ '^[0-9]+$' THEN coalesce(nullif(ltrim(${id},'0'),''),'0') END`;
 // ArticuCat.IdArticuCat es numérico en Farmatic, mientras Articu.IdArticu
 // conserva ceros iniciales. Sólo equivaler números si el maestro local
 // acredita un identificador inequívoco; conservar la clave exacta si colisionan.
 const numericKeys=articles?`, sold_numeric_refs AS MATERIALIZED (
  SELECT DISTINCT ${refKey("farmacia_codigo",numericKey("articulo_id"))} AS lookup
  FROM source_refs WHERE articulo_id ~ '^[0-9]+$'
 ), numeric_master AS MATERIALIZED (
  SELECT upper(btrim(a.farmacia_codigo)) AS farmacia_codigo,upper(btrim(a.origen_id)) AS exact_id,
   ${numericKey("upper(btrim(a.origen_id))")} AS ref
  FROM ${q}.articulos a
  WHERE upper(btrim(a.farmacia_codigo))=ANY($3::text[]) AND upper(btrim(a.origen_id)) ~ '^[0-9]+$'
 ), numeric_keys AS MATERIALIZED (
  SELECT m.farmacia_codigo,m.ref,${refKey("m.farmacia_codigo","m.ref")} AS lookup
  FROM numeric_master m JOIN sold_numeric_refs r
   ON r.lookup=${refKey("m.farmacia_codigo","m.ref")}
  GROUP BY m.farmacia_codigo,m.ref
  HAVING count(DISTINCT m.exact_id)=1
 )`:"";
 const numericJoin=(site,ref)=>articles?`LEFT JOIN numeric_keys k ON k.lookup=${refKey(site,numericKey(ref))}`:"";
 const reference=ref=>articles?`CASE WHEN k.ref IS NOT NULL THEN 'N:'||k.ref ELSE 'E:'||${ref} END`:`'E:'||${ref}`;
 const common=`WITH RECURSIVE ${employeeCategoryLabels(schema,"$3",{families})}, category_tree AS (
  SELECT farmacia_codigo,origen_id AS descendant_id,category_id,name
  FROM principal
  UNION
  SELECT t.farmacia_codigo,p.origen_id,t.category_id,t.name
  FROM category_tree t JOIN category_nodes p
   ON p.farmacia_codigo=t.farmacia_codigo AND p.categoria_padre_id=t.descendant_id
 ), raw_sales AS MATERIALIZED (
  SELECT v.farmacia_codigo,v.sistema_origen,v.documento_id,v.articulo_id AS raw_articulo_id,
   to_char(v.fecha,'YYYY-MM-DD') AS day,v.vendedor_id::text AS "sellerId",v.venta,v.unidades
  FROM ${lines} v ${brands?"WHERE btrim(v.vendedor_id::text)=$5":""}
 ), source_refs AS MATERIALIZED (
  SELECT DISTINCT farmacia_codigo,raw_articulo_id,upper(btrim(raw_articulo_id)) AS articulo_id
  FROM raw_sales WHERE raw_articulo_id IS NOT NULL
 )${numericKeys}, keyed_refs AS MATERIALIZED (
  SELECT v.farmacia_codigo,v.raw_articulo_id,${refKey("v.farmacia_codigo","v.raw_articulo_id")} AS raw_lookup,${reference("v.articulo_id")} AS articulo_id
   ${segments?",coalesce(g.segmento,'SIN_DETERMINAR') AS segment":""}
  FROM source_refs v ${numericJoin("v.farmacia_codigo","v.articulo_id")}
  ${segments?`LEFT JOIN farmetrica.familias_globales_articulos a ON a.cliente_slug=$4 AND a.farmacia_codigo=v.farmacia_codigo AND a.articulo_origen_id=v.raw_articulo_id
  LEFT JOIN farmetrica.familias_globales g ON g.cliente_slug=a.cliente_slug AND g.id=a.familia_id AND g.activo`:""}
 ), sales_lines AS NOT MATERIALIZED (
  SELECT v.farmacia_codigo,v.sistema_origen,v.documento_id,r.articulo_id,
   v.day,v."sellerId",v.venta,v.unidades${segments?",coalesce(r.segment,'SIN_DETERMINAR') AS segment":""}
  FROM raw_sales v LEFT JOIN keyed_refs r ON r.raw_lookup=${refKey("v.farmacia_codigo","v.raw_articulo_id")}
 ), sold_refs AS MATERIALIZED (
  SELECT DISTINCT farmacia_codigo,articulo_id,${refKey("farmacia_codigo","articulo_id")} AS lookup FROM keyed_refs WHERE articulo_id IS NOT NULL
 ), raw_assignments AS MATERIALIZED (
  SELECT upper(btrim(a.farmacia_codigo)) AS farmacia_codigo,upper(btrim(a.articulo_id)) AS ref,
   btrim(a.categoria_id) AS leaf_id,
   ARRAY[btrim(a.nivel_1),btrim(a.nivel_2),btrim(a.nivel_3),btrim(a.nivel_4),
    btrim(a.nivel_5),btrim(a.nivel_6),btrim(a.nivel_7),btrim(a.nivel_8)] AS path
  FROM ${q}.articulos_categorias a
  WHERE upper(btrim(a.farmacia_codigo))=ANY($3::text[]) AND nullif(btrim(a.articulo_id),'') IS NOT NULL AND $4::text IS NOT NULL
 ), keyed_assignments AS MATERIALIZED (
  SELECT a.farmacia_codigo,${reference("a.ref")} AS articulo_id,a.leaf_id,a.path
  FROM raw_assignments a ${numericJoin("a.farmacia_codigo","a.ref")}
 ), sold_assignments AS MATERIALIZED (
  SELECT DISTINCT a.farmacia_codigo,a.articulo_id,a.leaf_id,a.path
  FROM keyed_assignments a JOIN sold_refs r ON r.lookup=${refKey("a.farmacia_codigo","a.articulo_id")}
 ), sold_paths AS MATERIALIZED (
  SELECT DISTINCT farmacia_codigo,leaf_id,path FROM sold_assignments
 ), resolved_paths AS MATERIALIZED (
  SELECT a.farmacia_codigo,a.leaf_id,a.path,n.nivel AS leaf_level,
   coalesce(t.category_id,fallback.category_id) AS category_id,coalesce(t.name,fallback.name) AS category
  FROM sold_paths a JOIN category_nodes n ON n.farmacia_codigo=a.farmacia_codigo AND n.origen_id=a.leaf_id
  LEFT JOIN category_tree t ON t.farmacia_codigo=n.farmacia_codigo AND t.descendant_id=n.origen_id
  LEFT JOIN LATERAL (
   SELECT min(c.category_id) AS category_id,min(c.name) AS name FROM principal c
   WHERE t.category_id IS NULL AND c.farmacia_codigo=n.farmacia_codigo AND c.origen_id=ANY(a.path)
   HAVING count(DISTINCT c.category_id)=1
  ) fallback ON true
 ), category_mapped AS MATERIALIZED (
  SELECT DISTINCT ON (a.farmacia_codigo,a.articulo_id) a.farmacia_codigo,a.articulo_id,p.category_id,p.category
  FROM sold_assignments a JOIN resolved_paths p ON p.farmacia_codigo=a.farmacia_codigo AND p.leaf_id=a.leaf_id AND p.path=a.path
  WHERE p.category_id IS NOT NULL
  ORDER BY a.farmacia_codigo,a.articulo_id,p.leaf_level DESC NULLS LAST,
   CASE WHEN p.leaf_id ~ '^[0-9]+$' THEN p.leaf_id::numeric END ASC NULLS LAST,p.leaf_id,p.category_id
 )${families?`, family_candidates AS MATERIALIZED (
  SELECT a.farmacia_codigo,${reference("a.ref")} AS articulo_id,f.category_id,f.name AS category
  FROM (SELECT upper(btrim(farmacia_codigo)) AS farmacia_codigo,upper(btrim(origen_id)) AS ref,btrim(familia) AS family_id
    FROM ${q}.articulos WHERE upper(btrim(farmacia_codigo))=ANY($3::text[])) a
  JOIN family_groups f USING(farmacia_codigo,family_id)
  ${numericJoin("a.farmacia_codigo","a.ref")}
 ), family_mapped AS (
  SELECT f.farmacia_codigo,f.articulo_id,min(f.category_id) AS category_id,min(f.category) AS category
  FROM family_candidates f JOIN sold_refs r ON r.lookup=${refKey("f.farmacia_codigo","f.articulo_id")}
  GROUP BY f.farmacia_codigo,f.articulo_id HAVING count(DISTINCT f.category_id)=1
 )`:""}, mapped AS MATERIALIZED (
  SELECT * FROM category_mapped
  ${families?"UNION ALL SELECT f.* FROM family_mapped f WHERE NOT EXISTS(SELECT 1 FROM category_mapped c WHERE c.farmacia_codigo=f.farmacia_codigo AND c.articulo_id=f.articulo_id)":""}
 )`;
 if(brands){
  const expression=["marca","marca_comercial"].filter(k=>brands.includes(k)).map(k=>"nullif(upper(btrim(a."+k+"::text)),'')");
  if(!articles||!expression.length)throw Error("Sin maestro de marcas");
  return common+`, brand_refs AS (
   SELECT upper(btrim(a.farmacia_codigo)) AS farmacia_codigo,upper(btrim(a.origen_id)) AS ref,
    coalesce(${expression.join(",")},'Sin marca') AS brand
   FROM ${q}.articulos a WHERE upper(btrim(a.farmacia_codigo))=ANY($3::text[])
  ), brands AS (
   SELECT a.farmacia_codigo,${reference("a.ref")} AS articulo_id,
    CASE WHEN count(DISTINCT a.brand)=1 THEN min(a.brand) END AS brand
   FROM brand_refs a ${numericJoin("a.farmacia_codigo","a.ref")}
   GROUP BY 1,2
  )
  SELECT m.category AS category,coalesce(b.brand,'Sin marca') AS brand,
   CASE WHEN count(v.venta)=count(*) THEN sum(v.venta)::float8 END AS sales
  FROM sales_lines v JOIN mapped m USING(farmacia_codigo,articulo_id)
  LEFT JOIN brands b USING(farmacia_codigo,articulo_id)
  GROUP BY 1,2`;
 }
 // Resolver categoría Y segmento para cada referencia, no por cada línea de
 // venta. La materialización impide que los GROUPING SETS reordenen el cruce
 // del maestro y lo repitan sobre todos los documentos del mes.
 const classified=segments?`, mapped_keys AS MATERIALIZED (
  SELECT ${refKey("farmacia_codigo","articulo_id")} AS lookup,category_id,category FROM mapped
 ), classified_refs AS MATERIALIZED (
  SELECT r.raw_lookup,r.segment,m.category_id,m.category
  FROM keyed_refs r LEFT JOIN mapped_keys m ON m.lookup=${refKey("r.farmacia_codigo","r.articulo_id")}
 ), classified_sales AS MATERIALIZED (
  SELECT v.farmacia_codigo,v.sistema_origen,v.documento_id,v.day,v."sellerId",
   coalesce(r.segment,'SIN_DETERMINAR') AS segment,r.category_id,r.category,v.venta,v.unidades
  FROM raw_sales v LEFT JOIN classified_refs r ON r.raw_lookup=${refKey("v.farmacia_codigo","v.raw_articulo_id")}
 )`:"";
 return common+classified+`, documents AS (
${segments?`  SELECT v.farmacia_codigo,v.sistema_origen,v.documento_id,v.day,v."sellerId",
   CASE WHEN grouping(v.category_id)=1 AND grouping(v.segment)=1 THEN 'total'
    WHEN grouping(v.category_id)=0 AND grouping(v.segment)=1 THEN 'category'
    WHEN grouping(v.category_id)=1 THEN 'segment' ELSE 'category_segment' END AS kind,
   CASE WHEN grouping(v.segment)=0 THEN v.segment WHEN grouping(v.category_id)=0 THEN v.category END AS family,
   v.category_id AS "categoryId",
   CASE WHEN count(v.venta)=count(*) THEN sum(v.venta) END AS sales,
   CASE WHEN count(v.unidades)=count(*) THEN sum(v.unidades) END AS units
  FROM classified_sales v
  GROUP BY v.farmacia_codigo,v.sistema_origen,v.documento_id,v.day,v."sellerId",
   GROUPING SETS ((),(v.category_id,v.category),(v.segment),(v.category_id,v.category,v.segment))
  HAVING grouping(v.category_id)=1 OR v.category_id IS NOT NULL`:`  SELECT farmacia_codigo,sistema_origen,documento_id,day,"sellerId",
   'total' AS kind,NULL::text AS family,NULL::text AS "categoryId",
   CASE WHEN count(venta)=count(*) THEN sum(venta) END AS sales,
   CASE WHEN count(unidades)=count(*) THEN sum(unidades) END AS units
  FROM sales_lines GROUP BY farmacia_codigo,sistema_origen,documento_id,day,"sellerId"
  UNION ALL
  SELECT v.farmacia_codigo,v.sistema_origen,v.documento_id,v.day,v."sellerId",
   'category' AS kind,m.category AS family,m.category_id AS "categoryId",
   CASE WHEN count(v.venta)=count(*) THEN sum(v.venta) END AS sales,
   CASE WHEN count(v.unidades)=count(*) THEN sum(v.unidades) END AS units
  FROM sales_lines v JOIN mapped m USING (farmacia_codigo,articulo_id)
  WHERE m.category_id IS NOT NULL
  GROUP BY v.farmacia_codigo,v.sistema_origen,v.documento_id,v.day,v."sellerId",m.category_id,m.category`}
 )
 SELECT farmacia_codigo AS code,"sellerId",left(day,7) AS month,day,kind,family,"categoryId",
  count(*)::int AS tickets,
  CASE WHEN count(sales)=count(*) THEN sum(sales)::float8 END AS sales,
  CASE WHEN count(units)=count(*) THEN sum(units)::float8 END AS units
 FROM documents GROUP BY farmacia_codigo,"sellerId",day,kind,family,"categoryId"`;
}

export function setupSalesOverview(app,pool,{requireTenant,employeeHistory,categoryHistory,summaryHistory}){
 // El catálogo no depende del período. Compartirlo entre tramos y comparativas.
 const categoryCatalogCache=new Map();
 async function employeeCatalog(scope){
  const key=JSON.stringify([scope.schema,scope.tenant,[...scope.codes].sort()]);
  const cached=categoryCatalogCache.get(key);
  if(cached&&Date.now()-cached.at<60000)return cached.promise;
  const promise=(async()=>{
   const features=await employeeCategoryFeatures(scope.schema,pool);
   return pool.query({text:employeeCategoryCatalogSQL(scope.schema,features),values:[scope.codes],query_timeout:8000});
  })();
  categoryCatalogCache.set(key,{at:Date.now(),promise});
  while(categoryCatalogCache.size>64)categoryCatalogCache.delete(categoryCatalogCache.keys().next().value);
  try{return await promise}catch(error){if(categoryCatalogCache.get(key)?.promise===promise)categoryCatalogCache.delete(key);throw error}
 }
 app.get("/api/analytics/ventas/rendimiento-empleados",...requireTenant(),async(req,res,next)=>{
  let conn;
  try{
   const ctx=req.context;
   if(ctx.client.demo||ctx.role!=="superadministrador"&&(!ctx.modules?.ventas||!ctx.sections?.ventas))
    return res.status(403).json({error:"Acceso a ventas no autorizado"});
   const s=salesScope(req,res);if(!s)return;
   res.setHeader("Cache-Control","private, no-store");
   if(!s.ids.length)return res.json({rows:[]});
   const sites=new Map(ctx.pharmacies.filter(p=>s.ids.includes(Number(p.id)))
    .map(p=>[String(p.databaseCode||p.sourceCode).trim().toUpperCase(),p]));
   conn=await pool.connect();
   await conn.query("BEGIN READ ONLY");
   await conn.query("SET LOCAL statement_timeout='100s'");
   const {rows}=await conn.query({text:employeePerformanceSQL(s.schema),
    values:[s.from,s.to,s.codes],query_timeout:108000});
   await conn.query("ROLLBACK");
   conn.release();conn=null;
   const records=rows.map(({code,...row})=>{
    const site=sites.get(code);
    return {...row,pharmacyId:site.id,pharmacy:site.name};
   });
   let named=records;
   try{named=await nameCommercialRows(pool,ctx,records)}
   catch{ /* El código sigue identificando al empleado si falta el maestro. */ }
   res.json({rows:named});
  }catch(error){if(conn)await conn.query("ROLLBACK").catch(()=>{});next(error)}
  finally{conn?.release()}
 });
 app.get("/api/analytics/ventas/rendimiento-empleados-marcas",...requireTenant(),async(req,res,next)=>{
  let conn;
  try{
   const c=req.context;
   if(c.client.demo||c.role!=="superadministrador"&&(!c.modules?.ventas||!c.sections?.ventas))
    return res.status(403).json({error:"Acceso a ventas no autorizado"});
   const s=salesScope(req,res);if(!s)return;
   const seller=req.query.seller;
   if(s.ids.length!==1||typeof seller!=="string"||!seller.trim()||seller.length>120)
    return res.status(400).json({error:"Selecciona un empleado y una farmacia"});
   const features=await employeeCategoryFeatures(s.schema,pool);
   if(!features.articles||!features.brands.length)
    return res.status(409).json({error:"El maestro de artículos de esta farmacia no incluye marcas."});
   conn=await pool.connect();
   await conn.query("BEGIN READ ONLY");
   await conn.query("SET LOCAL statement_timeout='100s'");
   await conn.query("SET LOCAL enable_mergejoin = off");
   await conn.query("SET LOCAL jit = off");
   const {rows}=await conn.query({text:employeeCategorySQL(s.schema,features),
    values:[s.from,s.to,s.codes,s.tenant,seller.trim()],query_timeout:108000});
   res.json({rows});
  }catch(e){next(e)}
  finally{if(conn){await conn.query("ROLLBACK").catch(()=>{});conn.release()}}
 });
 const employees=(detail,category=false)=>async(req,res,next)=>{
  let conn;
  try{
   const ctx=req.context;
   if(ctx.client.demo||ctx.role!=="superadministrador"&&(!ctx.modules?.ventas||!ctx.sections?.ventas))
    return res.status(403).json({error:"Acceso a ventas no autorizado"});
   const s=salesScope(req,res);if(!s)return;
   res.setHeader("Cache-Control","private, no-store");
   if(!s.ids.length)return res.json(category?{rows:[],categories:[]}:{rows:[]});
   const sites=new Map(ctx.pharmacies.filter(p=>s.ids.includes(Number(p.id)))
    .map(p=>[String(p.databaseCode||p.sourceCode).trim().toUpperCase(),p]));
   const history=category?categoryHistory:detail?employeeHistory:categoryHistory||employeeHistory;
   const cachedOnly=category&&req.query.cierres==="1";
   const pending=[];
   const onMissing=cachedOnly&&req.query.compacto==="1"?parts=>{
    for(const part of parts){
     const ids=part.codes.map(code=>sites.get(code)?.id);
     if(!ids.length||ids.some(id=>!id))throw Error("Falta la farmacia del cierre");
     pending.push({from:part.from,to:part.to,ids});
    }
   }:undefined;
   let rows,categories;
   const asyncPrepare=req.query.preparar==="1"&&(category?categoryHistory:!detail?summaryHistory:null);
   if(asyncPrepare?.prepare){
    // El resumen aprovecha primero los cierres de categorías. Si todavía no
    // existen, tiene un histórico independiente, mucho más barato de calcular.
    let prepared=null;
    if(!category&&categoryHistory){
     const gaps=categoryHistory.coverage?await categoryHistory.coverage(s):null;
     if(gaps?.length===0)prepared=await categoryHistory.read(s,false,{cachedOnly:true});
    }
    if(prepared!==null)prepared={rows:prepared};
    else prepared=await asyncPrepare.prepare(s);
    if(prepared.unsupported)return res.json({unsupported:true});
    if(!prepared.rows){
     if(prepared.failed&&prepared.failed===prepared.missing)
      return res.status(503).json({error:"No se pudo preparar parte del histórico. Vuelve a actualizar dentro de dos minutos."});
     return res.status(202).json({status:"preparing",missing:prepared.missing,retryAfterMs:3000});
    }
    rows=prepared.rows;
    categories=category?(await employeeCatalog(s)).rows:undefined;
   }
   if(!rows&&history){
    // Solapar la consulta del maestro con la de los cierres. Si falta algún
    // mes, el navegador volverá por tramos con su propio límite de tiempo.
    const [data,catalog]=await Promise.all([history.read(s,detail,{cachedOnly,onMissing}),category?employeeCatalog(s):null]);
    if(data===null)return res.json({missing:true});
    rows=data;
    categories=catalog?.rows;
   }else if(!rows){
    if(cachedOnly)return res.json({missing:true});
    if(category)categories=(await employeeCatalog(s)).rows;
    conn=await pool.connect();
    await conn.query("BEGIN READ ONLY");
    await conn.query("SET LOCAL statement_timeout='100s'");
    ({rows}=await conn.query({text:category?await employeeCategorySQLForSchema(s.schema,conn):detail?employeePerformanceDetailSQL(s.schema):employeeMonthlySQL(s.schema),
     values:detail?[s.from,s.to,s.codes,s.tenant]:[s.from,s.to,s.codes],query_timeout:108000}));
    await conn.query("ROLLBACK");
    conn.release();conn=null;
   }
   if(category)categories=categories.flatMap(({code,...row})=>{
    const site=sites.get(String(code).trim().toUpperCase());
    return site?[{...row,pharmacyId:site.id}]:[];
   });
   if(category&&req.query.compacto==="1"){
    // Enviar farmacia y nombre sólo una vez por vendedor, no en cada
    // combinación de mes, categoría y segmento.
    const index=new Map(),people=[],values=[];
    for(const r of rows){
     const site=sites.get(String(r.code).trim().toUpperCase());
     if(!site)continue;
     const key=JSON.stringify([site.id,r.sellerId]);
     if(!index.has(key)){
      index.set(key,people.length);
      people.push({pharmacyId:site.id,pharmacy:site.name,sellerId:r.sellerId});
     }
     values.push([index.get(key),r.month,r.kind,r.categoryId,r.family,r.sales,r.units,r.tickets]);
    }
    let sellers=people;
    try{sellers=await nameCommercialRows(pool,ctx,people)}catch{/* Conservar el código ERP. */}
    return res.json({sellers,values,categories,pending});
   }
   const records=rows.flatMap(({code,...row})=>{
    const site=sites.get(String(code).trim().toUpperCase());
    return site?[{...row,pharmacyId:site.id,pharmacy:site.name}]:[];
   });
   let named=records;
   try{named=await nameCommercialRows(pool,ctx,records)}
   catch{ /* El código sigue identificando al empleado si falta el maestro. */ }
   res.json(category?{rows:named,categories}:{rows:named});
  }catch(error){
   if(conn)await conn.query("ROLLBACK").catch(()=>{});
   if(category&&["42P01","42703"].includes(error.code))return res.status(409).json({error:"No están disponibles las tablas de categorías para este cliente. Comprueba la sincronización."});
   next(error);
  }
  finally{conn?.release()}
 };
 app.get("/api/analytics/ventas/rendimiento-empleados-categorias",...requireTenant(),employees(true,true));
 app.get("/api/analytics/ventas/rendimiento-empleados-detalle",...requireTenant(),employees(true));
 app.get("/api/analytics/ventas/rendimiento-empleados-mensual",...requireTenant(),employees(false));
 app.get("/api/analytics/ventas/familias-ranking",...requireTenant(),async(req,res,next)=>{
  try{
   const s=salesScope(req,res);if(!s)return;
   if(!s.ids.length)return res.json(mergeSalesFamilyRows([]));
   const {rows}=await pool.query({text:buildSalesFamilyRankingSQL(s.schema),
    values:[s.from,s.to,s.codes,s.tenant],query_timeout:22000});
   res.json(mergeSalesFamilyRows(rows));
  }catch(e){next(e)}
 });
 app.get("/api/analytics/ventas/ticket-actividad",...requireTenant(),async(req,res,next)=>{
  const scope=salesScope(req,res);if(!scope)return;
  const granularity=String(req.query.granularidad||"month");
  if(!["hour","day","month","year"].includes(granularity))
   return res.status(400).json({error:"Granularidad no válida"});
  if(!scope.ids.length)return res.json({sellers:[],series:[]});
  let conn;
  try{
   conn=await pool.connect();
   await conn.query("BEGIN READ ONLY");
   await conn.query("SET LOCAL statement_timeout='90s'");
   const {rows}=await conn.query({text:buildSalesTicketActivitySQL(scope.schema),
    values:[scope.from,scope.to,scope.codes,granularity],query_timeout:98000});
   await conn.query("ROLLBACK");
   res.setHeader?.("Cache-Control","private, no-store");
   res.json(summarizeSalesTicketActivity(rows,req.context.pharmacies,scope.ids,granularity));
  }catch(error){if(conn)await conn.query("ROLLBACK").catch(()=>{});next(error)}
  finally{conn?.release()}
 });
 app.get("/api/analytics/ventas/ticket-familias",...requireTenant(),async(req,res,next)=>{
  const scope=salesScope(req,res);if(!scope)return;
  if(!scope.ids.length)return res.json({families:[]});
  let conn;
  try{
   conn=await pool.connect();
   await conn.query("BEGIN READ ONLY");
   await conn.query("SET LOCAL statement_timeout='95s'");
   const {rows}=await conn.query({text:buildSalesFamilyTicketSQL(scope.schema),
    values:[scope.from,scope.to,scope.codes,scope.tenant],query_timeout:103000});
   await conn.query("ROLLBACK");
   res.setHeader?.("Cache-Control","private, no-store");
   res.json(summarizeSalesFamilyTicketRows(rows));
  }catch(error){if(conn)await conn.query("ROLLBACK").catch(()=>{});next(error)}
  finally{conn?.release()}
 });
 app.get("/api/analytics/ventas/horarios-tickets",...requireTenant(),async(req,res,next)=>{
  const s=salesScope(req,res);if(!s)return;
  if(!s.ids.length)return res.json(summarizeSalesTicketHeatmap([]));
  let conn;
  try{
   conn=await pool.connect();
   await conn.query("BEGIN READ ONLY");
   await conn.query("SET LOCAL statement_timeout='90s'");
   const {rows}=await conn.query({text:buildSalesTicketHeatmapSQL(s.schema),
    values:[s.from,s.to,s.codes],query_timeout:98000});
   await conn.query("ROLLBACK");
   res.setHeader?.("Cache-Control","private, no-store");
   res.json(summarizeSalesTicketHeatmap(rows));
  }catch(error){
   if(conn)await conn.query("ROLLBACK").catch(()=>{});
   next(error);
  }finally{conn?.release()}
 });
 app.get("/api/analytics/ventas/ticket-medio-rapido",...requireTenant(),async(req,res,next)=>{
  const s=salesScope(req,res);if(!s)return;
  if(!s.ids.length)return res.json(summarizeSalesTicketCounts([],[],[]));
  let conn;
  try{
   conn=await pool.connect();
   await conn.query("BEGIN READ ONLY");
   await conn.query("SET LOCAL statement_timeout='90s'");
   const {rows}=await conn.query({text:buildSalesTicketCountsSQL(s.schema),
    values:[s.from,s.to,s.codes],query_timeout:98000});
   await conn.query("ROLLBACK");
   res.json(summarizeSalesTicketCounts(rows,req.context.pharmacies,s.ids));
  }catch(error){
   if(conn)await conn.query("ROLLBACK").catch(()=>{});
   next(error);
  }finally{conn?.release()}
 });
 app.get("/api/analytics/ventas/ticket-medio",...requireTenant(),async(req,res,next)=>{
  try{
   const s=salesScope(req,res);if(!s)return;
   if(!s.ids.length)return res.json(summarizeSalesTickets([],[],[]));
   const {rows}=await pool.query({text:buildSalesTicketsSQL(s.schema),
    values:[s.from,s.to,s.codes],query_timeout:90000});
   res.json(summarizeSalesTickets(rows,req.context.pharmacies,s.ids));
  }catch(e){next(e)}
 });
}

