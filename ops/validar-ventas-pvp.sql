-- PostgreSQL. Sustituir ampedia por el esquema de origen que se quiera validar.
-- Desde 080, antes de activar. Se conservan las cabeceras una vez por documento.
WITH tickets AS (
 SELECT h.farmacia_codigo,h.sistema_origen,h.documento_id,h.fecha,h.descuento_global,
   count(*) lineas,count(*)-count(l.importe_bruto) sin_bruto,
   count(*)-count(l.precio_unitario) sin_precio,sum(l.descuento_operacion) operacion,
   sum(l.importe_bruto) bruto,sum(l.importe_neto) neto,
   sum(farmetrica.pvp_sin_dto(l.cantidad,l.precio_unitario,l.devuelta)) pvp_sin,
   sum(farmetrica.pvp_con_dto(l.cantidad,l.precio_unitario,l.descuento_linea,l.descuento_operacion,l.devuelta)) pvp_con
 FROM ampedia.fm_ventas_cabeceras h JOIN ampedia.fm_ventas_lineas l
 USING(farmacia_codigo,sistema_origen,documento_id)
 WHERE h.lineas_completas AND NOT h.eliminado_logicamente AND NOT l.eliminada_logicamente
 AND NOT coalesce(l.anulada,false)
 AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')
 GROUP BY h.farmacia_codigo,h.sistema_origen,h.documento_id
)
SELECT farmacia_codigo,date_trunc('month',fecha)::date mes,sum(lineas) lineas,
 sum(sin_bruto) sin_bruto,sum(sin_precio) sin_precio,
 count(*) FILTER(WHERE abs(coalesce(operacion,0)-coalesce(descuento_global,0))>=0.005) revisar_operacion,
 sum(bruto) bruto,sum(neto) neto,sum(pvp_sin) pvp_sin,sum(pvp_con) pvp_con
FROM tickets GROUP BY 1,2 ORDER BY 1,2;

-- Tras 081. Comprobar también los cierres una vez regenerados.
WITH ventas AS (
 SELECT farmacia_codigo,date_trunc('month',fecha)::date mes,count(*) lineas,
  count(DISTINCT origen_id) claves,sum(unidades) uds,round(sum(importe_bruto),2) bruto,
  round(sum(neto_farmatic),2) neto,round(sum(descuentos),2) dto,
  round(sum(pvp_sin_descuento),2) pvp_sin,round(sum(importe),2) pvp_con
 FROM ampedia.fm_ventas_analitica GROUP BY 1,2
)
SELECT v.*,CASE WHEN v.farmacia_codigo='ABA' AND v.mes=date '2026-01-01'
 THEN (lineas,claves,uds,bruto,neto,dto,pvp_sin,pvp_con)=
 (25067,25067,25056,236524.59,231079.01,5445.58,349943.90,344498.32) END coincide_aba,
 round(m.importe,2) dashboard,round(m.importe,2)-v.pvp_con diferencia,
 round(a.importe,2) panorama
FROM ventas v LEFT JOIN farmetrica.farmacias f ON f.cliente_slug='ampedia'
 AND v.farmacia_codigo=CASE WHEN f.id=5 AND upper(btrim(f.codigo_origen)) IN ('POL','VAL')
 THEN 'VAL' ELSE upper(btrim(f.codigo_origen)) END
LEFT JOIN farmetrica.dashboard_consolidados_mensuales m ON m.cliente_slug=f.cliente_slug
 AND m.farmacia_id=f.id AND m.mes=v.mes AND m.fuente='ventas'
LEFT JOIN (SELECT cliente_slug,farmacia_id,mes,sum(importe) importe
 FROM farmetrica.ventas_panorama_mensual WHERE dimension='articulo' GROUP BY 1,2,3) a
 ON a.cliente_slug=f.cliente_slug AND a.farmacia_id=f.id AND a.mes=v.mes
ORDER BY v.farmacia_codigo,v.mes;
