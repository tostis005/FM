// Consultas indexadas que leen cabeceras h y líneas l sin expandir la vista.
const pvpSQL="coalesce(l.pvp_con_dto,farmetrica.pvp_con_dto(l.cantidad,l.precio_unitario,l.descuento_linea,l.descuento_operacion,l.devuelta))";
const netSQL="CASE WHEN l.devuelta IS TRUE THEN -abs(l.importe_neto) ELSE l.importe_neto END";
export let discountedSaleSQL=netSQL;
let prepared=false;
export function configureSalesBasis(active,installed=true){
 prepared=installed;
 discountedSaleSQL=prepared && active?pvpSQL:netSQL;
}
export async function loadSalesBasis(pool){
 const {rows:[state]}=await pool.query(`SELECT
  to_regprocedure('farmetrica.instalar_vista_importes(text)') IS NOT NULL AS installed,
  to_regnamespace('fm_cierres_antes_pvp') IS NOT NULL AND
  to_regprocedure('farmetrica.activar_vista_pvp(text)') IS NOT NULL AS active`);
 configureSalesBasis(state.active,state.installed);
 return state.installed && state.active;
}
export function saleHeaderFilter(schema){
 if(!/^[a-z][a-z0-9_]{1,62}$/.test(schema))throw Error("Esquema de ventas no permitido");
 if(!prepared)return "true";
 return `NOT EXISTS (SELECT FROM farmetrica.ventas_exclusiones e
  WHERE e.esquema='${schema}' AND e.codigo=h.farmacia_codigo
    AND e.cliente=upper(nullif(btrim(h.cliente_origen_id),'')))`;
}
