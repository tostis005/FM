import {discountedSaleSQL,saleHeaderFilter} from "./salesAmounts.js";
// Consulta acotada de catálogo y ventas para el preparador de objetivos.
// Sólo expone farmacias autorizadas, CN reales y agregados, nunca tickets.
import {pharmacyDataCodeSQL} from "./pharmacyCodes.js";
import {promotionCatalogSearchSQL,promotionSearchPatterns,mergePromotionCatalogRows} from "./promotionCatalogSearch.js";
const SCHEMA=/^[a-z][a-z0-9_]{1,62}$/;
const ISO=/^20\d{2}-\d{2}-\d{2}$/;
const CN=/^\d{6}$/;
const cleanCNs=values=>Array.isArray(values)?
  [...new Set(values.map(x=>String(x).trim()))].filter(x=>CN.test(x)):[];
const validPeriod=p=>{
 if(!p||typeof p.id!=="string"||p.id.length>24||!ISO.test(p.from||"")||!ISO.test(p.to||""))return false;
 const start=new Date(p.from+"T00:00:00Z"),end=new Date(p.to+"T00:00:00Z");
 return Number.isFinite(start.getTime())&&Number.isFinite(end.getTime())&&
  start.toISOString().slice(0,10)===p.from&&end.toISOString().slice(0,10)===p.to&&
  end>=start&&(end-start)<=5*366*86400000;
};

const metaCache=new WeakMap();
async function catalogColumns(pool,schema,queryTimeout=1800){
 let cache=metaCache.get(pool);
 if(!cache){cache=new Map();metaCache.set(pool,cache);}
 const current=cache.get(schema);
 if(current&&(current.promise||current.expires>Date.now()))
  return current.promise||current.value;
 const pending=pool.query({
  text:"SELECT table_name,column_name FROM information_schema.columns "+
   "WHERE table_schema=$1 AND table_name IN ('articulos','proveedores')",
  values:[schema],query_timeout:queryTimeout
 }).then(result=>{
  const value=result.rows||[];
  cache.set(schema,{value,expires:Date.now()+600000});
  return value;
 }).catch(error=>{cache.delete(schema);throw error;});
 cache.set(schema,{promise:pending});
 return pending;
}
const PAGE_SIZE=180;
const MAX_PAGE=50;
async function findPromotionArticles(pool,{schema,slug,ids,search,cns,page=0}){
 const metadata=await catalogColumns(pool,schema);
 const sql=promotionCatalogSearchSQL(schema,metadata);
 const patterns=promotionSearchPatterns(search);
 const pageSize=search?PAGE_SIZE:Math.min(1000,Math.max(1,cns.length));
 const pageLimit=pageSize+1,offset=search?page*PAGE_SIZE:0;
 // Índice GIN: escoger la palabra más larga para acotar rápidamente el maestro.
 const anchor=patterns.reduce((best,word)=>word.length>best.length?word:best,"").toLowerCase();
 const directQuery=search?{
  text:sql.direct,values:[slug,ids,patterns,pageLimit,offset,anchor],query_timeout:5000
 }:{
  text:sql.byCodes,values:[slug,ids,cns,pageLimit,0],query_timeout:5000
 };
 let directRows=[],directError=null;
 try{
  const result=await pool.query(directQuery);
  directRows=result.rows||[];
 }catch(error){directError=error;}
 let supplierRows=[],receiptRows=[],supplierError=null,supplierCount=0;
 // No consultar proveedores ni el histórico de recepciones cuando el artículo
 // ya aparece en el maestro. La antigua búsqueda hacía los cuatro recorridos
 // incluso al escribir un CN o un nombre que ya se había encontrado.
 if(search&&sql.suppliers&&directRows.length===0&&/[^\d\s]/u.test(search)){
  try{
   const {rows:suppliers}=await pool.query({
    text:sql.suppliers,values:[slug,ids,patterns,120],query_timeout:2000
   });
   supplierCount=suppliers.length;
   if(supplierCount){
    const values=[slug,ids,JSON.stringify(suppliers),pageLimit,offset,patterns];
    const lookup=[
     pool.query({text:sql.bySupplier,values,query_timeout:2800}),
     supplierCount<=40&&sql.byReceiptSupplier?
      pool.query({text:sql.byReceiptSupplier,values,query_timeout:2800}):
      Promise.resolve({rows:[]})
    ];
    const [usual,received]=await Promise.allSettled(lookup);
    if(usual.status==="fulfilled")supplierRows=usual.value.rows||[];
    else supplierError=usual.reason;
    if(received.status==="fulfilled")receiptRows=received.value.rows||[];
    else supplierError=received.reason;
   }
  }catch(error){supplierError=error;}
 }
 const partial=Boolean(directError||supplierError||supplierCount>=120);
 if(partial&&!directRows.length&&!supplierRows.length&&!receiptRows.length)
  throw Error("La búsqueda ha superado el tiempo disponible. Prueba con un término más específico.");
 const rows=[...directRows.slice(0,pageSize),...supplierRows.slice(0,pageSize),
  ...receiptRows.slice(0,pageSize)];
 const products=mergePromotionCatalogRows(rows);
 if(!search&&cns.length){
  const selected=new Set(cns);
  return {products:products.filter(item=>selected.has(item.cn)),
   partial,hasMore:false};
 }
 const hasMore=directRows.length>pageSize||supplierRows.length>pageSize||
  receiptRows.length>pageSize;
 return {products,partial,hasMore,pageSize};
}

// Límites exclusivos del histórico. El servidor cancela primero la consulta
// PostgreSQL; así un timeout del driver no deja trabajo pesado ejecutándose.
const HISTORY_TIMEOUTS={links:15000,sales:45000,stock:35000};
async function timedHistoryQuery(pool,stage,text,values){
 const ms=HISTORY_TIMEOUTS[stage];
 const started=Date.now();
 let db,discard;
 try{
  db=await pool.connect();
  await db.query("BEGIN READ ONLY");
  await db.query("SET LOCAL statement_timeout = '"+ms+"ms'");
  const result=await db.query({text,values,query_timeout:ms+5000});
  await db.query("COMMIT");
  if(Date.now()-started>3000)console.info("PROMOTION_HISTORY_SLOW",stage,Date.now()-started,"ms");
  return result;
 }catch(error){
  if(db){
   if(/query read timeout|connection terminated/i.test(String(error?.message||"")))discard=error;
   try{await db.query("ROLLBACK");}
   catch(rollbackError){discard=rollbackError;}
  }
  console.warn("PROMOTION_HISTORY_QUERY",stage,error.code||error.name,Date.now()-started,"ms");
  throw error;
 }finally{if(db)db.release(discard);}
}
function historyFailure(error,res,next){
 const code=String(error?.code||"");
 const message=String(error?.message||"");
 if(code==="57014"||/statement timeout|query read timeout/i.test(message))
  return res.status(504).json({error:"La consulta ha tardado demasiado.",code:"PROMOTION_QUERY_TIMEOUT"});
 if(/^(08|53|57P0)/.test(code)||["55P03","40001","40P01","ECONNRESET","ETIMEDOUT","ECONNREFUSED"].includes(code)||
    /timeout|connection terminated|connection closed/i.test(message))
  return res.status(503).json({error:"La base de datos está ocupada temporalmente.",code:"PROMOTION_TEMPORARY"});
 return next(error);
}

export function setupPromotionObjectives(app,pool,{requireTenantModule}){
 const protectedRoute=requireTenantModule("promociones");
 app.post("/api/ventas/objetivos/buscar",...protectedRoute,async(req,res,next)=>{
  try{
   const schema=req.context.client.schema,slug=req.context.client.slug;
   if(!SCHEMA.test(schema)||!SCHEMA.test(slug))return res.status(400).json({error:"Cliente inválido"});
   const search=String(req.body?.search||"").trim().slice(0,90),cns=cleanCNs(req.body?.cns);
   if(promotionSearchPatterns(search).length>12)
    return res.status(400).json({error:"La búsqueda admite hasta 12 palabras"});
   const page=Number(req.body?.page??0);
   if(!Number.isInteger(page)||page<0||page>MAX_PAGE)
    return res.status(400).json({error:"Página de resultados inválida"});
   if(Array.isArray(req.body?.cns)&&cns.length!==new Set(req.body.cns).size||
      cns.length>1000)return res.status(400).json({error:"Introduce un máximo de 1.000 CN válidos"});
   if(search.length<2&&!cns.length)return res.json({products:[]});
   const ids=req.context.allowedPharmacyIds.filter(Number.isSafeInteger);
   if(!ids.length)return res.json({products:[]});
   const result=await findPromotionArticles(pool,{schema,slug,ids,search,cns,page});
   return res.json(result);
  }catch(e){next(e);}
 });
 app.post("/api/ventas/objetivos/historico",...protectedRoute,async(req,res,next)=>{
  try{
   const schema=req.context.client.schema,slug=req.context.client.slug;
   if(!SCHEMA.test(schema)||!SCHEMA.test(slug))return res.status(400).json({error:"Cliente inválido"});
   const cns=cleanCNs(req.body?.cns),periods=req.body?.periods,requested=req.body?.pharmacyIds;
   const section=req.body?.section??"all";
   const excludeRaw=req.body?.excludeCns,excludeCns=cleanCNs(excludeRaw);
   if(excludeRaw!==undefined&&(!Array.isArray(excludeRaw)||excludeCns.length!==new Set(excludeRaw).size||
     cns.length+excludeCns.length>1000||excludeCns.some(cn=>cns.includes(cn))))
    return res.status(400).json({error:"CNs de reconstrucción inválidos"});
   if(!["all","sales","stock"].includes(section))
    return res.status(400).json({error:"Bloque de histórico inválido"});
   if(!cns.length||cns.length>1000||!Array.isArray(periods)||periods.length<1||
     periods.length>6||periods.some(p=>!validPeriod(p))||new Set(periods.map(p=>p.id)).size!==periods.length||
     !Array.isArray(req.body?.cns)||cns.length!==new Set(req.body.cns).size)
    return res.status(400).json({error:"CNs o períodos inválidos"});
   const allowed=new Set(req.context.allowedPharmacyIds.map(Number));
   const pharmacyIds=Array.isArray(requested)?[...new Set(requested.map(Number))]:
     [...allowed];
   if(pharmacyIds.some(id=>!Number.isSafeInteger(id)||!allowed.has(id)))
     return res.status(403).json({error:"Farmacia fuera de tu ámbito"});
   // El simulador de nueva campaña puede consultar almacenes explícitamente,
   // sin ampliar el ámbito comercial de las farmacias ni el de otros informes.
   const requestedWarehouses=req.body?.warehouseIds??[];
   if(!Array.isArray(requestedWarehouses))
    return res.status(400).json({error:"Almacenes inválidos"});
   const warehouseIds=[...new Set(requestedWarehouses.map(Number))];
   const allowedWarehouses=new Set(
    ["gestor","administrador","superadministrador"].includes(req.context.role)?
     (req.context.warehouses||[]).filter(w=>w.active!==false).map(w=>Number(w.id)):[]);
   if(warehouseIds.some(id=>!Number.isSafeInteger(id)||!allowedWarehouses.has(id)))
    return res.status(403).json({error:"Almacén fuera de tu ámbito"});
   const ids=[...new Set([...pharmacyIds,...warehouseIds])];
   const emptyPeriods=()=>Object.fromEntries(periods.map(p=>[p.id,{}]));
   if(!ids.length)return res.json({periods:emptyPeriods(),amounts:emptyPeriods(),
    stock:{},stockUnavailable:false,stockMissingPharmacyIds:[]});
   // Los tickets usan a veces el ID Farmatic y no el CN. Resolver el maestro
   // una sola vez y comparar siempre por farmacia para evitar cruces de IDs.
   const metadata=await catalogColumns(pool,schema,5000);
   const have=(column)=>metadata.some(c=>c.table_name==="articulos"&&c.column_name===column);
   // Usar las expresiones de los índices del catálogo (migración 045):
   // en lotes de muchos CN, un OR con btrim sin índice forzaba barridos.
   const normalizedMatch=have("cn_normalizado")?
    " OR left(btrim(a.cn_normalizado::text),6)=ANY($3::text[])":"";
   const matchProducts="(a.origen_id::text=ANY($3::text[]) "+
    "OR left(btrim(a.codigo_nacional::text),6)=ANY($3::text[])"+normalizedMatch+")";
   let totals={},amounts={};
   if(section!=="stock"){
   const lookupLinks=codes=>timedHistoryQuery(pool,"links",`
    SELECT DISTINCT f.id::text AS pharmacy_id,btrim(a.origen_id::text) AS source_id
    FROM "${schema}".articulos a
    JOIN farmetrica.farmacias f ON f.cliente_slug=$1
      AND upper(btrim(a.farmacia_codigo))=${pharmacyDataCodeSQL("f")}
    WHERE f.id=ANY($2::int[]) AND ${matchProducts}`,
    [slug,ids,codes]);
   const {rows:links}=await lookupLinks(cns);
   const mapped=links.filter(r=>r.source_id);
   const excluded=excludeCns.length?(await lookupLinks(excludeCns)).rows.filter(r=>r.source_id):[];
   const candidateParam=6+periods.length*2;
   const exclusionOffset=candidateParam+1;
   const excludedKeys=excludeCns.length?`
      EXCEPT (
       SELECT f.id, cn FROM allowed f CROSS JOIN unnest($${exclusionOffset}::text[]) AS skipped(cn)
       UNION
       SELECT f.id, m.article_id FROM unnest($${exclusionOffset+1}::int[],$${exclusionOffset+2}::text[]) AS m(pharmacy_id,article_id)
        JOIN allowed f ON f.id=m.pharmacy_id
      )`:"";
   // Los pares farmacia/artículo son una relación, no cadenas concatenadas.
   // UNION evita contar dos veces una venta cuando CN e ID interno coinciden.
   // Calcular todos los períodos en un único acceso a ventas. Antes se
   // ejecutaba un GROUP BY completo por cada período (hasta seis recorridos
   // para los mismos 1.000 CN). FILTER devuelve un par de agregados por período.
   const windows=periods.map((_,i)=>
    "(h.fecha >= $"+(6+i*2)+"::date AND h.fecha < ($"+(7+i*2)+"::date + interval '1 day'))");
   const columns=windows.flatMap((window,i)=>[
    "coalesce(sum(v.unidades) FILTER (WHERE "+window+"),0)::float8 AS units_"+i,
    "coalesce(sum(v.importe) FILTER (WHERE "+window+"),0)::float8 AS amount_"+i
   ]);
   // La vista de ventas une primero cabeceras y líneas. Un plan genérico
   // sobre muchos meses puede elegir una lectura masiva por fechas incluso
   // para diez CN. Reducir PRIMERO las líneas con el índice del artículo y
   // materializados una sola vez antes de cruzar farmacias y claves;
   // consultar cada cabecera por su clave primaria. Mantener exactamente
   // los filtros y el signo de las devoluciones de fm_ventas_analitica.
   const query=`WITH allowed AS MATERIALIZED (
      SELECT f.id, ${pharmacyDataCodeSQL("f")} AS pharmacy_code
      FROM farmetrica.farmacias f
      WHERE f.cliente_slug=$1 AND f.id=ANY($2::int[])
     ), article_keys AS MATERIALIZED (
      SELECT f.id AS pharmacy_id, cn AS article_id
      FROM allowed f CROSS JOIN unnest($3::text[]) AS requested(cn)
      UNION
      SELECT f.id, m.article_id
      FROM unnest($4::int[],$5::text[]) AS m(pharmacy_id,article_id)
      JOIN allowed f ON f.id=m.pharmacy_id
      ${excludedKeys}
     ), candidate_lines AS MATERIALIZED (
      SELECT l.farmacia_codigo,l.sistema_origen,l.documento_id,
       upper(btrim(l.farmacia_codigo::text)) AS pharmacy_code,
       btrim(l.articulo_origen_id::text) AS article_id,
       CASE WHEN l.devuelta IS TRUE THEN -abs(l.cantidad) ELSE l.cantidad END AS unidades,
       ${discountedSaleSQL} AS importe
      FROM "${schema}".fm_ventas_lineas l
      WHERE btrim(l.articulo_origen_id::text)=ANY($${candidateParam}::text[])
        AND NOT l.eliminada_logicamente AND coalesce(l.anulada,false)=false
     ), matched_lines AS MATERIALIZED (
      SELECT f.id AS pharmacy_id,l.farmacia_codigo,l.sistema_origen,l.documento_id,l.unidades,l.importe
      FROM candidate_lines l
      JOIN allowed f ON l.pharmacy_code=f.pharmacy_code
      JOIN article_keys k ON k.pharmacy_id=f.id AND l.article_id=k.article_id
     )
     SELECT v.pharmacy_id::text AS pharmacy_id, ${columns.join(", ")}
     FROM matched_lines v
     JOIN LATERAL (
      SELECT h.fecha FROM "${schema}".fm_ventas_cabeceras h
      WHERE h.farmacia_codigo=v.farmacia_codigo AND h.sistema_origen=v.sistema_origen
        AND h.documento_id=v.documento_id
        AND ${saleHeaderFilter(schema)}
        AND h.lineas_completas AND NOT h.eliminado_logicamente
        AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')
        AND (${windows.join(" OR ")})
      OFFSET 0
     ) h ON true
     GROUP BY v.pharmacy_id`;
   const values=[slug,ids,cns,mapped.map(r=>Number(r.pharmacy_id)),mapped.map(r=>r.source_id),
    ...periods.flatMap(p=>[p.from,p.to]),[...new Set([...cns,...mapped.map(r=>r.source_id)])],
    ...(excludeCns.length?[excludeCns,excluded.map(r=>Number(r.pharmacy_id)),excluded.map(r=>r.source_id)]:[])];
   const {rows:sold}=await timedHistoryQuery(pool,"sales",query,values);
   for(let i=0;i<periods.length;i++){
    const p=periods[i];
    totals[p.id]=Object.fromEntries(sold.map(r=>[r.pharmacy_id,Number(r["units_"+i])]));
    amounts[p.id]=Object.fromEntries(sold.map(r=>[r.pharmacy_id,Number(r["amount_"+i])]));
   }
   }
   if(section==="sales")return res.json({periods:totals,amounts});
   // Stock de la ficha Farmatic más reciente por ID de artículo y farmacia.
   // No contar varias sincronizaciones o referencias seleccionadas dos veces.
   let stock={},stockUpdatedAt=null,stockUnavailable=false,stockMissingPharmacyIds=[];
   if(have("stock_actual")){
    const order=have("sincronizado_en")?
     "a.sincronizado_en DESC NULLS LAST":"a.origen_id";
    const stamp=have("sincronizado_en")?
     "a.sincronizado_en AS updated_at":"NULL::timestamp AS updated_at";
    const stockExclusion=excludeCns.length?` AND NOT EXISTS (
     SELECT 1 FROM "${schema}".articulos earlier
     WHERE upper(btrim(earlier.farmacia_codigo))=${pharmacyDataCodeSQL("f")}
       AND earlier.origen_id IS NOT DISTINCT FROM a.origen_id
       AND ${matchProducts.replaceAll("a.","earlier.").replaceAll("$3","$4")}
    )`:"";
    try{
     const {rows}=await timedHistoryQuery(pool,"stock",`
      WITH latest AS (
       SELECT DISTINCT ON (f.id,a.origen_id)
        f.id::text AS pharmacy_id,a.stock_actual::float8 AS stock,
        ${stamp}
       FROM "${schema}".articulos a
       JOIN farmetrica.farmacias f ON f.cliente_slug=$1
        AND upper(btrim(a.farmacia_codigo))=${pharmacyDataCodeSQL("f")}
       WHERE f.id=ANY($2::int[]) AND ${matchProducts}${stockExclusion}
       ORDER BY f.id,a.origen_id,${order}
      )
      SELECT pharmacy_id,sum(stock)::float8 AS units,
       count(stock)::int AS known_items,
       count(*)::int AS matched_items,
       max(updated_at) AS updated_at
      FROM latest GROUP BY pharmacy_id`,
      [slug,ids,cns,...(excludeCns.length?[excludeCns]:[])]);
     // El stock de una selección es la suma de las unidades que Farmatic
     // registra para sus artículos. Un NULL aislado no anula la suma de
     // cientos de referencias y no debe transformar el objetivo en cero.
     // Si NINGÚN artículo de una farmacia aporta un valor numérico, la
     // respuesta carece de stock confirmado (nunca se inventa un cero).
     const known=row=>row.known_items==null?row.units!=null:Number(row.known_items)>0;
     stock=Object.fromEntries(rows.filter(known)
      .map(row=>[row.pharmacy_id,Number(row.units)]));
     stockMissingPharmacyIds=rows.filter(row=>!known(row))
      .map(row=>row.pharmacy_id);
     const dates=rows.map(row=>row.updated_at).filter(Boolean)
      .map(value=>new Date(value).getTime()).filter(Number.isFinite);
     if(dates.length)stockUpdatedAt=new Date(Math.min(...dates)).toISOString();
    }catch(error){
     if(section==="stock")throw error;
     stockUnavailable=true;
    }
   }else stockUnavailable=true;
   res.json({periods:totals,amounts,stock,stockUpdatedAt,stockUnavailable,stockMissingPharmacyIds});
  }catch(e){return historyFailure(e,res,next);}
 });
}