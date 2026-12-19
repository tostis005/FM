import {pharmacyDataCodeSQL} from "./pharmacyCodes.js";
import {warehouseTicketDiscountSQL,completeWarehouseTicketNames,attachWarehouseCatalog} from "./promotionWarehouseExport.js";
import {resolvePromotionArticleKeys,articleKeysForCNs} from "./promocionesArticulos.js";
import {nameCommercialRows} from "./commercialNames.js";
import {nameTicketArticleRows} from "./articleNames.js";

const SCHEMA=/^[a-z][a-z0-9_]{1,62}$/;
const CN=/^\d{6}$/;
function validDates(from,to){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from||"")||!/^\d{4}-\d{2}-\d{2}$/.test(to||""))return false;
 const a=new Date(from+"T00:00:00Z"),b=new Date(to+"T00:00:00Z");
 return Number.isFinite(a.getTime())&&Number.isFinite(b.getTime())&&a.toISOString().slice(0,10)===from&&
  b.toISOString().slice(0,10)===to&&b>=a&&b-a<=366*86400000;
}
const validCodes=cns=>Array.isArray(cns)&&cns.length<=1000&&cns.every(cn=>typeof cn==="string"&&CN.test(cn));
// Los importes originales no se modifican. En la pantalla, la ordenación y el
// filtrado respetan el signo de las devoluciones; el Excel lo convierte aparte.
const ticketSignSQL = "(CASE WHEN v.unidades<0 OR v.importe<0 THEN -1 ELSE 1 END)";
const ticketLineDiscountSQL=warehouseTicketDiscountSQL();
const ticketGrossSQL = `(${ticketSignSQL} * (CASE
  WHEN v.importe IS NOT NULL AND ${ticketLineDiscountSQL} IS NOT NULL
   THEN abs(v.importe)+abs(${ticketLineDiscountSQL})
  WHEN v.precio_unitario IS NOT NULL AND v.unidades IS NOT NULL
   THEN abs(v.precio_unitario*v.unidades)
  ELSE NULL END))`;
const ticketDiscountPercentSQL = `(CASE WHEN ${ticketLineDiscountSQL} IS NOT NULL
  AND abs(${ticketGrossSQL})>0
  THEN 100*abs(${ticketLineDiscountSQL})/NULLIF(abs(${ticketGrossSQL}),0)
  ELSE NULL END)`;
const ticketColumns = Object.freeze({
  pharmacy:"f.nombre",seller:"v.vendedor_id",
  ticket:"v.numero_ticket",at:"v.fecha",cn:"v.articulo_id",
  pvp:"abs(v.precio_unitario)",quantity:`${ticketSignSQL}*abs(v.unidades)`,
  gross:ticketGrossSQL,lineDiscount:`${ticketSignSQL}*abs(${ticketLineDiscountSQL})`,
  net:`${ticketSignSQL}*abs(v.importe)`,discountPercent:ticketDiscountPercentSQL,
});

// Buscar por el índice de artículo antes de acudir a las cabeceras (misma
// estrategia que el histórico). Una sola lectura para total exacto y página.
export function promotionTicketQuery(context,options,articleKeys){
 const {start,end,cns,farmaciaId,ticket,cn,offset=0,limit=25,columnFilters={},orderBy="at",orderDir="desc"}=options;
 const {client,allowedPharmacyIds}=context;
 if(!SCHEMA.test(client.schema)||!SCHEMA.test(client.slug)||!Object.hasOwn(ticketColumns,orderBy)||
  !["asc","desc"].includes(orderDir))throw Error("Consulta de promociones inválida");
 const schema='"'+client.schema+'"';
 const matched=articleKeysForCNs(articleKeys,cns),single=cn?articleKeysForCNs(articleKeys,[cn]):[];
 const articleIds=[...new Set([...cns,...articleKeys.map(({key})=>key.slice(key.indexOf("|")+1)).filter(Boolean)])];
 const params=[start,end,cns,farmaciaId==null||farmaciaId===""?null:Number(farmaciaId),
  ticket?ticket.trim():null,cn||null,matched,single,articleIds,client.slug,
  [...new Set(allowedPharmacyIds.map(Number).filter(Number.isSafeInteger))]];
 const filters=[];
 const sourceKey="(f.id::text||'|'||btrim(v.articulo_id::text))";
 for(const [column,value] of Object.entries(columnFilters)){
  if(!Object.hasOwn(ticketColumns,column))throw Error("Filtro de ventas inválido");
  if(Array.isArray(value)){
   if(!value.length)continue;
   params.push(value);
   if(column==="cn"){
    const pos=params.length;params.push(articleKeysForCNs(articleKeys,value));
    filters.push("(btrim(v.articulo_id::text)=ANY($"+pos+"::text[]) OR "+sourceKey+"=ANY($"+params.length+"::text[]))");
   }else filters.push("f.id::text=ANY($"+params.length+"::text[])");
  }else if(value.trim()){
   params.push(value.trim());
   filters.push(ticketColumns[column]+"::text ILIKE '%' || $"+params.length+" || '%'");
  }
 }
 // Selección grande: leer cabeceras de las farmacias y fechas por el
 // índice documental y unir por las tres claves, en vez de decenas de
 // miles de búsquedas aleatorias de cabeceras por cada línea candidata.
 const scanHeaders=options.plan==="headers"||(options.plan!=="articles"&&cns.length>=80);
 const headerFilters=`h.lineas_completas AND NOT h.eliminado_logicamente
    AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')
    AND h.fecha >= $1::date AND h.fecha < ($2::date + interval '1 day')
    AND ($5::text IS NULL OR h.numero_documento::text ILIKE '%' || $5 || '%')`;
 const headersCTE=scanHeaders?`
 ), scoped_headers AS MATERIALIZED (
  SELECT f.id AS pharmacy_id,h.* FROM allowed f JOIN LATERAL (
   SELECT h.farmacia_codigo,h.sistema_origen,h.documento_id,h.fecha,h.numero_documento,h.empleado_id,h.descuento_global
   FROM ${schema}.fm_ventas_cabeceras h
   WHERE upper(btrim(h.farmacia_codigo::text))=f.code AND ${headerFilters}
   OFFSET 0
  ) h ON true`:"";
 const headerJoin=scanHeaders?`JOIN scoped_headers h ON h.pharmacy_id=l.pharmacy_id
   AND h.farmacia_codigo=l.farmacia_codigo AND h.sistema_origen=l.sistema_origen AND h.documento_id=l.documento_id`:
  `JOIN LATERAL (
   SELECT h.fecha,h.numero_documento,h.empleado_id,h.descuento_global
   FROM ${schema}.fm_ventas_cabeceras h
   WHERE h.farmacia_codigo=l.farmacia_codigo AND h.sistema_origen=l.sistema_origen AND h.documento_id=l.documento_id
    AND ${headerFilters}
   OFFSET 0
  ) h ON true`;
 const sort='"_sort" '+orderDir.toUpperCase()+' NULLS LAST, "at" DESC, "_site", "saleId" DESC';
 const text=`WITH allowed AS MATERIALIZED (
  SELECT f.id,f.nombre,f.codigo_origen,f.tipo_establecimiento,${pharmacyDataCodeSQL("f")} AS code
  FROM farmetrica.farmacias f WHERE f.cliente_slug=$10 AND f.id=ANY($11::int[])
   AND ($4::integer IS NULL OR f.id=$4)
 ), article_keys AS MATERIALIZED (
  SELECT f.id AS pharmacy_id,requested.cn AS article_id
   FROM allowed f CROSS JOIN unnest($3::text[]) AS requested(cn)
  UNION
  SELECT f.id,substring(mapped.key FROM position('|' IN mapped.key)+1)
   FROM unnest($7::text[]) AS mapped(key)
    JOIN allowed f ON split_part(mapped.key,'|',1)=f.id::text
 ), candidate_lines AS MATERIALIZED (
  SELECT l.farmacia_codigo,l.sistema_origen,l.documento_id,l.linea_id,
   upper(btrim(l.farmacia_codigo::text)) AS code,btrim(l.articulo_origen_id::text) AS article_id,
   CASE WHEN l.devuelta IS TRUE THEN -abs(l.cantidad) ELSE l.cantidad END AS unidades,
   CASE WHEN l.devuelta IS TRUE THEN -abs(l.importe_neto) ELSE l.importe_neto END AS importe,
   l.precio_unitario,l.descuento_linea
  FROM ${schema}.fm_ventas_lineas l
  WHERE btrim(l.articulo_origen_id::text)=ANY($9::text[])
   AND NOT l.eliminada_logicamente AND coalesce(l.anulada,false)=false
 ), matched_lines AS MATERIALIZED (
  SELECT f.id AS pharmacy_id,l.* FROM candidate_lines l
  JOIN allowed f ON l.code=f.code
  JOIN article_keys k ON k.pharmacy_id=f.id AND k.article_id=l.article_id
  WHERE ($6::text IS NULL OR l.article_id=$6 OR (f.id::text||'|'||l.article_id)=ANY($8::text[]))
 ${headersCTE}
 ), v AS MATERIALIZED (
  SELECT l.pharmacy_id,concat_ws(chr(31),l.sistema_origen,l.documento_id,l.linea_id) AS origen_id,
   h.fecha,l.article_id AS articulo_id,l.unidades,l.importe,l.precio_unitario,l.descuento_linea,
   h.numero_documento AS numero_ticket,h.empleado_id AS vendedor_id,
   h.descuento_global AS descuento_operacion_documento
  FROM matched_lines l ${headerJoin}
 ), filtered AS MATERIALIZED (
  SELECT f.id::text AS "pharmacyId",f.nombre AS "pharmacyName",f.codigo_origen AS "pharmacyCode",
   v.origen_id::text AS "saleId",v.origen_id::text AS "lineId",v.numero_ticket::text AS "ticket",v.fecha AS "at",
   v.articulo_id AS "cn",NULL::text AS "description",v.vendedor_id AS "sellerId",
   v.precio_unitario::float8 AS "pvp",v.unidades::float8 AS "quantity",
   ${ticketGrossSQL}::float8 AS "gross",
   (CASE WHEN v.descuento_linea IS NOT NULL THEN v.descuento_linea ELSE ${ticketSignSQL}*abs(${ticketLineDiscountSQL}) END)::float8 AS "lineDiscount",
   CASE WHEN v.descuento_linea IS NOT NULL THEN 'origen' WHEN ${ticketLineDiscountSQL} IS NOT NULL THEN 'bruto-neto' END AS "discountSource",
   v.importe::float8 AS "net",${ticketDiscountPercentSQL}::float8 AS "discountPercent",
   ${ticketColumns[orderBy]} AS "_sort",f.id AS "_site"
  FROM v JOIN allowed f ON f.id=v.pharmacy_id
  ${filters.length?"WHERE "+filters.join(" AND "):""}
 )
 SELECT p.*,t.total AS "_total" FROM (SELECT count(*)::int AS total FROM filtered) t
 LEFT JOIN LATERAL (SELECT * FROM filtered ORDER BY ${sort} LIMIT $${params.length+1} OFFSET $${params.length+2}) p ON true
 ORDER BY ${sort}`;
 return {text,values:[...params,limit,offset]};
}

async function queryTicketPage(pool,query){
 const db=await pool.connect();
 let discard;
 try{
  await db.query("BEGIN READ ONLY");
  await db.query("SET LOCAL statement_timeout = '75000ms'");
  const result=await db.query({...query,query_timeout:80000});
  await db.query("COMMIT");
  return result;
 }catch(error){
  if(/query read timeout|connection terminated/i.test(String(error?.message||"")))discard=error;
  try{await db.query("ROLLBACK");}catch(e){discard=e;}
  throw error;
 }finally{db.release(discard);}
}
export async function readPromotionTicketDetail(pool,context,options,{queryPage=queryTicketPage}={}){
 const {cns,offset=0,limit=25,includeWarehouses=false,warehouseCatalog=false}=options;
 const warehouseIds=includeWarehouses&&["gestor","administrador","superadministrador"].includes(context.role)?
  (context.warehouses||[]).filter(w=>w.active!==false).map(w=>Number(w.id)).filter(Number.isSafeInteger):[];
 const scope={...context,allowedPharmacyIds:[...new Set([...context.allowedPharmacyIds,...warehouseIds])]};
 const articleKeys=await resolvePromotionArticleKeys(pool,scope,cns);
 const {rows:page}=await queryPage(pool,promotionTicketQuery(scope,options,articleKeys));
 const total=page[0]?._total||0;
 const rows=page.filter(r=>r.pharmacyId!=null).map(({_total,_sort,_site,...row})=>row);
 // Los nombres son un enriquecimiento opcional: nunca perder líneas reales
 // ni devolver cero ventas porque el maestro de vendedores/artículos falle.
 let warning="",named=rows;
 const optional=async(fn,stage)=>{
  try{named=await fn(named);}
  catch(error){
   console.warn("PROMOTION_TICKETS_ENRICHMENT",stage,error.code||error.name);
   warning="Algunos nombres de vendedores o artículos no se han podido completar.";
  }
 };
 await optional(rows=>nameCommercialRows(pool,scope,rows),"seller");
 await optional(rows=>nameTicketArticleRows(pool,scope,rows),"article");
 if(includeWarehouses)await optional(rows=>completeWarehouseTicketNames(pool,scope,rows,{warehouseIds,cns,articleKeys}),"warehouse");
 // La simulación de descuentos del Excel sí exige su ficha verificada.
 const output=warehouseCatalog?await attachWarehouseCatalog(pool,scope,named,{warehouseIds,cns,articleKeys}):named;
 return {rows:output,total,offset,limit,origin:context.client.schema+".fm_ventas_analitica",
  sellerNamesAvailable:named.some(row=>row.sellerName&&row.sellerName!==row.sellerId),...(warning?{warning}:{})};
}
export function setupPromotionTicketDetail(app,pool,{requireTenantModule}){
 app.post("/api/ventas/detalle",...requireTenantModule("promociones"),async(req,res,next)=>{
  const { start, end, cns, farmaciaId, ticket, cn, offset = 0, limit = 25,
    columnFilters = {}, orderBy = "at", orderDir = "desc",
    includeWarehouses = false, warehouseCatalog = false } = req.body || {};
  if (!validDates(start, end) || !validCodes(cns) || !cns.length ||
      cns.length > 1000 || typeof offset !== "number" || !Number.isInteger(offset) ||
      offset < 0 || offset > 50000 || !Number.isInteger(limit) || limit < 1 || limit > 500 ||
      (farmaciaId != null && farmaciaId !== "" && !/^[1-9]\d{0,5}$/.test(String(farmaciaId))) ||
      (ticket != null && (typeof ticket !== "string" || ticket.length > 60)) ||
      (cn != null && cn !== "" && (!/^\d{6}$/.test(cn) || !cns.includes(cn))) ||
      !columnFilters || typeof columnFilters !== "object" || Array.isArray(columnFilters) ||
      Object.keys(columnFilters).length > Object.keys(ticketColumns).length ||
      Object.entries(columnFilters).some(([name,value]) => {
        if(!Object.hasOwn(ticketColumns,name))return true;
        if(Array.isArray(value)){
          if(!["pharmacy","cn"].includes(name) || value.length>1000)return true;
          return value.some(v=>typeof v!=="string"||
            (name==="pharmacy"?!/^[1-9]\d{0,5}$/.test(v):!/^\d{6}$/.test(v)||!cns.includes(v)));
        }
        return typeof value!=="string"||value.length>80;
      }) ||
      !Object.hasOwn(ticketColumns,orderBy) || !["asc","desc"].includes(orderDir) ||
      typeof includeWarehouses!=="boolean" || typeof warehouseCatalog!=="boolean" ||
      (warehouseCatalog&&!includeWarehouses)) {
    return res.status(400).json({ error: "Filtros de ventas inválidos" });
  }
  if(includeWarehouses&&!["gestor","administrador","superadministrador"].includes(req.context.role))
    return res.status(403).json({error:"Sin permiso para exportar ventas del almacén"});

  try{
   const result=await readPromotionTicketDetail(pool,req.context,{start,end,cns,farmaciaId,ticket,cn,offset,limit,
    columnFilters,orderBy,orderDir,includeWarehouses,warehouseCatalog});
   return res.json(result);
  }catch(error){
   const code=String(error?.code||""),message=String(error?.message||"");
   console.warn("PROMOTION_TICKETS_QUERY",code||error.name);
   if(code==="57014"||/statement timeout|query read timeout/i.test(message))
    return res.status(504).json({error:"La extracción de ventas ha tardado demasiado. Reintenta la consulta."});
   if(/^(08|53|57P0)/.test(code)||["55P03","40001","40P01","ECONNRESET","ETIMEDOUT","ECONNREFUSED"].includes(code))
    return res.status(503).json({error:"La base de datos está ocupada. Reintenta la extracción."});
   return next(error);
  }
 });
}
