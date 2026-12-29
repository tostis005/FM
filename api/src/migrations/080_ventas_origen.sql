-- Fase 1. Aplicar antes del sincronizador. No activa ninguna métrica.
-- Funciones SQL escalares para que PostgreSQL pueda integrarlas en el plan.
CREATE OR REPLACE FUNCTION farmetrica.pvp_sin_dto(uds numeric, precio numeric, dev boolean)
RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT CASE WHEN dev THEN -abs(uds*precio) ELSE uds*precio END
$$;
CREATE OR REPLACE FUNCTION farmetrica.dto_venta(linea numeric, operacion numeric, dev boolean)
RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT CASE WHEN dev THEN -abs(coalesce(linea,0)+coalesce(operacion,0))
             ELSE coalesce(linea,0)+coalesce(operacion,0) END
$$;
CREATE OR REPLACE FUNCTION farmetrica.pvp_con_dto(uds numeric, precio numeric, linea numeric, operacion numeric, dev boolean)
RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT farmetrica.pvp_sin_dto(uds,precio,dev)-farmetrica.dto_venta(linea,operacion,dev)
$$;

-- Precálculo incremental. Añadir columnas nullable evita reescribir toda la tabla bajo
-- bloqueo DDL. El trigger actualiza los importes en la misma transacción de origen.
CREATE OR REPLACE FUNCTION farmetrica.calcular_pvp_linea()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 NEW.pvp_sin_dto:=farmetrica.pvp_sin_dto(NEW.cantidad,NEW.precio_unitario,NEW.devuelta);
 NEW.pvp_con_dto:=farmetrica.pvp_con_dto(NEW.cantidad,NEW.precio_unitario,NEW.descuento_linea,NEW.descuento_operacion,NEW.devuelta);
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION farmetrica.preparar_importes_venta(esquema text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT FROM farmetrica.clientes c WHERE c.esquema_datos=esquema
   AND coalesce(to_jsonb(c)->>'demo_origen_slug','')='') THEN
  RAISE EXCEPTION 'Esquema de origen no autorizado';
 END IF;
 EXECUTE format('ALTER TABLE %I.fm_ventas_lineas
   ADD COLUMN IF NOT EXISTS tipo_linea_origen text,
   ADD COLUMN IF NOT EXISTS importe_bruto numeric(20,6),
   ADD COLUMN IF NOT EXISTS descuento_operacion numeric(20,6),
   ADD COLUMN IF NOT EXISTS pvp_sin_dto numeric,
   ADD COLUMN IF NOT EXISTS pvp_con_dto numeric',esquema);
 EXECUTE format('CREATE OR REPLACE TRIGGER fm_importes_pvp BEFORE INSERT OR UPDATE OF
    cantidad,precio_unitario,descuento_linea,descuento_operacion,devuelta,pvp_sin_dto,pvp_con_dto
    ON %I.fm_ventas_lineas FOR EACH ROW EXECUTE FUNCTION farmetrica.calcular_pvp_linea()',esquema);
END $$;
REVOKE ALL ON FUNCTION farmetrica.preparar_importes_venta(text) FROM PUBLIC;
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

CREATE OR REPLACE FUNCTION farmetrica.instalar_vista_importes(p_esquema text)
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
 -- Mantener el criterio previo mientras existan cierres en neto.

 EXECUTE format($view$
 CREATE OR REPLACE VIEW %s.fm_ventas_analitica AS
 SELECT h.farmacia_codigo,
   concat_ws(chr(31),h.sistema_origen,h.documento_id,l.linea_id) AS origen_id,
   h.sistema_origen,h.documento_id,l.linea_id,
   h.fecha,l.articulo_origen_id AS articulo_id,
   CASE WHEN l.devuelta IS TRUE THEN -abs(l.cantidad) ELSE l.cantidad END AS unidades,
   l.precio_unitario,
   %s AS importe,
   h.numero_documento AS numero_ticket,h.empleado_id AS vendedor_id,
   l.descuento_linea,
   h.descuento_global AS descuento_operacion_documento,
   l.coste_historico,h.estado,
   h.total_documento,
   greatest(h.recibido_en,l.recibido_en) AS sincronizado_en,
   CASE WHEN l.devuelta IS TRUE THEN -abs(l.importe_neto) ELSE l.importe_neto END AS neto_farmatic,
   coalesce(l.pvp_sin_dto,farmetrica.pvp_sin_dto(l.cantidad,l.precio_unitario,l.devuelta)) AS pvp_sin_descuento,
   farmetrica.dto_venta(l.descuento_linea,l.descuento_operacion,l.devuelta) AS descuentos,
   l.importe_bruto,l.descuento_operacion,l.tipo_linea_origen,l.importe_neto,
   CASE WHEN coalesce(h.descuento_global,0)<>0 AND l.descuento_operacion IS NULL
     AND l.importe_bruto IS NULL THEN NULL
    WHEN coalesce(l.descuento_linea,0)<>0 AND l.descuento_linea_tipo IS DISTINCT FROM 'importe' THEN NULL
    ELSE coalesce(l.pvp_con_dto,farmetrica.pvp_con_dto(l.cantidad,l.precio_unitario,l.descuento_linea,l.descuento_operacion,l.devuelta)) END AS pvp_con_descuento
 FROM %s.fm_ventas_cabeceras h
 JOIN %s.fm_ventas_lineas l ON l.farmacia_codigo=h.farmacia_codigo
   AND l.sistema_origen=h.sistema_origen AND l.documento_id=h.documento_id
 WHERE h.lineas_completas AND NOT h.eliminado_logicamente
   AND NOT l.eliminada_logicamente AND coalesce(l.anulada,false)=false
   AND lower(btrim(h.estado)) NOT IN ('anulado','anulada','cancelado','cancelada','void')
   AND NOT EXISTS (SELECT FROM farmetrica.ventas_exclusiones e
     WHERE e.esquema=%L AND e.codigo=upper(btrim(h.farmacia_codigo))
       AND e.cliente=upper(nullif(btrim(h.cliente_origen_id),'')))
 $view$,q,CASE WHEN to_regnamespace('fm_cierres_antes_pvp') IS NULL
 THEN 'CASE WHEN l.devuelta IS TRUE THEN -abs(l.importe_neto) ELSE l.importe_neto END' ELSE 'coalesce(l.pvp_con_dto,farmetrica.pvp_con_dto(l.cantidad,l.precio_unitario,l.descuento_linea,l.descuento_operacion,l.devuelta))' END,q,q,p_esquema);
END $func$;
REVOKE ALL ON FUNCTION farmetrica.instalar_vista_importes(text) FROM PUBLIC;


DO $$
DECLARE s text; d record; tab text;
BEGIN
 FOR s IN SELECT DISTINCT esquema_datos FROM farmetrica.clientes c
  WHERE coalesce(to_jsonb(c)->>'demo_origen_slug','')=''
  AND to_regclass(format('%I.fm_ventas_lineas',esquema_datos)) IS NOT NULL LOOP
  PERFORM farmetrica.instalar_vista_importes(s);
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
END $$;
