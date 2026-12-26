-- Un expediente nace con la promoción, antes de conocer importe o justificante.
-- Los expedientes existentes (incluidos los pagos históricos) se conservan.
ALTER TABLE farmetrica.abonos_laboratorio
 ALTER COLUMN importe_centimos DROP NOT NULL,
 ALTER COLUMN laboratorio_clave DROP NOT NULL,
 ALTER COLUMN laboratorio_nombre DROP NOT NULL,
 ALTER COLUMN archivo_nombre DROP NOT NULL,
 ALTER COLUMN archivo DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS gestionado boolean NOT NULL DEFAULT true;
ALTER TABLE farmetrica.abonos_laboratorio
 DROP CONSTRAINT IF EXISTS abonos_laboratorio_importe_centimos_check,
 DROP CONSTRAINT IF EXISTS abonos_laboratorio_archivo_coherente;
ALTER TABLE farmetrica.abonos_laboratorio
 ADD CONSTRAINT abonos_laboratorio_importe_centimos_check
 CHECK (importe_centimos IS NULL AND abonado_centimos=0 AND estado NOT IN ('parcial','abonado')
        OR importe_centimos IS NOT NULL AND importe_centimos>0),
 ADD CONSTRAINT abonos_laboratorio_archivo_coherente CHECK (
   (archivo_nombre IS NULL)=(archivo IS NULL));

-- Las importaciones antiguas pueden traer fechas incompletas o incorrectas.
CREATE OR REPLACE FUNCTION farmetrica.fecha_abono_promocion(valor text)
RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
 IF valor IS NULL OR valor !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN NULL; END IF;
 RETURN valor::date;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION farmetrica.sincronizar_abono_promocion(
 cliente text, promocion text, doc jsonb, usuario text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 inicio date := farmetrica.fecha_abono_promocion(doc->>'start');
 fin date := farmetrica.fecha_abono_promocion(COALESCE(NULLIF(doc->>'closedOn',''),doc->>'end'));
 concepto_nuevo text := left(COALESCE(NULLIF(btrim(doc->>'name'),''),promocion),250);
 nombre_lab text := left(COALESCE(NULLIF(btrim(doc->>'laboratory'),''),NULLIF(btrim(doc->>'subtitle'),'')),250);
 clave_lab text := CASE WHEN doc->>'laboratoryKey' ~ '^P:[1-9][0-9]{0,17}$' THEN doc->>'laboratoryKey' END;
BEGIN
 IF fin<inicio THEN fin:=NULL; END IF;
 -- El identificador determinista impide duplicar el expediente con escrituras simultáneas.
 INSERT INTO farmetrica.abonos_laboratorio
 (cliente_slug,id,promocion_id,concepto,laboratorio_clave,laboratorio_nombre,periodo_desde,periodo_hasta,creado_por,actualizado_por,gestionado)
 SELECT cliente,md5(jsonb_build_array(cliente,promocion)::text)::uuid,promocion,concepto_nuevo,
        clave_lab,nombre_lab,inicio,fin,COALESCE(usuario,'sistema'),COALESCE(usuario,'sistema'),false
 WHERE NOT EXISTS (SELECT 1 FROM farmetrica.abonos_laboratorio
                   WHERE cliente_slug=cliente AND promocion_id=promocion)
 ON CONFLICT(cliente_slug,id) DO NOTHING;
 -- Reflejar cambios del catálogo solo en expedientes aún no gestionados.
 UPDATE farmetrica.abonos_laboratorio SET concepto=concepto_nuevo,
  laboratorio_clave=clave_lab,laboratorio_nombre=nombre_lab,periodo_desde=inicio,periodo_hasta=fin,
  actualizado_en=now(),revision=revision+1
 WHERE cliente_slug=cliente AND promocion_id=promocion AND NOT gestionado
  AND estado='pendiente' AND archivo IS NULL AND importe_centimos IS NULL AND notas='' AND fecha_envio IS NULL
  AND (concepto,laboratorio_clave,laboratorio_nombre,periodo_desde,periodo_hasta)
      IS DISTINCT FROM (concepto_nuevo,clave_lab,nombre_lab,inicio,fin);
END $$;

CREATE OR REPLACE FUNCTION farmetrica.abono_desde_promocion()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cliente record;
BEGIN
 FOR cliente IN SELECT slug FROM farmetrica.clientes
  WHERE esquema_datos=TG_TABLE_SCHEMA AND demo_origen_slug IS NULL
 LOOP
  IF TG_OP='DELETE' THEN
   -- Borrar solo expedientes automáticos nunca gestionados; conservar el histórico.
   DELETE FROM farmetrica.abonos_laboratorio WHERE cliente_slug=cliente.slug AND promocion_id=OLD.id
    AND NOT gestionado AND estado='pendiente' AND archivo IS NULL AND importe_centimos IS NULL AND notas='' AND fecha_envio IS NULL;
  ELSE
   PERFORM farmetrica.sincronizar_abono_promocion(cliente.slug,NEW.id,NEW.documento,NEW.actualizado_por);
  END IF;
 END LOOP;
 RETURN NULL;
END $$;

-- Instalar en todos los esquemas existentes y dar de alta las promociones previas.
DO $$
DECLARE c record; p record;
BEGIN
 FOR c IN SELECT slug,esquema_datos FROM farmetrica.clientes WHERE demo_origen_slug IS NULL LOOP
  IF to_regclass(format('%I.fm_promociones',c.esquema_datos)) IS NULL THEN CONTINUE; END IF;
  EXECUTE format('DROP TRIGGER IF EXISTS fm_abono_automatico ON %I.fm_promociones',c.esquema_datos);
  EXECUTE format('CREATE TRIGGER fm_abono_automatico AFTER INSERT OR UPDATE OF documento OR DELETE ON %I.fm_promociones FOR EACH ROW EXECUTE FUNCTION farmetrica.abono_desde_promocion()',c.esquema_datos);
  FOR p IN EXECUTE format('SELECT id,documento,actualizado_por FROM %I.fm_promociones',c.esquema_datos) LOOP
   PERFORM farmetrica.sincronizar_abono_promocion(c.slug,p.id,p.documento,p.actualizado_por);
  END LOOP;
 END LOOP;
END $$;
