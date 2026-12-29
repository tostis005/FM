import {retailLines} from "./retailSales.js";
import {sellOutSegments,sellOutMonthEnd,planSellOutMonths,sellOutWarmupDelay} from "./sellOutHistory.js";
export {sellOutSegments} from "./sellOutHistory.js";
import {normalizeLabName,normalizedLabSQL as norm} from "./laboratoryIdentity.js";
import {pharmacyDataCodeSQL} from "./pharmacyCodes.js";
import {validSalesDateRange} from "./salesAnalysisPeriod.js";
import {laboratorySavings} from "./salesLaboratoryModel.js";
import {readGenericHistoricalReferences} from "./genericPriceReferences.js";
import {planGenericSalesSources} from "./genericOfferSalesSources.js";
import {listUnifiedSuppliers,readUnifiedSupplierCN,readUnifiedLaboratoryOptions} from "./unifiedSuppliers.js";
import {laboratoryAllowedSites} from "./laboratoryOptionCache.js";
export {laboratoryAllowedSites} from "./laboratoryOptionCache.js";
import {hasNativeNormalizedCN} from "./articleSchemaCache.js";
// Match supplier codes using the same normalization as the purchasing planner.
export const supplierCodeSQL=e=>"CASE WHEN btrim(coalesce("+e+"::text,'')) ~ '^[0-9]+$' THEN coalesce(nullif(ltrim(btrim("+e+"::text),'0'),''),'0') ELSE upper(btrim(coalesce("+e+"::text,''))) END";
const validCN=e=>"CASE WHEN btrim(coalesce("+e+"::text,''))~'^[0-9]{6,7}$' THEN btrim("+e+"::text) END";
const official=a=>"coalesce(nullif(btrim("+a+".laboratorio_comercializador),''),nullif(btrim("+a+".laboratorio_titular),''),nullif(btrim("+a+".laboratorio),''))";
// WAO usa exclusivamente el origen ALMACEN. AMP se conserva en la base de
// datos, pero queda fuera de todos los cálculos del análisis por laboratorio.
const pharmacies="WITH pharmacies AS MATERIALIZED (SELECT f.id,"+pharmacyDataCodeSQL("f")+" AS code,coalesce(f.tipo_establecimiento='almacen',false) AS is_warehouse FROM farmetrica.farmacias f WHERE f.cliente_slug=$1 AND f.id=ANY($2::int[]) AND NOT (f.cliente_slug='ampedia' AND upper(btrim(coalesce(f.codigo_origen,'')))='AMP'))";
export function aggregateLaboratorySites(rows,sites){
 const byCode=new Map(sites.map(p=>[String(p.code),String(p.id)])),totals=new Map();
 for(const row of rows){
  const id=byCode.get(String(row.code));if(!id)continue;
  const total=totals.get(id)||{id,units:0,amount:0};
  total.units+=Number(row.units||0);total.amount+=Number(row.amount||0);totals.set(id,total);
 }
 return [...totals.values()];
}
function scope(req,res,dates){
 const c=req.context,raw=String(req.query.farmacias||""),allowed=laboratoryAllowedSites(c),ids=[...new Set(raw?raw.split(",").map(Number):allowed)],from=String(req.query.desde||""),to=String(req.query.hasta||"");
 if(!/^[a-z][a-z0-9_]{1,62}$/.test(c.client.schema)||raw.length>2000||ids.length>100||ids.some(x=>!Number.isSafeInteger(x)||!allowed.includes(x))||dates&&!validSalesDateRange(from,to)){res.status(400).json({error:"Período o farmacias no autorizados"});return null;}
 const admin=c.role==="superadministrador";
 const commercial=req.query.alcance==="proveedor";
 const purchaseModuleAccess=admin||c.modules?.compras===true&&(!c.sections||c.sections.compras===true||c.sections["compras-recepciones"]===true);
 // El informe de Ventas autoriza sus propios indicadores de compras, no las
 // rutas del módulo de Compras. La cartera histórica por proveedor conserva su permiso.
 const salesReportAccess=admin||c.modules?.ventas===true&&(!c.sections||c.sections.ventas===true);
 const canBuy=commercial?purchaseModuleAccess:salesReportAccess;
 return {tenant:c.client.slug,schema:'"'+c.client.schema+'"',ids,from,to,refresh:/^\d{1,16}$/.test(String(req.query.refrescar||""))?String(req.query.refrescar):"",context:c,commercial,canBuy,canTariff:admin||c.modules?.genericos===true&&(!c.sections||c.sections.genericos===true)};
}
// Caché breve de IDENTIDADES, no de movimientos ni importes. Comparte las
// peticiones concurrentes de ventas y compras; no conserva consultas fallidas.
function shortCache(ttl=90000,limit=64){
 const map=new Map();
 return (key,load)=>{
  const now=Date.now(),entry=map.get(key);
  if(entry&&(entry.pending||entry.expires>now))return entry.promise;
  const next={pending:true,expires:now+ttl};
  next.promise=Promise.resolve().then(load).then(value=>{next.pending=false;next.expires=Date.now()+ttl;return value},e=>{if(map.get(key)===next)map.delete(key);throw e});
  map.delete(key);map.set(key,next);
  for(const [k,v] of map){if(map.size<=limit)break;if(!v.pending)map.delete(k);}
  return next.promise;
 };
}
const scopeKey=s=>JSON.stringify([s.tenant,s.schema,[...s.ids].sort((a,b)=>a-b),s.canBuy,s.canTariff,Boolean(s.context?.client?.demo),s.refresh||""]);
const plannerKey=key=>/^P:[1-9][0-9]{0,17}$/.test(key);
const localKey=r=>JSON.stringify([r.code,r.article]);
const familyKey=r=>r.familyId==null?"sin-clasificar":String(r.familyId);
const familyName=r=>r.familyId==null?"Sin clasificar":String(r.familyName||"Sin nombre");
const searchFold=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
export function parseLaboratoryFilters(query){
 const raw=query.articulos??"",family=query.familias??"";
 if(typeof raw!=="string"||typeof family!=="string"||raw.length>4000||family.length>2000)return null;
 const families=[...new Set(family.split(",").map(x=>x.trim()).filter(Boolean))].sort();
 if(families.length>100||families.some(x=>! /^(?:[1-9][0-9]{0,17}|sin-clasificar)$/.test(x)))return null;
 const terms=[...new Set(raw.split(/[\r\n\t;,]+/).map(x=>searchFold(x)).filter(Boolean).flatMap(x=>/^[0-9]+(?:\s+[0-9]+)+$/.test(x)?x.split(/\s+/):[x]))].sort();
 if(terms.length>250)return null;
 return {families,terms};
}
const hasFilters=f=>f.families.length>0||f.terms.length>0;
export function filterLaboratoryKeys(keys,filters){
 const {families,terms}=filters;
 if(!hasFilters(filters))return keys;
 // Los CN y EAN son identificadores exactos; las descripciones permiten
 // varias palabras sin importar su orden. Cada entrada pegada es una alternativa.
 const matchedCNs=new Set(),matchedLocals=new Set();
 if(terms.length)for(const k of keys){
  const desc=searchFold([k.name,k.erpName].filter(Boolean).join(" "));
  if(terms.some(t=>/^\d+$/.test(t)?(String(k.cn??"")===t||String(k.ean??"")===t):t.split(/\s+/).every(word=>desc.includes(word)))){
   if(k.cn)matchedCNs.add(String(k.cn));
   matchedLocals.add(localKey(k));
  }
 }
 return keys.filter(k=>(!families.length||families.includes(familyKey(k)))&&(!terms.length||matchedLocals.has(localKey(k))||k.cn&&matchedCNs.has(String(k.cn))));
}
export function laboratoryFamilyOptions(keys){
 const map=new Map(keys.map(k=>[familyKey(k),{key:familyKey(k),name:familyName(k)}]));
 return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name,"es"));
}
export function laboratoryCatalogueMatches(keys){
 const grouped=new Map();
 for(const k of keys){
  const reference=k.cn||"ERP:"+k.code+":"+k.article;
  const p=grouped.get(reference)||{reference,cn:k.cn,name:k.name,eans:new Set(),families:new Set()};
  if(k.ean)p.eans.add(String(k.ean));p.families.add(familyName(k));grouped.set(reference,p);
 }
 return [...grouped.values()].map(p=>({...p,eans:[...p.eans].sort(),families:[...p.families].sort((a,b)=>a.localeCompare(b,"es"))})).sort((a,b)=>String(a.name).localeCompare(String(b.name),"es"));
}
export function aggregateLaboratoryFamilies(keys,rows){
 const index=new Map(keys.map(k=>[localKey(k),k])),groups=new Map();
 for(const r of rows){
  const k=index.get(localKey(r));if(!k)continue;
  const key=familyKey(k),g=groups.get(key)||{key,name:familyName(k),units:0,revenue:0};
  g.units+=Number(r.units||0);g.revenue+=Number(r.amount||0);groups.set(key,g);
 }
 return [...groups.values()].map(g=>({...g,revenue:Math.round(g.revenue*100)/100})).sort((a,b)=>b.revenue-a.revenue||a.name.localeCompare(b.name,"es"));
}
export function filteredDirectRows(rows,keys){
 if(!rows.length)return rows; // Sin vínculo de laboratorio no equivale a cero.
 const allowed=new Set(keys.map(localKey));
 const matched=rows.filter(r=>r.code&&String(r.article??"").trim()&&allowed.has(localKey(r)));
 return [...matched,{code:null,article:null,units:0,amount:0}];
}
// Enriquecer exclusivamente las claves ya autorizadas del laboratorio. El
// maestro global tiene una única asignación por cliente, farmacia y artículo.
export function laboratoryMetadataSQL(s,sql){
 return "WITH lab_keys AS MATERIALIZED ("+sql+"), lab_metadata AS MATERIALIZED (SELECT DISTINCT ON(k.code,k.article) k.code,k.article,a.nombre AS \"erpName\",CASE WHEN btrim(coalesce(to_jsonb(a)->>'ean',''))~'^[0-9]{8,14}$' THEN btrim(to_jsonb(a)->>'ean') END AS ean FROM (SELECT DISTINCT code,article FROM lab_keys) k JOIN "+s.schema+".articulos a ON upper(btrim(a.farmacia_codigo))=k.code AND a.origen_id::text=k.article ORDER BY k.code,k.article,a.sincronizado_en DESC NULLS LAST) SELECT k.*,m.ean,m.\"erpName\",g.id::text AS \"familyId\",g.nombre AS \"familyName\" FROM lab_keys k LEFT JOIN lab_metadata m ON m.code=k.code AND m.article=k.article LEFT JOIN farmetrica.familias_globales_articulos l ON l.cliente_slug=$1 AND l.farmacia_codigo=k.code AND l.articulo_origen_id=k.article LEFT JOIN farmetrica.familias_globales g ON g.cliente_slug=$1 AND g.id=l.familia_id AND g.activo";
}
// La identidad de producto NO procede de compras, proveedor habitual ni tarifa.
// Un ID ERP nunca se convierte por coincidencia numérica en un CN de AEMPS.
const cnExpression=(a="a")=>validCN(a+".codigo_nacional");
// CN/EAN de la ficha, nunca del ID ERP. Maestro explícito de artículos
// también cubre parafarmacia. Una compra no determina el fabricante.
// El EAN es opcional. Evitar serializar dos veces la ficha completa de cada artículo.
async function articleEAN(pool,s){
 try{
  const {rows:[row]}=await pool.query({text:"SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=$1 AND table_name='articulos' AND column_name='ean') AS available",values:[s.context.client.schema],query_timeout:1500});
  return row?.available;
 }catch{return undefined}
}
const eanSQL=available=>available===true?"a.ean::text":available===false?"NULL::text":"(to_jsonb(a)->>'ean')";
const productIdentitySQL=(s,ean)=>pharmacies+", local AS MATERIALIZED (SELECT DISTINCT ON(f.code,a.origen_id) f.code,a.origen_id::text AS article,"+cnExpression()+" AS cn,CASE WHEN btrim(coalesce("+eanSQL(ean)+",''))~'^[0-9]{8,14}$' THEN btrim("+eanSQL(ean)+") END AS ean,a.nombre AS name,a.laboratorio AS laboratory FROM "+s.schema+".articulos a JOIN pharmacies f ON upper(btrim(a.farmacia_codigo))=f.code WHERE nullif(a.origen_id::text,'') IS NOT NULL ORDER BY f.code,a.origen_id,a.sincronizado_en DESC NULLS LAST), "+
 "master AS MATERIALIZED (SELECT codigo,array_agg(DISTINCT "+norm("laboratorio_nombre")+") AS labs FROM farmetrica.articulos_laboratorio_maestro WHERE nullif(btrim(laboratorio_nombre),'') IS NOT NULL GROUP BY codigo), "+
 "identified AS MATERIALIZED (SELECT a.*,n.nombre AS official_name,n.dcpf,n.generico AS generic,"+norm(official("n"))+" AS official_lab,"+norm("a.laboratory")+" AS erp_lab,ARRAY(SELECT DISTINCT x FROM unnest(coalesce(mc.labs,ARRAY[]::text[])||coalesce(me.labs,ARRAY[]::text[])) x WHERE x<>'') AS master_labs FROM local a LEFT JOIN farmetrica.nomenclator_presentaciones n ON n.cn=a.cn LEFT JOIN master mc ON mc.codigo=a.cn LEFT JOIN master me ON me.codigo=a.ean), "+
 "resolved AS MATERIALIZED (SELECT a.*,CASE WHEN official_lab<>'' THEN official_lab WHEN cardinality(master_labs)=1 THEN master_labs[1] WHEN cardinality(master_labs)>1 THEN NULL ELSE nullif(erp_lab,'') END AS lab,CASE WHEN official_lab<>'' THEN 'nomenclator' WHEN cardinality(master_labs)=1 THEN 'maestro' WHEN cardinality(master_labs)>1 THEN 'conflicto' WHEN erp_lab<>'' THEN 'erp' ELSE 'sin_identificar' END AS identity_source FROM identified a), "+
 "selected_cn AS MATERIALIZED (SELECT cn,min(lab) AS lab FROM resolved WHERE cn IS NOT NULL GROUP BY cn HAVING count(DISTINCT lab)=1 AND NOT bool_or(identity_source='conflicto')), "+
 "selected_ean AS MATERIALIZED (SELECT ean,min(lab) AS lab FROM resolved WHERE ean IS NOT NULL GROUP BY ean HAVING count(DISTINCT lab)=1 AND NOT bool_or(identity_source='conflicto')) ";
const resolvedLab="CASE WHEN a.cn IS NOT NULL THEN sc.lab WHEN a.ean IS NOT NULL THEN se.lab ELSE a.lab END";
export function laboratoryKeysSQL(s,ean){
 return productIdentitySQL(s,ean)+"SELECT a.code,a.article,a.cn,a.ean,a.name AS \"erpName\",coalesce(a.official_name,nullif(btrim(a.name),''),a.article) AS name,a.dcpf,a.generic,a.official_lab AS manufacturer FROM resolved a LEFT JOIN selected_cn sc ON sc.cn=a.cn LEFT JOIN selected_ean se ON se.ean=a.ean WHERE "+resolvedLab+"=$3";
}
export function commercialKeysSQL(s){
 // Cartera comercial independiente: referencias compradas al proveedor
 // dentro del período, sin inferir fabricante ni ahorro.
 return pharmacies+", direct_articles AS MATERIALIZED (SELECT DISTINCT code,article FROM jsonb_to_recordset($3::jsonb) AS d(code text,article text) WHERE nullif(btrim(article),'') IS NOT NULL) SELECT d.code,d.article,a.cn,coalesce(nullif(btrim(a.name),''),d.article) AS name,NULL::text AS dcpf,false AS generic FROM direct_articles d JOIN pharmacies f ON f.code=d.code LEFT JOIN LATERAL (SELECT "+cnExpression()+" AS cn,a.nombre AS name FROM "+s.schema+".articulos a WHERE upper(btrim(a.farmacia_codigo))=d.code AND a.origen_id::text=d.article ORDER BY a.sincronizado_en DESC NULLS LAST LIMIT 1) a ON true";
}
// El universo comercial viene del MISMO catálogo que el preparador.
// Resolver sus referencias en cada farmacia una sola vez. No admitir una
// coincidencia de ID interno cuando existe un CN explícito contradictorio.
export function plannerLaboratoryKeysSQL(s,native){
 const cn=validCN("a.codigo_nacional"),normalized=native?validCN("a.cn_normalizado"):"NULL::text";
 return pharmacies+", refs AS MATERIALIZED (SELECT DISTINCT ON(reference) reference,cn,name FROM jsonb_to_recordset($3::jsonb) AS r(reference text,cn text,name text) ORDER BY reference), "+
 "direct_articles AS MATERIALIZED (SELECT DISTINCT code,article FROM jsonb_to_recordset($4::jsonb) AS d(code text,article text) WHERE nullif(btrim(article),'') IS NOT NULL), "+
 "local AS MATERIALIZED (SELECT DISTINCT ON(f.code,a.origen_id) f.id,f.code,a.origen_id::text AS article,"+cn+" AS explicit_cn,"+normalized+" AS normalized_cn,a.nombre AS name FROM "+s.schema+".articulos a JOIN pharmacies f ON upper(btrim(a.farmacia_codigo))=f.code WHERE nullif(btrim(a.origen_id::text),'') IS NOT NULL ORDER BY f.code,a.origen_id,a.sincronizado_en DESC NULLS LAST), "+
 "mapped AS MATERIALIZED (SELECT a.*,coalesce(a.explicit_cn,a.normalized_cn) AS confirmed_cn,coalesce(a.explicit_cn,a.normalized_cn,CASE WHEN a.article~'^[0-9]{6,7}$' THEN a.article END) AS lookup_cn FROM local a), "+
 "official_generic_cn AS MATERIALIZED (SELECT n.cn,n.nombre AS name FROM farmetrica.nomenclator_presentaciones n WHERE n.generico=true AND nullif(btrim(n.dcpf::text),'') IS NOT NULL AND "+norm(official("n"))+"=$5), "+
 "commercial_cn AS MATERIALIZED (SELECT cn,coalesce(min(name) FILTER(WHERE priority=0),min(name)) AS name FROM (SELECT cn,name,0 AS priority FROM refs WHERE cn IS NOT NULL UNION ALL SELECT a.confirmed_cn,a.name,1 FROM mapped a JOIN direct_articles d ON d.code=a.code AND d.article=a.article WHERE a.confirmed_cn IS NOT NULL UNION ALL SELECT n.cn,n.name,2 FROM official_generic_cn n WHERE EXISTS(SELECT 1 FROM mapped a WHERE a.confirmed_cn=n.cn)) c GROUP BY cn), "+
 "matched AS MATERIALIZED (SELECT a.code,a.article,r.cn,coalesce(nullif(r.name,''),a.name,a.article) AS name,n.dcpf,coalesce(n.generico,false) AS generic,"+official("n")+" AS manufacturer FROM mapped a JOIN commercial_cn r ON r.cn=a.lookup_cn LEFT JOIN farmetrica.nomenclator_presentaciones n ON n.cn=r.cn UNION ALL SELECT a.code,a.article,NULL::text,coalesce(nullif(r.name,''),a.name,a.article),NULL::text,false,NULL::text FROM mapped a JOIN refs r ON r.cn IS NULL AND r.reference='ERP:'||a.id::text||':'||a.article WHERE NOT EXISTS(SELECT 1 FROM commercial_cn known WHERE known.cn=a.lookup_cn) UNION ALL SELECT f.code,r.cn,r.cn,coalesce(r.name,n.nombre,r.cn),n.dcpf,true,"+official("n")+" FROM pharmacies f CROSS JOIN commercial_cn r JOIN farmetrica.nomenclator_presentaciones n ON n.cn=r.cn AND n.generico=true WHERE NOT EXISTS(SELECT 1 FROM local a WHERE a.code=f.code AND a.article=r.cn)) "+
 "SELECT * FROM matched UNION ALL SELECT d.code,d.article,NULL::text,coalesce(nullif(a.name,''),'Artículo ERP '||d.article),NULL::text,false,NULL::text FROM direct_articles d JOIN pharmacies f ON f.code=d.code LEFT JOIN mapped a ON a.code=d.code AND a.article=d.article WHERE NOT EXISTS(SELECT 1 FROM matched m WHERE m.code=d.code AND m.article=d.article)";
}
// Las dos categorías se solicitan en paralelo. Si una quedó parcial por
// saturación, reintentar solo esa categoría después de liberar las conexiones.
export async function completePlannerReferences(read){
 const types=["medicacion","parafarmacia"];
 const catalogues=await Promise.all(types.map(type=>read(type)));
 for(const [i,type] of types.entries()){
  if(catalogues[i].warning)catalogues[i]=await read(type);
 }
 return plannerReferences(catalogues);
}
export function plannerReferences(catalogues){
 const map=new Map();
 for(const catalog of catalogues){
  if(catalog.warning)throw Error("Catálogo del preparador incompleto: "+catalog.warning);
  for(const r of catalog.rows||[]){
   const reference=String(r.referencia||""),cn=/^[0-9]{6,7}$/.test(String(r.cn||""))?String(r.cn):null;
   if(!reference||(!cn&&!/^ERP:[0-9]+:.+/.test(reference)))continue;
   const key=cn||reference;
   if(!map.has(key))map.set(key,{reference:cn||reference,cn,name:r.nombre||reference});
  }
 }
 return [...map.values()];
}

// Consulta con valores concretos: PostgreSQL estima cardinalidades de
// farmacia, artículo y fechas directamente en vez de unir rangos dinámicos
// y jsonb_to_recordset con todas las líneas documentales.
// Solo para el informe de laboratorio: conservar todas las recepciones en ERP
// y excluir las internas del indicador de compras externas. La identidad es
// local al establecimiento receptor; ante alias normalizados contradictorios,
// conservar la recepción para revisión. No inferir por nombre o código global.
export function externalLaboratoryReceiptSQL(tenant,site,supplier){
 const aliasCode=supplierCodeSQL("ia.codigo_origen");
 return "NOT (("+supplierCodeSQL(supplier)+")=ANY(ARRAY(SELECT "+aliasCode+
  " FROM farmetrica.proveedores_unificados_alias ia JOIN farmetrica.proveedores_unificados ip ON ip.cliente_slug=ia.cliente_slug AND ip.id=ia.proveedor_id"+
  " WHERE ia.cliente_slug="+tenant+" AND upper(btrim(ia.farmacia_codigo))="+site+
  " AND "+aliasCode+"<>'' GROUP BY 1 HAVING bool_and(ip.clase='INTERNO'))))";
}
export function laboratoryMovementSQL(s,buy){
 const source=s.schema+"."+(buy?"fm_recepciones_analitica":"fm_ventas_analitica");
 return "SELECT v.farmacia_codigo AS code,v.articulo_id::text AS article,sum(v.unidades)::float8 AS units,sum(v.importe)::float8 AS amount FROM "+source+" v WHERE v.farmacia_codigo=$1 AND v.articulo_id=ANY($2::text[]) AND v.fecha>=$3::date AND v.fecha<$4::date+interval '1 day'"+(buy?" AND "+externalLaboratoryReceiptSQL("$5","$1","v.proveedor_id"):"")+" GROUP BY 1,2";
}
export function mergeLaboratoryMovements(keys,rows,buy,codeById=null){
 const index=new Map(keys.map(k=>[JSON.stringify([k.code,k.article]),k])),out=new Map();
 for(const row of rows){
  const k=index.get(JSON.stringify([row.code,row.article]));if(!k)continue;
  const reference=k.cn||"ERP:"+k.code+":"+k.article;
  const existing=out.get(reference)||{reference,cn:k.cn,name:k.name,dcpf:k.dcpf,generic:k.generic,units:0,amount:0};
  if(k.generic===true){existing.generic=true;existing.dcpf=k.dcpf;if(k.manufacturer!=null)existing.manufacturer=k.manufacturer;}
  if(!buy&&k.cn){existing.verifiedGenericUnits=(existing.verifiedGenericUnits||0)+(k.generic===true?Number(row.units||0):0);
   if(codeById&&k.generic===true&&row.pharmacyId!=null){const by=existing.genericSalesByPharmacy||(existing.genericSalesByPharmacy={});const id=String(row.pharmacyId);by[id]=(by[id]||0)+Number(row.units||0);}
  }
  existing.units+=Number(row.units||0);existing.amount+=Number(row.amount||0);out.set(reference,existing);
 }
 return [...out.values()].map(({units,amount,...r})=>buy?{...r,purchaseUnits:units,purchaseAmount:amount}:{...r,units,revenue:amount});
}
const monthSlices=(from,to)=>{
 const result=[];
 let start=from;
 while(start<=to){
  const next=new Date(start.slice(0,7)+"-01T00:00:00Z");next.setUTCMonth(next.getUTCMonth()+1);
  const end=new Date(next.getTime()-86400000).toISOString().slice(0,10);
  result.push({from:start,to:end<to?end:to});start=next.toISOString().slice(0,10);
 }
 return result;
};
async function readLaboratoryMovements(pool,s,keys,buy,familySales,siteTotals){
 const byCode=new Map();
 for(const k of keys){const list=byCode.get(k.code)||new Set();list.add(k.article);byCode.set(k.code,list);}
 if(!byCode.size)return [];
 // El estado de cierres se lee aparte. En instalaciones anteriores sin las
 // dos tablas, la lectura documental sigue funcionando, sin falsos ceros.
 const {rows:sites}=await pool.query({text:pharmacies+" SELECT id,code,is_warehouse,to_char(clock_timestamp() AT TIME ZONE 'Europe/Madrid','YYYY-MM-DD') AS today,to_regclass('farmetrica.ventas_panorama_meses_cerrados') IS NOT NULL AND to_regclass('farmetrica.ventas_panorama_mensual') IS NOT NULL AS cache_available FROM pharmacies",values:[s.tenant,s.ids],query_timeout:5000});
 const farms=sites.filter(x=>byCode.has(x.code)),today=sites[0]?.today;
 if(!farms.length)return [];
 const cache= !buy&&sites[0].cache_available===true;
 const closures=cache?(await pool.query({text:"SELECT farmacia_id,mes::text AS mes FROM farmetrica.ventas_panorama_meses_cerrados WHERE cliente_slug=$1 AND farmacia_id=ANY($2::int[]) AND mes>=date_trunc('month',$3::date) AND mes<=$4::date",values:[s.tenant,s.ids,s.from,s.to],query_timeout:5000})).rows:[];
 // Los cierres de Ventas tienen una clave por establecimiento, no por
 // origen ERP. Los almacenes se leen desde documentos de ALMACEN para
 // mantener coherencia con el alcance actual. Las farmacias conservan el camino rápido.
 const warehouseIds=new Set(farms.filter(p=>p.is_warehouse).map(p=>Number(p.id)));
 const plan=planGenericSalesSources(s.from,s.to,today,farms,closures.filter(c=>!warehouseIds.has(Number(c.farmacia_id))));
 const rows=[],codeById=new Map(farms.filter(p=>!p.is_warehouse).map(p=>[Number(p.id),p.code]));
 if(plan.cached.length){
  const valid=new Set(plan.cached.map(p=>p.id+"|"+p.month));
  const months=[...new Set(plan.cached.map(p=>p.month))],articles=[...new Set(keys.map(k=>k.article))];
  const result=await pool.query({text:"SELECT farmacia_id,mes::text AS mes,clave AS article,unidades::float8 AS units,importe::float8 AS amount FROM farmetrica.ventas_panorama_mensual WHERE cliente_slug=$1 AND farmacia_id=ANY($2::int[]) AND mes=ANY($3::date[]) AND dimension='articulo' AND clave=ANY($4::text[])",values:[s.tenant,s.ids,months,articles],query_timeout:12000});
  for(const r of result.rows){const code=codeById.get(Number(r.farmacia_id));if(code&&valid.has(r.farmacia_id+"|"+r.mes)&&byCode.get(code)?.has(r.article))rows.push({...r,code});}
 }
 const jobs=plan.raw.flatMap(r=>r.codes.map(code=>({code,from:r.from,to:r.to})));
 const read=async(job)=>{
  const sql=laboratoryMovementSQL(s,buy),articles=[...byCode.get(job.code)];
  const run=async(from,to)=>{const result=await pool.query({text:sql,values:buy?[job.code,articles,from,to,s.tenant]:[job.code,articles,from,to],query_timeout:35000});rows.push(...result.rows);};
  try{await run(job.from,job.to)}
  catch(e){
   const chunks=monthSlices(job.from,job.to);
   if(chunks.length<=1||!(e.code==="57014"||/timeout|query read timeout/i.test(e.message||"")))throw e;
   // El timeout de la API es 30s por sentencia. Si un tramo amplio no
   // termina, volver a intentar únicamente ese tramo, por mes natural.
   for(const chunk of chunks)await run(chunk.from,chunk.to);
  }
 };
 // Máximo dos lectores por petición. Nunca lanzar una consulta por CN.
 // Esperar ambos lectores aunque uno falle para evitar trabajo huérfano.
 let next=0;
 const workers=await Promise.allSettled(Array.from({length:Math.min(2,jobs.length)},async()=>{while(next<jobs.length){const job=jobs[next++];await read(job);}}));
 const failed=workers.find(r=>r.status==="rejected");if(failed)throw failed.reason;
 if(familySales)familySales.push(...aggregateLaboratoryFamilies(keys,rows));
 if(siteTotals)siteTotals.push(...aggregateLaboratorySites(rows,sites));
 const idByCode=new Map(farms.map(f=>[f.code,f.id]));
 return mergeLaboratoryMovements(keys,rows.map(row=>({...row,pharmacyId:idByCode.get(row.code)})),buy,idByCode);
}
function directQuery(s,byId=false){
 // Resolver proveedores antes de entrar a las recepciones, no recorrer todo
 // el histórico aplicando regex al nombre de cada línea. Los alias explícitos
 // prevalecen sobre el nombre ERP, incluyendo los de los almacenes autorizados.
 // Excluir proveedores internos al construir el pequeño conjunto de códigos,
 // antes de consultar los documentos; no recalcularlo por cada recepción.
 if(byId)return pharmacies+", suppliers AS MATERIALIZED (SELECT p.id FROM farmetrica.proveedores_unificados p WHERE p.cliente_slug=$1 AND p.activo AND p.clase IN ('DIRECTO','VACUNAS','FÓRMULAS') AND p.id=$3::bigint), links AS MATERIALIZED (SELECT DISTINCT f.code,"+supplierCodeSQL("a.codigo_origen")+" AS supplier FROM suppliers p JOIN farmetrica.proveedores_unificados_alias a ON a.cliente_slug=$1 AND a.proveedor_id=p.id JOIN pharmacies f ON f.code=upper(btrim(a.farmacia_codigo))) SELECT k.code,m.article,sum(m.units)::float8 AS units,sum(m.amount)::float8 AS amount FROM (SELECT l.code,array_agg(l.supplier) AS suppliers FROM links l WHERE l.supplier<>'' AND "+externalLaboratoryReceiptSQL("$1","l.code","l.supplier")+" GROUP BY l.code) k JOIN LATERAL (SELECT v.articulo_id::text AS article,sum(v.unidades) AS units,sum(v.importe) AS amount FROM "+s.schema+".fm_recepciones_analitica v WHERE v.farmacia_codigo=k.code AND ("+supplierCodeSQL("v.proveedor_id")+")=ANY(k.suppliers) AND v.fecha>=$4::date AND v.fecha<$5::date+interval '1 day' GROUP BY 1) m ON true GROUP BY 1,2 UNION ALL SELECT NULL::text,NULL::text,0::float8,0::float8 WHERE EXISTS(SELECT 1 FROM links)";
 return pharmacies+", suppliers AS MATERIALIZED (SELECT p.id FROM farmetrica.proveedores_unificados p WHERE p.cliente_slug=$1 AND p.clase IN ('DIRECTO','VACUNAS','FÓRMULAS','SIN_CLASIFICAR') AND ("+norm("p.nombre")+"=$3"+(s.canTariff?" OR EXISTS(SELECT 1 FROM farmetrica.genericos_destinos_laboratorios d WHERE d.cliente_slug=$1 AND d.proveedor_id=p.id AND "+norm("d.laboratorio_fuente")+"=$3)":"")+")), "+
 "links AS MATERIALIZED (SELECT DISTINCT f.code,"+supplierCodeSQL("a.codigo_origen")+" AS supplier FROM suppliers p JOIN farmetrica.proveedores_unificados_alias a ON a.cliente_slug=$1 AND a.proveedor_id=p.id JOIN pharmacies f ON f.code=upper(btrim(a.farmacia_codigo)) UNION SELECT f.code,"+supplierCodeSQL("p.origen_id")+" FROM pharmacies f JOIN "+s.schema+".proveedores p ON upper(btrim(p.farmacia_codigo))=f.code WHERE "+norm("p.nombre")+"=$3 AND NOT EXISTS(SELECT 1 FROM farmetrica.proveedores_unificados_alias a WHERE a.cliente_slug=$1 AND upper(btrim(a.farmacia_codigo))=f.code AND ("+supplierCodeSQL("a.codigo_origen")+")=("+supplierCodeSQL("p.origen_id")+"))) "+
 "SELECT k.code,m.article,sum(m.units)::float8 AS units,sum(m.amount)::float8 AS amount FROM (SELECT l.code,array_agg(l.supplier) AS suppliers FROM links l WHERE l.supplier<>'' AND "+externalLaboratoryReceiptSQL("$1","l.code","l.supplier")+" GROUP BY l.code) k JOIN LATERAL (SELECT v.articulo_id::text AS article,sum(v.unidades) AS units,sum(v.importe) AS amount FROM "+s.schema+".fm_recepciones_analitica v WHERE v.farmacia_codigo=k.code AND ("+supplierCodeSQL("v.proveedor_id")+")=ANY(k.suppliers) AND v.fecha>=$4::date AND v.fecha<$5::date+interval '1 day' GROUP BY 1) m ON true GROUP BY 1,2 UNION ALL SELECT NULL::text,NULL::text,0::float8,0::float8 WHERE EXISTS(SELECT 1 FROM links)";
}
export function summarizeDirectLaboratory(rows,keys=null){
 if(!rows.length)return null;
 const valid=keys===null?null:new Set(keys.map(k=>JSON.stringify([k.code,k.article])));
 return rows.reduce((out,r)=>{
  const units=Number(r.units||0),amount=Number(r.amount||0),unmatched=r.code&&(!String(r.article??"").trim()||valid&&!valid.has(JSON.stringify([r.code,r.article])));
  out.units+=units;out.amount+=amount;
  if(unmatched){out.unidentified+=Math.abs(amount);if(valid){out.unattributedUnits+=units;out.unattributedAmount+=amount;out.unattributedReferences++;}}
  return out;
 },{units:0,amount:0,unidentified:0,unattributedUnits:valid?0:null,unattributedAmount:valid?0:null,unattributedReferences:valid?0:null});
}
export function setupSalesLaboratories(app,pool,{requireTenantModule,plannerList=listUnifiedSuppliers,plannerCatalogue=readUnifiedSupplierCN,nativeCN=hasNativeNormalizedCN}){
 const guard=requireTenantModule("ventas");
 const keysCache=shortCache(180000),catalogueCache=shortCache(180000,48),namesCache=shortCache(120000),salesCache=shortCache(120000,48),purchaseCache=shortCache(120000,48),directCache=shortCache(120000,48),sitesCache=shortCache(120000,48);
 const plannerOptions=s=>readUnifiedLaboratoryOptions(pool,s.context,s.ids,plannerList);
 const periodKey=(s,lab)=>JSON.stringify([scopeKey(s),lab,s.from,s.to]);
 const directFor=(s,lab)=>directCache(periodKey(s,lab),()=>timed("direct",()=>pool.query({text:directQuery(s,plannerKey(lab)),values:[s.tenant,s.ids,plannerKey(lab)?lab.slice(2):lab,s.from,s.to],query_timeout:35000})));
 const verifiedKeys=(s,lab)=>keysCache(scopeKey(s)+"|"+lab,async()=>{
  // La identidad ya incluye el último artículo por farmacia. Reutilizarlo para la familia.
  const keys=laboratoryKeysSQL(s,await articleEAN(pool,s));
  const text=`WITH lab_keys AS MATERIALIZED (${keys})
    SELECT k.*,g.id::text AS "familyId",g.nombre AS "familyName"
    FROM lab_keys k LEFT JOIN farmetrica.familias_globales_articulos l
      ON l.cliente_slug=$1 AND l.farmacia_codigo=k.code AND l.articulo_origen_id=k.article
    LEFT JOIN farmetrica.familias_globales g ON g.cliente_slug=$1 AND g.id=l.familia_id AND g.activo`;
  return (await pool.query({text,values:[s.tenant,s.ids,lab],query_timeout:18000})).rows;
 });
 const sharedKeys=(s,lab,pairsOnly=false)=>keysCache(periodKey(s,lab)+(pairsOnly?"|pairs":"|catalogue"),async()=>{
  // El catálogo del preparador no depende del período. Reutilizar las dos categorías y no esperar a terminar el catálogo para iniciar las recepciones.
  const [refs,receipts,options,native]=await Promise.all([
   catalogueCache(scopeKey(s)+"|"+lab,()=>completePlannerReferences(type=>plannerCatalogue(pool,s.context,{key:lab,pharmacies:s.ids,type,search:""}))),
   s.canBuy?directFor(s,lab):Promise.resolve({rows:[]}),plannerOptions(s),nativeCN(pool,s.context.client.schema).catch(()=>false)
  ]);
  const directRefs=receipts.rows.filter(r=>r.code&&String(r.article??"").trim()).map(({code,article})=>({code,article}));
  const selected=options.find(p=>p.key===lab);
  // Sell Out solo necesita la identidad. Evita recorrer otra vez los artículos
  // y unir familias y EAN para cada periodo comparado.
  const keys=plannerLaboratoryKeysSQL(s,native);
  const text=pairsOnly?"SELECT DISTINCT code,article FROM ("+keys+") AS pairs":laboratoryMetadataSQL(s,keys);
  return (await pool.query({text,values:[s.tenant,s.ids,JSON.stringify(refs),JSON.stringify(directRefs),normalizeLabName(selected?.name)],query_timeout:18000})).rows;
 });
 setupSellOut(app,pool,guard,plannerOptions,sharedKeys);
 const readKeys=(s,lab)=>plannerKey(lab)?sharedKeys(s,lab):s.commercial?keysCache(periodKey(s,lab)+"|proveedor",async()=>{
  const direct=await directFor(s,lab),refs=direct.rows.filter(r=>r.code&&String(r.article??"").trim()).map(({code,article})=>({code,article}));
  if(!refs.length)return [];
  return (await pool.query({text:laboratoryMetadataSQL(s,commercialKeysSQL(s)),values:[s.tenant,s.ids,JSON.stringify(refs)],query_timeout:15000})).rows;
 }):verifiedKeys(s,lab);
 const timed=async(label,work)=>{
  const start=Date.now();
  try{const result=await work();console.info("FM_LAB_METRIC",label,"ms",Date.now()-start);return result}
  catch(e){console.warn("FM_LAB_METRIC_ERROR",label,e.code||e.name,/timeout|canceling statement/i.test(e.message||"")?"timeout":"query-error","ms",Date.now()-start);throw e}
 };
 const siteCodes=s=>sitesCache(scopeKey(s),async()=>(await pool.query({text:pharmacies+" SELECT id,code FROM pharmacies",values:[s.tenant,s.ids],query_timeout:5000})).rows);
 const movements=async(s,lab,buy)=>{
  const allKeys=await timed("keys",()=>readKeys(s,lab)),keys=filterLaboratoryKeys(allKeys,s.filters),familySales=[],siteTotals=[];
  const rows=keys.length?await timed(buy?"purchases":"sales",()=>readLaboratoryMovements(pool,s,keys,buy,buy?null:familySales,siteTotals)):[];
  if(buy&&plannerKey(lab)&&!hasFilters(s.filters)){
   const direct=await directFor(s,lab);
   const adjustments=direct.rows.filter(r=>r.code&&!String(r.article??"").trim());
   for(const r of adjustments)rows.push({reference:"AJUSTE:"+r.code,cn:null,name:"Compra sin código de artículo ("+r.code+")",generic:false,purchaseUnits:Number(r.units||0),purchaseAmount:Number(r.amount||0)});
   if(adjustments.length){
    const sites=await siteCodes(s);
    for(const a of aggregateLaboratorySites(adjustments,sites)){
     const existing=siteTotals.find(t=>t.id===a.id);
     if(existing){existing.units+=a.units;existing.amount+=a.amount}else siteTotals.push(a);
    }
   }
  }
  return {rows,familySales,siteTotals,families:!buy?laboratoryFamilyOptions(allKeys):null,catalogueMatches:!buy&&hasFilters(s.filters)?laboratoryCatalogueMatches(keys):null,catalogReferences:new Set(keys.map(k=>k.cn||JSON.stringify([k.code,k.article]))).size};
 };
 const movementKey=(s,lab)=>JSON.stringify([scopeKey(s),lab,s.from,s.to,s.commercial,s.filters]);
 const salesFor=(s,lab)=>salesCache(movementKey(s,lab),()=>movements(s,lab,false));
 const purchasesFor=(s,lab)=>purchaseCache(movementKey(s,lab),()=>movements(s,lab,true));
 app.get("/api/analytics/ventas/laboratorios",...guard,async(req,res,next)=>{
  const s=scope(req,res,false);if(!s)return;
  try{
   if(req.query.modo!=="identidad"){const items=await plannerOptions(s);return res.json({items:items.map(({key,name})=>({key,name})),partial:false});}
   const result=await namesCache(scopeKey(s),async()=>{
   // El selector usa la misma identidad verificable que el informe.
   const q=[pool.query({text:productIdentitySQL(s,await articleEAN(pool,s))+" SELECT DISTINCT "+resolvedLab+" AS name FROM resolved a LEFT JOIN selected_cn sc ON sc.cn=a.cn LEFT JOIN selected_ean se ON se.ean=a.ean WHERE "+resolvedLab+" IS NOT NULL",values:[s.tenant,s.ids],query_timeout:18000})];
   if(s.canBuy)q.push(pool.query({text:pharmacies+" SELECT DISTINCT p.nombre AS name FROM farmetrica.proveedores_unificados p JOIN farmetrica.proveedores_unificados_alias a ON a.cliente_slug=p.cliente_slug AND a.proveedor_id=p.id JOIN pharmacies f ON upper(btrim(a.farmacia_codigo))=f.code WHERE p.cliente_slug=$1 AND p.clase IN ('DIRECTO','VACUNAS','FÓRMULAS','SIN_CLASIFICAR')",values:[s.tenant,s.ids],query_timeout:8000}));
   if(s.canTariff)q.push(pool.query({text:"SELECT DISTINCT laboratorio_fuente AS name FROM farmetrica.genericos_ofertas_laboratorios WHERE cliente_slug=$1",values:[s.tenant],query_timeout:8000}));
   const results=await Promise.allSettled(q),names=new Map();
   for(const r of results)if(r.status==="fulfilled")for(const row of r.value.rows){const key=normalizeLabName(row.name);if(key&&!/\b(COOPERATIVA|MAYORISTA|DISTRIBUIDORA?)\b/.test(key))names.set(key,{key,name:row.name});}
   if(results.every(r=>r.status==="rejected"))throw Error("No se pudo consultar el catálogo de laboratorios");
   return {items:[...names.values()].sort((a,b)=>a.name.localeCompare(b.name,"es")),partial:results.some(r=>r.status==="rejected")};
   });
   res.json(result);
  }catch(e){next(e)}
 });
 app.get("/api/analytics/ventas/laboratorios/analisis",...guard,async(req,res,next)=>{
  const s=scope(req,res,true);if(!s)return;
  const rawLab=String(req.query.laboratorio||""),lab=plannerKey(rawLab)?rawLab:normalizeLabName(rawLab);
  if(!lab||lab.length>160)return res.status(400).json({error:"Selecciona un laboratorio válido"});
  s.filters=parseLaboratoryFilters(req.query);
  if(!s.filters)return res.status(400).json({error:"Filtros de familias o artículos no válidos (máximo 250 búsquedas y 4.000 caracteres)"});
  try{
   const selected=plannerKey(lab)?(await plannerOptions(s)).find(p=>p.key===lab):null;
   if(plannerKey(lab)&&!selected)return res.status(400).json({error:"Laboratorio no disponible en el preparador"});
   if(s.commercial&&!s.canBuy)return res.status(403).json({error:"La cartera del laboratorio requiere permiso de Compras"});
   const part=String(req.query.parte||"todo");
   if(part==="familias")return res.json({families:laboratoryFamilyOptions(await readKeys(s,lab))});
   if(!["todo","ventas","ahorro","compras","directas","compras-completas"].includes(part))return res.status(400).json({error:"Sección inválida"});
   const sale=part==="todo"||part==="ventas"||part==="ahorro",savingPart=part==="todo"||part==="ahorro",buyPart=part==="todo"||part==="compras"||part==="compras-completas",directPart=part==="todo"||part==="directas"||part==="compras-completas";
   const salesPromise=sale?salesFor(s,lab):Promise.resolve(null);
   const jobs=[
    salesPromise,
    s.canBuy&&buyPart?purchasesFor(s,lab):Promise.resolve(null),
    s.canBuy&&directPart?(hasFilters(s.filters)?Promise.all([directFor(s,lab),readKeys(s,lab)]).then(([d,k])=>({rows:filteredDirectRows(d.rows,filterLaboratoryKeys(k,s.filters))})):directFor(s,lab)):Promise.resolve(null),
    savingPart&&s.canTariff&&!s.commercial?salesPromise.then(data=>{const groups=[...new Set((data?.rows||[]).filter(p=>p.generic===true&&p.dcpf&&p.verifiedGenericUnits>0).map(p=>String(p.dcpf)))];if(!groups.length)return {rows:[]};return timed("tariffs",()=>pool.query({text:"SELECT t.laboratorio_fuente AS laboratory,t.cn,coalesce(n.nombre,t.descripcion_excel) AS name,n.dcpf::text AS dcpf,n.generico AS generic,"+official("n")+" AS manufacturer,t.neto::float8 AS net,t.descuento::float8 AS discount,d.proveedor_id::text AS \"supplierId\" FROM farmetrica.genericos_ofertas_laboratorios t LEFT JOIN farmetrica.nomenclator_presentaciones n ON n.cn=t.cn LEFT JOIN farmetrica.genericos_destinos_laboratorios d ON d.cliente_slug=t.cliente_slug AND d.laboratorio_fuente=t.laboratorio_fuente WHERE t.cliente_slug=$1 AND n.dcpf::text=ANY($2::text[])",values:[s.tenant,groups],query_timeout:12000}))}):Promise.resolve(null)];
   const [sales,buy,direct,tariff]=await Promise.allSettled(jobs),available=x=>x.status==="fulfilled"&&x.value!==null,rows=x=>available(x)?x.value.rows:[];
   const directKeys=available(direct)&&rows(direct).length?await (plannerKey(lab)?sharedKeys(s,lab):verifiedKeys(s,lab)).catch(()=>null):null;
   const directSummary=summarizeDirectLaboratory(rows(direct),directKeys);
   const directSites=available(direct)&&directSummary!==null?aggregateLaboratorySites(rows(direct),await siteCodes(s)):null;
   const tariffs=rows(tariff);
   let references=new Map(),historyWarning=null;
    if(savingPart&&available(sales)&&available(tariff)&&s.canTariff){
     const priced=new Set(tariffs.filter(t=>t.generic===true&&t.net!=null&&Number.isFinite(Number(t.net))&&Number(t.net)>=0).map(t=>String(t.cn)));
     const missing=rows(sales).filter(p=>p.generic===true&&p.cn&&Object.values(p.genericSalesByPharmacy||{}).some(u=>u>0)&&!priced.has(String(p.cn))).map(p=>String(p.cn));
     try{references=await readGenericHistoricalReferences(pool,{schema:s.schema,tenant:s.tenant,ids:s.ids,to:s.to,cns:missing});}
     catch(e){console.warn("FM_LAB_PRICE_HISTORY_ERROR",e.code||e.name);historyWarning="No se pudieron consultar los PUC históricos de los genéricos sin tarifa."}
    }
    const result=laboratorySavings({products:[...rows(sales),...rows(buy)],tariffs,references,laboratory:selected?.name||lab,supplierId:selected?lab.slice(2):null,salesAvailable:available(sales),purchasesAvailable:available(buy),tariffsAvailable:available(tariff),direct:directSummary});
   res.json({...result,families:sales.value?.families??null,siteSales:available(sales)?sales.value.siteTotals:null,sitePurchases:available(buy)?buy.value.siteTotals:null,siteDirect:directSites,familySales:sales.value?.familySales??null,catalogueMatches:sales.value?.catalogueMatches??null,plannerCatalogue:Boolean(selected),catalogReferences:sales.value?.catalogReferences??buy.value?.catalogReferences??null,from:s.from,to:s.to,laboratory:lab,purchaseAccess:s.canBuy,directAvailable:available(direct)&&directSummary!==null,directStatus:!s.canBuy?"forbidden":!directPart?"not_requested":!available(direct)?"error":directSummary===null?"unmapped":"available",tariffAccess:s.canTariff&&!s.commercial,commercial:s.commercial,warnings:[historyWarning,!selected&&!s.commercial&&directSummary?.unattributedReferences>0?(selected?"Hay referencias de compras directas fuera del catálogo del preparador. Se mantienen solo en compras directas al laboratorio.":"Hay referencias de compras directas sin pertenencia verificada al laboratorio. Se mantienen solo en compras directas al laboratorio."):null,available(direct)&&rows(direct).length&&directKeys===null?"No se pudo contrastar la identidad de los artículos comprados directamente.":null,sale&&!available(sales)?"No se pudieron consultar las ventas.":null,buyPart&&s.canBuy&&!available(buy)?"No se pudieron consultar las compras de productos.":null,directPart&&s.canBuy&&!available(direct)?"No se pudieron consultar las compras directas.":null,savingPart&&s.canTariff&&!s.commercial&&!available(tariff)?"No se pudieron consultar las tarifas vigentes.":null].filter(Boolean)});
  }catch(e){next(e)}
 });
}

async function sellOutBrand(pool,schema){
 const {rows}=await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name='articulos' AND column_name IN ('marca','marca_comercial')",[schema]);
 return ["marca","marca_comercial"].filter(k=>rows.some(c=>c.column_name===k))
  .map(k=>"nullif(btrim(a."+k+"::text),'')");
}

// El índice de catálogo sólo guarda identidades. Las cantidades y los importes
// siguen saliendo de los mismos movimientos y cierres que el resumen mensual.
async function refreshSellOutCatalog(db,schema,tenant,codes){
 const table=schema+".fm_sellout_catalog_v1",meta=schema+".fm_sellout_catalog_status_v1";
 await db.query(`CREATE UNLOGGED TABLE IF NOT EXISTS ${table}(
  tenant text,site text,sku text,cn text,name text,brand text,lab text,PRIMARY KEY(tenant,site,sku));
  CREATE UNLOGGED TABLE IF NOT EXISTS ${meta}(tenant text PRIMARY KEY,codes text[],built timestamptz)`);
 const fresh=await db.query(`SELECT 1 FROM ${meta} WHERE tenant=$1 AND codes=$2 AND built>now()-interval '50 minutes'`,[tenant,codes]);
 if(fresh.rowCount)return;
 const brand=await sellOutBrand(db,schema.slice(1,-1));
 await db.query("DELETE FROM "+table+" WHERE tenant=$1",[tenant]);
 await db.query({text:`WITH articles AS MATERIALIZED (
  SELECT DISTINCT ON (upper(btrim(a.farmacia_codigo)),a.origen_id::text)
   upper(btrim(a.farmacia_codigo)) site,a.origen_id::text sku,${cnExpression()} cn,
   a.nombre name,coalesce(${[...brand,"NULL::text"].join(",")}) brand,nullif(btrim(a.laboratorio),'') erp_lab
  FROM ${schema}.articulos a WHERE upper(btrim(a.farmacia_codigo))=ANY($2) AND a.origen_id IS NOT NULL
  ORDER BY 1,2,a.sincronizado_en DESC NULLS LAST
 ) INSERT INTO ${table}
 SELECT $1,a.site,a.sku,a.cn,a.name,a.brand,coalesce(${official("n")},a.erp_lab)
 FROM articles a LEFT JOIN farmetrica.nomenclator_presentaciones n ON n.cn=a.cn`,
 values:[tenant,codes],query_timeout:120000});
 await db.query("ANALYZE "+table);
 await db.query(`INSERT INTO ${meta} VALUES ($1,$2,clock_timestamp()) ON CONFLICT(tenant)
  DO UPDATE SET codes=excluded.codes,built=excluded.built`,[tenant,codes]);
}

// Aggregate before joining the article master. Preserve unmatched ticket lines.
function setupSellOut(app,pool,guard,plannerOptions,sharedKeys){
 const summaries=shortCache(180000,60),details=shortCache(120000,6),catalogues=shortCache(300000,12);
 app.get("/api/analytics/ventas/sell-out",...guard,async(req,res,next)=>{
  const s=scope(req,res,true);
  if(!s)return;
  if(!s.canBuy||s.commercial||s.context.client.demo)return res.sendStatus(403);
  const {base,end}=req.query;
  if(!validSalesDateRange(base,end)||[ [s.from,s.to],[base,end] ].some(([a,b])=>Date.parse(b)-Date.parse(a)>1096*86400000))
   return res.status(400).json({error:"Selecciona hasta tres años por período."});
  const filters=["lab","brand"].map(k=>[req.query[k]??[]].flat().map(String));
  try{
   const {rows:locations}=await pool.query(pharmacies+" SELECT DISTINCT code FROM pharmacies WHERE NOT is_warehouse OR code='ALMACEN'",[s.tenant,s.ids]);
   const codes=locations.map(x=>x.code).filter(Boolean);
   if(!codes.length)return res.set("Cache-Control","no-store").json([]);
   if(req.query.parte==="cierres"&&app.locals?.salesPvp!==true)return res.json([]);
   if(req.query.parte==="cierres"&&filters.every(f=>!f.length)){
    const {rows}=await pool.query(pharmacies+`, allowed AS (
     SELECT id,code FROM pharmacies WHERE NOT is_warehouse OR code='ALMACEN'
    )
    SELECT 0::int p,to_char(c.mes,'YYYY-MM') mon,sum(c.importe)::float8 net,sum(c.unidades)::float8 units
    FROM farmetrica.dashboard_consolidados_mensuales c JOIN allowed a ON a.id=c.farmacia_id
    WHERE c.cliente_slug=$1 AND c.fuente='ventas' AND c.mes >= $3::date
     AND c.mes+interval '1 month' <= $4::date+1
    GROUP BY c.mes HAVING count(DISTINCT a.id)=(SELECT count(*) FROM allowed)
    ORDER BY c.mes`,[s.tenant,s.ids,s.from,s.to]);
    return res.set("Cache-Control","no-store").json(rows);
   }
   const panel=req.query.parte==="productos"&&filters.every(f=>!f.length);
   const summary=req.query.parte==="resumen"&&filters.every(f=>!f.length);
   let catalog=null;
   if(panel&&!s.refresh){
    const meta=s.schema+".fm_sellout_catalog_status_v1";
    if((await pool.query("SELECT to_regclass($1) IS NOT NULL ok",[meta])).rows[0].ok){
     catalog=(await pool.query("SELECT built::text FROM "+meta+" WHERE tenant=$1 AND codes @> $2::text[] AND built>now()-interval '75 minutes'",[s.tenant,codes])).rows[0]?.built;
    }
   }
   const brand=summary||catalog?[]:await sellOutBrand(pool,s.context.client.schema);
   if(req.query.parte==="catalogo"){
    if(!brand.length)return res.set("Cache-Control","no-store").json([]);
    const rows=await catalogues(JSON.stringify([scopeKey(s),codes]),async()=>{
     const result=await pool.query({text:`
      SELECT DISTINCT coalesce(${official("n")},nullif(btrim(a.laboratorio),''),'Sin laboratorio') lab,
       coalesce(${[...brand,"'Sin marca'"].join(",")}) brand
      FROM ${s.schema}.articulos a
      LEFT JOIN farmetrica.nomenclator_presentaciones n ON n.cn=${cnExpression()}
      WHERE upper(btrim(a.farmacia_codigo))=ANY($1::text[])`,values:[codes],query_timeout:30000});
     return result.rows;
    });
    return res.set("Cache-Control","no-store").json(rows);
   }
   // Bound each scan with its own constants. A join to a two-row calendar
   // can otherwise force a scan of all years before filtering the dates.
   const {movement,exclusions}=sellOutSource(s,summary);
   const meta=s.schema+".fm_sellout_coverage_v3";
   const monthlyMeta=s.schema+".fm_sellout_months_v4";
   const {rows:[tables]}=await pool.query(
    "SELECT to_regclass($1) IS NOT NULL AND to_regclass($2) IS NOT NULL legacy,"+
    " to_regclass($3) IS NOT NULL AND to_regclass($4) IS NOT NULL monthly",
    [meta,s.schema+".fm_sellout_history_v3",monthlyMeta,s.schema+".fm_sellout_history_v4"]);
   let coverage=null,closedMonths=[];
   if(tables.legacy){
    coverage=(await pool.query("SELECT lo::text,hi::text,built::text FROM "+meta+" WHERE tenant=$1 AND codes @> $2::text[] AND built>now()-interval '36 hours'",[s.tenant,codes])).rows[0];
   }
   if(tables.monthly){
    closedMonths=(await pool.query(`SELECT mon,built::text FROM ${monthlyMeta}
     WHERE tenant=$1 AND codes @> $2::text[]
      AND mon BETWEEN left(least($3::text,$4::text),7) AND left(greatest($5::text,$6::text),7)
      AND built>now()-interval '72 hours' ORDER BY mon`,
      [s.tenant,codes,s.from,base,s.to,end])).rows;
   }
   // Match the same pharmacy/article pairs as Análisis por laboratorio, including
   // direct receipts from either interval. Deduplicate before joining to sales.
   const selectedLabs=[...new Set(filters[0].filter(plannerKey))];
   const values=[s.tenant,s.ids,s.from,s.to,base,end,...filters,codes];
   let scopedSales="sales";
   if(selectedLabs.length){
    const allowed=new Set((await plannerOptions(s)).map(x=>x.key));
    if(selectedLabs.some(key=>!allowed.has(key))||selectedLabs.length!==new Set(filters[0]).size)
     return res.status(400).json({error:"El laboratorio no está disponible para las farmacias seleccionadas."});
    const pairs=new Map();
    for(const key of selectedLabs){
     for(const interval of [s,{...s,from:base,to:end}]){
      const refs=await sharedKeys(interval,key,true);
      for(const {code,article} of refs)if(code&&article!=null)
       pairs.set(JSON.stringify([code,String(article)]),{site:code,sku:String(article)});
     }
    }
    const param="$"+values.push(JSON.stringify([...pairs.values()]));
    scopedSales="(SELECT m.* FROM sales m JOIN jsonb_to_recordset("+param+"::jsonb) AS x(site text,sku text) USING(site,sku))";
   }
   const recentTable=s.schema+".fm_sellout_recent_v1";
   let recent;
   if(!s.refresh&&(await pool.query("SELECT to_regclass($1) IS NOT NULL ok",[recentTable])).rows[0].ok){
    recent=(await pool.query(`SELECT lo::text,hi::text,built::text FROM ${recentTable}
     WHERE tenant=$1 AND codes @> $2::text[] AND built>now()-interval '90 minutes'
     ORDER BY hi DESC LIMIT 1`,[s.tenant,codes])).rows[0];
   }
   const scans=(p,from,to)=>sellOutSegments(from,to,coverage,recent,closedMonths).map(part=>{

    const lo="$"+values.push(part.from),hi="$"+values.push(part.to);
    if(part.recent)return `SELECT ${p} AS p,site,mon,sku,units,net,gross,farmatic,missing,missing_net,cost
     FROM ${s.schema}.fm_sellout_recent_rows_v1 WHERE tenant=$1 AND site=ANY($9::text[])
      AND is_total=${summary?"true":"false"} AND lo=${lo}::date AND hi=${hi}::date`;
    if(!part.cached)return movement(p,lo,hi);
    return `SELECT ${p} AS p,site,mon,sku,units,net,gross,farmatic,missing,missing_net,cost FROM ${s.schema}.fm_sellout_history_v${part.version||3}
     WHERE tenant=$1 AND site=ANY($9::text[]) AND is_total=${summary?"true":"false"}
      AND mon BETWEEN left(${lo}::text,7) AND left(${hi}::text,7)`;
   }).join(" UNION ALL ");
   // La referencia mensual se entrega en resumen. Reducir a una fila por artículo
   // y farmacia antes de resolver CN, laboratorio y marca para el ranking actual.
   const current=scans(0,s.from,s.to);
   const movements=panel?`SELECT 0 AS p,site,NULL::text mon,sku,sum(units) units,sum(net) net,
    sum(gross) gross,sum(farmatic) farmatic,bool_or(missing) missing,bool_or(missing_net) missing_net,sum(cost) cost
    FROM (${current}) movements GROUP BY site,sku`:current+" UNION ALL "+scans(1,base,end);
   const prefix=exclusions+`, dates AS (SELECT $3::date,$4::date,$5::date,$6::date), sales AS MATERIALIZED (
    ${movements}
   )`;
   const products=catalog?`products AS NOT MATERIALIZED (
    SELECT site,sku,cn,name,brand,lab FROM ${s.schema}.fm_sellout_catalog_v1
    WHERE tenant=$1 AND site=ANY($9::text[])
   )`:`local_articles AS MATERIALIZED (
    SELECT DISTINCT ON (k.site,k.sku) k.site,k.sku,${cnExpression()} cn,a.nombre name,
     nullif(btrim(a.laboratorio),'') erp_lab,coalesce(${[...brand,"NULL::text"].join(",")}) brand
    FROM (SELECT ${panel?"":"DISTINCT"} site,sku FROM scoped_sales WHERE sku IS NOT NULL) k
    JOIN ${s.schema}.articulos a ON upper(btrim(a.farmacia_codigo))=k.site AND a.origen_id::text=k.sku
    ORDER BY k.site,k.sku,a.sincronizado_en DESC NULLS LAST
   ), products AS MATERIALIZED (
    SELECT a.site,a.sku,a.cn,a.name,a.brand,coalesce(${official("n")},a.erp_lab) lab
    FROM local_articles a LEFT JOIN farmetrica.nomenclator_presentaciones n ON n.cn=a.cn
  )`;
   const sql=summary?prefix+`
    SELECT p,site,mon,sum(units)::float8 units,CASE WHEN NOT bool_or(missing_net) THEN sum(net)::float8 END net,sum(farmatic)::float8 farmatic,
     CASE WHEN NOT bool_or(missing) THEN sum(gross)::float8 END gross,sum(cost)::float8 cost
    FROM sales WHERE cardinality($7::text[])=0 AND cardinality($8::text[])=0 GROUP BY p,site,mon`:
   prefix+`, scoped_sales AS NOT MATERIALIZED (SELECT * FROM ${scopedSales} AS scoped), ${products}, detail AS MATERIALIZED (
   SELECT p,site,mon,coalesce(lab,'Sin laboratorio') lab,coalesce(brand,'Sin marca') brand,
    coalesce(cn,site||' · '||sku,'Sin código') product,name,units,net,gross,farmatic,missing,missing_net,cost
   FROM scoped_sales LEFT JOIN products USING(site,sku)
  ), selected AS (
   SELECT * FROM detail WHERE (cardinality($7::text[])=0 OR ${selectedLabs.length?"true":"lab=ANY($7)"})
    AND (cardinality($8::text[])=0 OR brand=ANY($8))
  )
  SELECT p,site,${panel?"NULL::text AS mon":"mon"},brand,product,max(name) name,sum(units)::float8 units,CASE WHEN NOT bool_or(missing_net) THEN sum(net)::float8 END net,sum(farmatic)::float8 farmatic,
    CASE WHEN NOT bool_or(missing) THEN sum(gross)::float8 END gross,sum(cost)::float8 cost,
    lab
  FROM selected GROUP BY GROUPING SETS (${panel?"":"(p,site,mon),"}(p,site,brand),(p,site,lab),(p,product))
  UNION ALL
  SELECT NULL::integer,NULL::text,NULL::text,d.brand,NULL::text,NULL::text,
    NULL::float8,NULL::float8,NULL::float8,NULL::float8,NULL::float8,d.lab
  FROM detail d GROUP BY d.brand,d.lab`;

   const cache=summary?summaries:details;
   const key=JSON.stringify([scopeKey(s),panel,catalog,coverage?.built,closedMonths,recent?.built,...values]);
   const rows=await cache(key,async()=>{
    const conn=await pool.connect();
    try{
     await conn.query("BEGIN READ ONLY");
     await conn.query("SET LOCAL jit=off");
     await conn.query("SET LOCAL work_mem='24MB'");
     const result=await conn.query({text:sql,values,query_timeout:35000});
     await conn.query("COMMIT");
     return result.rows;
    }catch(error){
     await conn.query("ROLLBACK").catch(()=>{});
     throw error;
    }finally{conn.release()}
   });
   if(panel&&req.query.compacto==="1"){
    // Evitar columnas vacías y nombres de producto repetidos en las dimensiones.
    return res.set("Cache-Control","no-store").json(rows.map(r=>{
     if(r.p==null)return {p:null,brand:r.brand,lab:r.lab};
     const {units,net,gross,cost}=r;
     const key=r.product!=null?{product:r.product,name:r.name}:{site:r.site,brand:r.brand,lab:r.lab};
     return {p:0,...key,units,net,gross,cost};
    }));
   }
   res.set("Cache-Control","no-store").json(rows);
  }catch(e){
   console.error("sell-out",e.code,e.position,e.message?.slice(0,180));
   const timeout=e.code==="57014"||/timeout/i.test(e.message);
   res.status(timeout?504:500).json({error:timeout?"La consulta ha tardado demasiado. Acorta el período o selecciona una farmacia.":"No se han podido consultar las ventas y compras de Sell out. Pulsa Actualizar para reintentar."});
  }
 });
}

function sellOutSource(s,summary){
   const sku=summary?"NULL::text":"btrim(v.articulo_id::text)";
   const skuGroup=summary?"":",v.articulo_id";
   const movement=(index,lo,hi)=>`
    SELECT ${index} AS p,v.farmacia_codigo site,to_char(date_trunc('month',v.fecha),'YYYY-MM') mon,
     ${sku} sku,sum(v.unidades) units,sum(v.venta) net,
     sum(v.pvp_sin_descuento) gross,sum(v.neto_farmatic) farmatic,
     bool_or(v.pvp_sin_descuento IS NULL) missing,bool_or(v.venta IS NULL) missing_net,0 cost
    FROM ${retailLines(s.schema.slice(1,-1),"$9",lo,hi)} v
    GROUP BY v.farmacia_codigo,date_trunc('month',v.fecha)${skuGroup}
    UNION ALL
    SELECT ${index},v.farmacia_codigo,to_char(date_trunc('month',v.fecha),'YYYY-MM'),${sku},
     0,0,0,0,false,false,sum(v.importe)
    FROM ${s.schema}.fm_recepciones_analitica v
    WHERE v.farmacia_codigo=ANY($9::text[]) AND v.fecha>=${lo}::date AND v.fecha<${hi}::date+interval '1 day'
     AND NOT EXISTS (SELECT 1 FROM excluded_suppliers e WHERE e.site=v.farmacia_codigo AND e.supplier=${supplierCodeSQL("v.proveedor_id")})
    GROUP BY v.farmacia_codigo,date_trunc('month',v.fecha)${skuGroup}`;
   const exclusions=pharmacies+`, excluded_suppliers AS MATERIALIZED (
    SELECT upper(btrim(ia.farmacia_codigo)) site,${supplierCodeSQL("ia.codigo_origen")} supplier
    FROM farmetrica.proveedores_unificados_alias ia
    JOIN farmetrica.proveedores_unificados ip ON ip.cliente_slug=ia.cliente_slug AND ip.id=ia.proveedor_id
    WHERE ia.cliente_slug=$1 AND upper(btrim(ia.farmacia_codigo))=ANY($9::text[])
      AND ${supplierCodeSQL("ia.codigo_origen")}<>''
    GROUP BY 1,2 HAVING bool_and(ip.clase='INTERNO')
   )`;
   return {movement,exclusions};

}

function rollupSQL(schema,table,recent){
 const {movement,exclusions}=sellOutSource({schema},false);
 return (exclusions+`, moves AS (${movement(0,"$3","$4")})
  INSERT INTO ${table}
  SELECT $1,site,mon,sku,sum(units),sum(net),sum(gross),sum(farmatic),bool_or(missing),bool_or(missing_net),
   sum(cost),grouping(sku)=1${recent?",$3::date,$4::date":""}
  FROM moves GROUP BY GROUPING SETS ((site,mon,sku),(site,mon))`).replaceAll("$9","$5");
}

// Mantener los cierres del mes abierto separados del histórico. Publicar datos y
// cobertura juntos y conservar el corte anterior para consultas en curso.
async function refreshRecent(db,schema,tenant,ids,codes,history){
 const table=schema+".fm_sellout_recent_rows_v1",meta=schema+".fm_sellout_recent_v1";
 await db.query(`CREATE UNLOGGED TABLE IF NOT EXISTS ${table}(LIKE ${history},lo date,hi date);
  CREATE UNLOGGED TABLE IF NOT EXISTS ${meta}(tenant text,codes text[],lo date,hi date,built timestamptz,PRIMARY KEY(tenant,lo,hi))`);
 const {rows:[range]}=await db.query(`WITH d AS (SELECT (now() AT TIME ZONE 'Europe/Madrid')::date today)
  SELECT date_trunc('month',today)::date::text lo,(today-1)::text hi,
   EXISTS(SELECT 1 FROM ${meta} WHERE tenant=$1 AND codes=$2 AND hi=today-1 AND built>now()-interval '50 minutes') fresh FROM d`,[tenant,codes]);
 if(range.fresh||range.lo>range.hi)return;
 for(const name of [table,meta])await db.query("DELETE FROM "+name+" WHERE tenant=$1 AND (hi=$2::date OR hi<$2::date-1)",[tenant,range.hi]);
 await db.query({text:rollupSQL(schema,table,true),values:[tenant,ids,range.lo,range.hi,codes],query_timeout:120000});
 await db.query(`INSERT INTO ${meta} VALUES($1,$2,$3,$4,clock_timestamp())`,[tenant,codes,range.lo,range.hi]);
 await db.query("CREATE INDEX IF NOT EXISTS fm_sellout_recent_totals ON "+table+" (tenant,hi,site) WHERE is_total");
 await db.query("ANALYZE "+table);
}

// Las tablas v4 son persistentes y la publicación es atómica por mes; no
// truncar la caché anterior mientras se completan las nuevas coberturas.
async function sellOutTransaction(pool,schema,work){
 const db=await pool.connect();
 try{
  await db.query("BEGIN");
  await db.query("SET LOCAL lock_timeout='2s'");
  await db.query("SET LOCAL statement_timeout='120s'");
  await db.query("SET LOCAL jit=off");
  await db.query("SET LOCAL work_mem='24MB'");
  await db.query("SET LOCAL max_parallel_workers_per_gather=1");
  const lock=await db.query("SELECT pg_try_advisory_xact_lock(hashtext($1)) ok",["sell-out-history:"+schema]);
  if(!lock.rows[0].ok){await db.query("ROLLBACK");return null}
  const result=await work(db);
  await db.query("COMMIT");
  return result;
 }catch(e){await db.query("ROLLBACK").catch(()=>{});throw e}
 finally{db.release()}
}
export function startSellOutHistory(pool,sourceScopes,{once=false}={}){
 let busy=false;
 async function rebuild(){
  if(busy)return {missing:0,advanced:0};
  busy=true;
  let missing=0,advanced=0;
  try{
   for(const source of await sourceScopes()){
    if(!/^[a-z][a-z0-9_]{1,62}$/.test(source.schema))continue;
    const schema='"'+source.schema+'"',tenant=source.slug;
    try{
     const ids=source.farms.map(f=>Number(f.id));
     const {rows}=await pool.query(pharmacies+" SELECT DISTINCT code FROM pharmacies WHERE NOT is_warehouse OR code='ALMACEN'",[tenant,ids]);
     const codes=rows.map(r=>r.code).filter(Boolean).sort();
     if(!codes.length)continue;
     const history=schema+".fm_sellout_history_v4",meta=schema+".fm_sellout_months_v4",legacy=schema+".fm_sellout_coverage_v3";
     const batch=await sellOutTransaction(pool,source.schema,async db=>{
      await db.query(`CREATE TABLE IF NOT EXISTS ${history}(
       tenant text NOT NULL,site text NOT NULL,mon text NOT NULL,sku text,units numeric,net numeric,gross numeric,farmatic numeric,missing boolean,missing_net boolean,cost numeric,is_total boolean NOT NULL);
       CREATE TABLE IF NOT EXISTS ${meta}(
       tenant text NOT NULL,mon text NOT NULL,codes text[] NOT NULL,built timestamptz NOT NULL,PRIMARY KEY(tenant,mon));
       CREATE INDEX IF NOT EXISTS fm_sellout_totals_v4 ON ${history} (tenant,mon,site) WHERE is_total;
       CREATE INDEX IF NOT EXISTS fm_sellout_products_v4 ON ${history} (tenant,mon,site) WHERE NOT is_total;
       CREATE INDEX IF NOT EXISTS fm_sellout_refresh_v4 ON ${history} (tenant,mon)`);
      const old=(await db.query("SELECT to_regclass($1) IS NOT NULL AND to_regclass($2) IS NOT NULL ok",[legacy,schema+".fm_sellout_history_v3"])).rows[0].ok?
       (await db.query("SELECT lo::text,hi::text FROM "+legacy+" WHERE tenant=$1 AND codes @> $2::text[] AND built>now()-interval '36 hours'",[tenant,codes])).rows[0]:null;
      const {rows:plan}=await db.query(`WITH d AS (SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Madrid') m),
       calendar AS (SELECT to_char(month,'YYYY-MM') mon FROM d CROSS JOIN LATERAL
        generate_series(m-interval '48 months',m-interval '1 month',interval '1 month') month)
       SELECT c.mon,m.codes=$2::text[] matches,extract(epoch FROM (now()-m.built))/3600 age
       FROM calendar c LEFT JOIN ${meta} m ON m.tenant=$1 AND m.mon=c.mon ORDER BY c.mon DESC`,[tenant,codes]);
      const calendar=plan.map(m=>({...m,legacy:Boolean(old&&m.mon+"-01">=old.lo&&sellOutMonthEnd(m.mon)<=old.hi)}));
      const gaps=calendar.filter(m=>!m.matches||m.age==null);
      return {months:planSellOutMonths(calendar,{once}),gaps:new Set(gaps.map(m=>m.mon)),
       seed:new Set(!once?gaps.filter(m=>m.legacy).map(m=>m.mon):[])};
     });
     if(!batch){if(once)throw Error("Sell Out: consolidación en curso");missing++;continue}
     const {months,gaps,seed}=batch;
     missing+=gaps.size;
     // Actualizar las identidades y el mes abierto por separado, sin bloquear
     // la publicación de los cierres si una de estas tareas falla.
     for(const [label,job] of [["CATALOG",db=>refreshSellOutCatalog(db,schema,tenant,codes)],
      ["RECENT",db=>refreshRecent(db,schema,tenant,ids,codes,history)]]){
      try{await sellOutTransaction(pool,source.schema,job)}
      catch(e){if(once)throw e;console.warn("SO_"+label,e.code||e.name)}
     }
     for(const mon of months){
      try{
       const published=await sellOutTransaction(pool,source.schema,async db=>{
        // No borrar otros códigos: una petición concurrente puede estar usando
        // la cobertura anterior. Los lectores siempre limitan el acceso por site.
        await db.query("DELETE FROM "+history+" WHERE tenant=$1 AND mon=$2 AND site=ANY($3::text[])",[tenant,mon,codes]);
        // Migrar los cierres v3 que aún son válidos, sin recalcular el origen.
        // Conservar su fecha real para que vuelvan a entrar en la rotación.
        let seeded=null;
        if(seed.has(mon)){
         seeded=(await db.query(`SELECT built::text FROM ${legacy}
          WHERE tenant=$1 AND codes @> $2::text[] AND lo<=$3::date AND hi>=$4::date
           AND built>now()-interval '36 hours'`,[tenant,codes,mon+"-01",sellOutMonthEnd(mon)])).rows[0]?.built;
         if(seeded)await db.query(`INSERT INTO ${history}
          SELECT tenant,site,mon,sku,units,net,gross,farmatic,missing,missing_net,cost,is_total
          FROM ${schema}.fm_sellout_history_v3 WHERE tenant=$1 AND mon=$2 AND site=ANY($3::text[])`,[tenant,mon,codes]);
        }
        if(!seeded)await db.query({text:rollupSQL(schema,history,false),values:[tenant,ids,mon+"-01",sellOutMonthEnd(mon),codes],query_timeout:125000});
        await db.query(`INSERT INTO ${meta} VALUES($1,$2,$3,coalesce($4::timestamptz,clock_timestamp()))
         ON CONFLICT(tenant,mon) DO UPDATE SET codes=excluded.codes,built=excluded.built`,[tenant,mon,codes,seeded||null]);
        return true;
       });
       if(published){
        if(gaps.has(mon))advanced++;
        console.info("SO_MONTH",tenant,mon);
       }else if(once)throw Error("Sell Out: consolidación en curso");
      }catch(e){if(once)throw e;console.warn("SO_MONTH",tenant,mon,e.code||e.name)}
     }
     // Acotar almacenamiento; nunca eliminar un mes mientras todavía tenga
     // cobertura utilizable por una consulta en curso. Fuera de 48 meses se
     // conserva la consulta directa.
     await sellOutTransaction(pool,source.schema,async db=>{
      const boundary="to_char(date_trunc('month',now() AT TIME ZONE 'Europe/Madrid')-interval '49 months','YYYY-MM')";
      await db.query(`DELETE FROM ${meta} WHERE tenant=$1 AND mon<${boundary}`,[tenant]);
      await db.query(`DELETE FROM ${history} WHERE tenant=$1 AND mon<${boundary}`,[tenant]);
      if(months.length)await db.query("ANALYZE "+history);
     });
    }catch(e){if(once)throw e;missing++;console.warn("SO_HISTORY",e.code||e.name,e.position)}
   }
  }catch(e){if(once)throw e;missing++;console.warn("SO_HISTORY_INIT",e.code||e.name)}
  finally{busy=false}
  return {missing:Math.max(0,missing-advanced),advanced};
 }
 if(once)return rebuild();
 // La inicialización es reanudable, con transacciones cortas y descanso
 // entre lotes. Solo volvemos al intervalo normal al cubrir los 48 meses.
 const tick=async()=>{
  const state=await rebuild();
  const delay=sellOutWarmupDelay(state);
  setTimeout(tick,delay).unref();
 };
 setTimeout(tick,3000).unref();
}
