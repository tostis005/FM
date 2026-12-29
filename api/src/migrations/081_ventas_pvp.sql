-- Fase 2. Solo tras validar el origen y completar la recarga (ver docs/ventas-pvp.md).
-- Ejecutar en una transacción con la API y los escritores parados.
CREATE OR REPLACE FUNCTION farmetrica.activar_vista_pvp(p_esquema text)
 RETURNS void LANGUAGE sql SECURITY INVOKER AS $$
 SELECT farmetrica.instalar_vista_importes(p_esquema)
$$;
REVOKE ALL ON FUNCTION farmetrica.activar_vista_pvp(text) FROM PUBLIC;

DO $apply$
DECLARE s text; tab text; incompleto boolean; trigger_name text; predicate text;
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
 FOR s IN SELECT DISTINCT esquema_datos FROM farmetrica.clientes c
  WHERE coalesce(to_jsonb(c)->>'demo_origen_slug','')=''
  AND to_regclass(format('%I.fm_sellout_coverage_v3',esquema_datos)) IS NOT NULL LOOP
  EXECUTE format('DELETE FROM %I.fm_sellout_coverage_v3',s);
 END LOOP;
 FOREACH tab IN ARRAY ARRAY['ventas_analitica_cache','ventas_analitica_estado'] LOOP
  IF to_regclass('farmetrica.'||tab) IS NOT NULL THEN EXECUTE format('DELETE FROM farmetrica.%I',tab); END IF;
 END LOOP;
END $apply$;
