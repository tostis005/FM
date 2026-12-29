// Consultas indexadas que leen cabeceras h y líneas l sin expandir la vista.
export const discountedSaleSQL="coalesce(l.pvp_con_dto,farmetrica.pvp_con_dto(l.cantidad,l.precio_unitario,l.descuento_linea,l.descuento_operacion,l.devuelta))";
export function saleHeaderFilter(schema){
 if(!/^[a-z][a-z0-9_]{1,62}$/.test(schema))throw Error("Esquema de ventas no permitido");
 return `NOT EXISTS (SELECT FROM farmetrica.ventas_exclusiones e
  WHERE e.esquema='${schema}' AND e.codigo=h.farmacia_codigo
    AND e.cliente=upper(nullif(btrim(h.cliente_origen_id),'')))`;
}
