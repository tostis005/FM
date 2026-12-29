-- Fase 2. Solo tras validar el origen y completar la recarga (ver docs/ventas-pvp.md).
-- Ejecutar en una transacción con la API y los escritores parados.
-- Resolver una sola vez el criterio de exclusión para vistas y consultas de cabecera.
CREATE OR REPLACE VIEW farmetrica.ventas_exclusiones AS
 SELECT c.esquema_datos AS esquema,
   CASE WHEN f.cliente_slug='ampedia' AND f.id=5 AND upper(btrim(f.codigo_origen)) IN ('POL','VAL')
        THEN 'VAL' ELSE upper(btrim(f.codigo_origen)) END AS codigo,
   upper(btrim(m.cliente_erp_id)) AS cliente
 FROM farmetrica.traspasos_salida_mapeos m
 JOIN farmetrica.proveedores_maestro pm ON pm.cliente_slug=m.cliente_slug
   AND pm.codigo_origen=m.proveedor_codigo AND pm.ignorar_informes
 JOIN farmetrica.farmacias f ON f.id=m.farmacia_id AND f.cliente_slug=m.cliente_slug
 JOIN farmetrica.clientes c ON coalesce(to_jsonb(c)->>'demo_origen_slug',c.slug)=m.cliente_slug;

CREATE OR REPLACE FUNCTION farmetrica.activar_vista_pvp(p_esquema text)
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $func$
DECLARE q text;
BEGIN
 IF p_esquema IS NULL OR p_esquema !~ '^[a-z][a-z0-9_]{1,62}$'
  OR NOT EXISTS(SELECT 1 FROM farmetrica.clientes WHERE esquema_datos=p_esquema)
  OR to_regclass(format('%I.fm_ventas_cabeceras',p_esquema)) IS NULL
  OR to_regclass(format('%I.fm_ventas_lineas',p_esquema)) IS NULL
 THEN RAISE EXCEPTION 'Esquema de ventas no autorizado o incompleto'; END IF;
 q:=format('%I',p_esquema);
 -- Vistas, no tablas: nunca eliminar o modificar ventas de Farmatic.
 PERFORM farmetrica.preparar_importes_venta(p_esquema);
 EXECUTE format($view$
 CREATE OR REPLACE VIEW %s.fm_ventas_analitica AS
 SELECT h.farmacia_codigo,
   concat_ws(chr(31),h.sistema_origen,h.documento_id,l.linea_id) AS origen_id,
   h.sistema_origen,h.documento_id,l.linea_id,
   h.fecha,l.articulo_origen_id AS articulo_id,
   CASE WHEN l.devuelta IS TRUE THEN -abs(l.cantidad) ELSE l.cantidad END AS unidades,
   l.precio_unitario,
   coalesce(l.pvp_con_dto,farmetrica.pvp_con_dto(l.cantidad,l.precio_unitario,l.descuento_linea,l.descuento_operacion,l.devuelta)) AS importe,
   h.numero_documento AS numero_ticket,h.empleado_id AS vendedor_id,
   l.descuento_linea,
   h.descuento_global AS descuento_operacion_documento,
   l.coste_historico,h.estado,
   h.total_documento,
   greatest(h.recibido_en,l.recibido_en) AS sincronizado_en,
   CASE WHEN l.devuelta IS TRUE THEN -abs(l.importe_neto) ELSE l.importe_neto END AS neto_farmatic,
   coalesce(l.pvp_sin_dto,farmetrica.pvp_sin_dto(l.cantidad,l.precio_unitario,l.devuelta)) AS pvp_sin_descuento,
   farmetrica.dto_venta(l.descuento_linea,l.descuento_operacion,l.devuelta) AS descuentos,
   l.importe_bruto,l.descuento_operacion,l.tipo_linea_origen,l.importe_neto
 FROM %s.fm_ventas_cabeceras h
 JOIN %s.fm_ventas_lineas l ON l.farmacia_codigo=h.farmacia_codigo
   AND l.sistema_origen=h.sistema_origen AND l.documento_id=h.documento_id
 WHERE h.lineas_completas AND NOT h.eliminado_logicamente
   AND NOT l.eliminada_logicamente AND coalesce(l.anulada,false)=false
   AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')
   AND NOT EXISTS (SELECT FROM farmetrica.ventas_exclusiones e
     WHERE e.esquema=%L AND e.codigo=upper(btrim(h.farmacia_codigo))
       AND e.cliente=upper(nullif(btrim(h.cliente_origen_id),'')))
 $view$,q,q,q,p_esquema);
END $func$;
REVOKE ALL ON FUNCTION farmetrica.activar_vista_pvp(text) FROM PUBLIC;


DO $apply$
DECLARE s text; d record; tab text; incompleto boolean; trigger_name text; predicate text;
BEGIN
 IF to_regnamespace('fm_cierres_antes_pvp') IS NOT NULL THEN
  RAISE NOTICE 'Histórico ya versionado. No se vuelve a invalidar.';
  RETURN;
 END IF;
 CREATE SCHEMA fm_cierres_antes_pvp;
 REVOKE ALL ON SCHEMA fm_cierres_antes_pvp FROM PUBLIC;
 FOR s IN SELECT DISTINCT esquema_datos FROM farmetrica.clientes c
  WHERE coalesce(to_jsonb(c)->>'demo_origen_slug','')=''
  AND to_regclass(format('%I.fm_ventas_lineas',esquema_datos)) IS NOT NULL LOOP
  EXECUTE format('SELECT EXISTS (SELECT FROM %I.fm_ventas_lineas l
    JOIN %I.fm_ventas_cabeceras h USING(farmacia_codigo,sistema_origen,documento_id)
    WHERE h.lineas_completas AND NOT h.eliminado_logicamente AND NOT l.eliminada_logicamente
      AND NOT coalesce(l.anulada,false)
      AND lower(btrim(h.estado)) NOT IN (''anulado'',''anulada'',''cancelado'',''cancelada'',''void'')
      AND (l.precio_unitario IS NULL OR l.importe_neto IS NULL
        OR (lower(l.sistema_origen)=''farmatic'' AND l.importe_bruto IS NULL)
        OR (coalesce(l.descuento_linea,0)<>0 AND l.descuento_linea_tipo IS DISTINCT FROM ''importe'')))',s,s)
    INTO incompleto;
  IF incompleto THEN RAISE EXCEPTION 'Importes incompletos o descuentos sin validar en %',s; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.fm_ventas_cabeceras h
   JOIN %I.fm_ventas_lineas l USING(farmacia_codigo,sistema_origen,documento_id)
   WHERE h.lineas_completas AND NOT h.eliminado_logicamente AND NOT l.eliminada_logicamente
    AND NOT coalesce(l.anulada,false)
    AND lower(btrim(h.estado)) NOT IN (''anulado'',''anulada'',''cancelado'',''cancelada'',''void'')
    AND (coalesce(h.descuento_global,0)<>0 OR coalesce(l.descuento_operacion,0)<>0)
   GROUP BY h.farmacia_codigo,h.sistema_origen,h.documento_id
   HAVING abs(sum(coalesce(l.descuento_operacion,0))-coalesce(h.descuento_global,0))>=0.005)',s,s)
   INTO incompleto;
  IF incompleto THEN RAISE EXCEPTION 'Descuento de operación sin conciliar en %',s; END IF;
  PERFORM farmetrica.activar_vista_pvp(s);
 END LOOP;
 -- SELECT * queda fijado al crear la vista. Ampliar solo enlaces directos de demo.
 FOR d IN SELECT c.esquema_datos dest,o.esquema_datos src FROM farmetrica.clientes c
  JOIN farmetrica.clientes o ON o.slug=to_jsonb(c)->>'demo_origen_slug'
  WHERE c.esquema_datos<>o.esquema_datos LOOP
  FOREACH tab IN ARRAY ARRAY['fm_ventas_lineas','fm_ventas_analitica'] LOOP
   IF EXISTS(SELECT FROM pg_rewrite r JOIN pg_depend dep ON dep.objid=r.oid
    AND dep.classid='pg_rewrite'::regclass AND dep.refclassid='pg_class'::regclass
    WHERE r.ev_class=to_regclass(format('%I.%I',d.dest,tab))
     AND dep.refobjid=to_regclass(format('%I.%I',d.src,tab))) THEN
    EXECUTE format('CREATE OR REPLACE VIEW %I.%I AS SELECT src.* FROM %I.%I src
      CROSS JOIN (SELECT true AS solo_lectura) bloqueo',d.dest,tab,d.src,tab);
   END IF;
  END LOOP;
 END LOOP;
 -- Conservar los cierres originales. El DDL y la copia quedan en la misma
 -- transacción, bajo bloqueo exclusivo. No invalidar compras ni tocar el ERP.
 FOREACH tab IN ARRAY ARRAY['dashboard_consolidados_diarios','dashboard_consolidados_mensuales',
   'dashboard_consolidados_anuales','ventas_panorama_mensual','ventas_panorama_meses_cerrados'] LOOP
  IF to_regclass('farmetrica.'||tab) IS NULL THEN CONTINUE; END IF;
  predicate:=CASE WHEN tab LIKE 'dashboard%' THEN 'fuente=''ventas''' ELSE 'true' END;
  EXECUTE format('LOCK TABLE farmetrica.%I IN ACCESS EXCLUSIVE MODE',tab);
  EXECUTE format('CREATE TABLE fm_cierres_antes_pvp.%I AS SELECT * FROM farmetrica.%I WHERE %s',tab,tab,predicate);
  SELECT tgname INTO trigger_name FROM pg_trigger WHERE tgrelid=to_regclass('farmetrica.'||tab)
    AND tgfoid=to_regprocedure('farmetrica.prevent_report_consolidation_rewrite()') AND tgenabled='O';
  IF trigger_name IS NOT NULL THEN EXECUTE format('ALTER TABLE farmetrica.%I DISABLE TRIGGER %I',tab,trigger_name); END IF;
  EXECUTE format('DELETE FROM farmetrica.%I WHERE %s',tab,predicate);
  IF trigger_name IS NOT NULL THEN EXECUTE format('ALTER TABLE farmetrica.%I ENABLE TRIGGER %I',tab,trigger_name); END IF;
 END LOOP;
 FOREACH tab IN ARRAY ARRAY['ventas_analitica_cache','ventas_analitica_estado'] LOOP
  IF to_regclass('farmetrica.'||tab) IS NOT NULL THEN EXECUTE format('DELETE FROM farmetrica.%I',tab); END IF;
 END LOOP;
END $apply$;
