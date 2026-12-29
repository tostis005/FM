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
   ADD COLUMN IF NOT EXISTS importe_bruto numeric(20,6),
   ADD COLUMN IF NOT EXISTS descuento_operacion numeric(20,6),
   ADD COLUMN IF NOT EXISTS pvp_sin_dto numeric,
   ADD COLUMN IF NOT EXISTS pvp_con_dto numeric',esquema);
 EXECUTE format('CREATE OR REPLACE TRIGGER fm_importes_pvp BEFORE INSERT OR UPDATE OF
    cantidad,precio_unitario,descuento_linea,descuento_operacion,devuelta,pvp_sin_dto,pvp_con_dto
    ON %I.fm_ventas_lineas FOR EACH ROW EXECUTE FUNCTION farmetrica.calcular_pvp_linea()',esquema);
END $$;
REVOKE ALL ON FUNCTION farmetrica.preparar_importes_venta(text) FROM PUBLIC;
DO $$
DECLARE s text;
BEGIN
 FOR s IN SELECT DISTINCT esquema_datos FROM farmetrica.clientes c
  WHERE coalesce(to_jsonb(c)->>'demo_origen_slug','')=''
  AND to_regclass(format('%I.fm_ventas_lineas',esquema_datos)) IS NOT NULL LOOP
  PERFORM farmetrica.preparar_importes_venta(s);
 END LOOP;
END $$;
