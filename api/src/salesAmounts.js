// Consultas indexadas que leen cabeceras h y líneas l sin expandir la vista.
const pvpSQL="coalesce(l.pvp_con_dto,farmetrica.pvp_con_dto(l.cantidad,l.precio_unitario,l.descuento_linea,l.descuento_operacion,l.devuelta))";
export let discountedSaleSQL=pvpSQL;
export function configureSalesBasis(active){
 discountedSaleSQL=active?pvpSQL:"CASE WHEN l.devuelta IS TRUE THEN -abs(l.importe_neto) ELSE l.importe_neto END";
}
export function saleHeaderFilter(schema){
 if(!/^[a-z][a-z0-9_]{1,62}$/.test(schema))throw Error("Esquema de ventas no permitido");
 return `NOT EXISTS (SELECT FROM farmetrica.ventas_exclusiones e
  WHERE e.esquema='${schema}' AND e.codigo=h.farmacia_codigo
    AND e.cliente=upper(nullif(btrim(h.cliente_origen_id),'')))`;
}
