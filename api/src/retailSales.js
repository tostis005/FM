// El histórico anterior a vLineaVenta conservaba el descuento global en Venta,
// pero no su reparto. Se calcula ANTES de filtrar por laboratorio, marca o CN.
// Cada tramo redondeado es la diferencia de dos acumulados, de modo que la
// suma de las partes coincide con el descuento pendiente incluso con céntimos.
export function retailLines(schema,sites,from,to,{includeDocument=false,includeSeller=false}={}){
 if(!/^[a-z][a-z0-9_]{1,62}$/.test(schema))throw Error("Esquema de ventas inválido");
 const key="farmacia_codigo,sistema_origen,documento_id";
 const fields="farmacia_codigo,fecha,articulo_id,unidades,neto_farmatic,pvp_sin_descuento,coste_historico"+
  (includeDocument?",sistema_origen,documento_id":"")+(includeSeller?",vendedor_id":"");
 return `(WITH base AS NOT MATERIALIZED (
   SELECT v.* FROM "${schema}".fm_ventas_analitica v
   WHERE farmacia_codigo=ANY(${sites}::text[]) AND fecha>=${from}::date
     AND fecha<${to}::date+interval '1 day'
 ), ticket AS (
   SELECT v.*,h.descuento_global_tipo,
    v.descuento_operacion IS NULL AND v.importe_bruto IS NULL AS pendiente,
    v.pvp_sin_descuento-v.descuentos AS base_linea
   FROM base v JOIN "${schema}".fm_ventas_cabeceras h USING (${key})
   WHERE v.descuento_operacion_documento<>0
 ), pesos AS (
   SELECT *,CASE WHEN pendiente THEN abs(base_linea) ELSE 0 END AS peso,
    descuento_operacion_documento-sum(coalesce(descuento_operacion,0)) OVER doc AS resto,
    count(*) FILTER(WHERE pendiente) OVER doc AS faltan
   FROM ticket WINDOW doc AS (PARTITION BY ${key})
 ), reparto AS (
   SELECT *,sum(peso) OVER doc AS total_peso,
    sum(peso) OVER (doc ORDER BY linea_id ROWS UNBOUNDED PRECEDING) AS acumulado,
    row_number() OVER (doc ORDER BY pendiente DESC,linea_id) AS posicion
   FROM pesos WINDOW doc AS (PARTITION BY ${key})
 )
 SELECT ${fields},pvp_con_descuento AS venta,false AS prorrateada
 FROM base WHERE coalesce(descuento_operacion_documento,0)=0
 UNION ALL
 SELECT ${fields},CASE
   WHEN NOT pendiente THEN pvp_con_descuento
   WHEN descuento_global_tipo IS DISTINCT FROM 'importe' THEN NULL
   WHEN total_peso=0 THEN base_linea-CASE WHEN posicion=1 THEN resto ELSE 0 END
   ELSE base_linea-(round(resto*acumulado/total_peso,6)-round(resto*(acumulado-peso)/total_peso,6))
 END AS venta,pendiente AND faltan>1 AND resto<>0 AS prorrateada
 FROM reparto)`;
}
