-- Solo CI: comprobar que el alta manual, el vínculo a una campaña y el pago
-- parcial se persisten; ninguna de las filas de prueba queda guardada.
BEGIN;
DO $$
DECLARE
 claim_id uuid := '8c6a4665-1969-47ea-98e9-453a1fabc001';
 linked_id uuid := '8c6a4665-1969-47ea-98e9-453a1fabc002';
BEGIN
 INSERT INTO farmetrica.abonos_laboratorio
 (cliente_slug,id,concepto,laboratorio_clave,laboratorio_nombre,importe_centimos,
  archivo_nombre,archivo,creado_por,actualizado_por)
 VALUES('ampedia',claim_id,'Promo externa','P:1','Laboratorio prueba',12345,'prueba.pdf',
  convert_to('justificante','UTF8'),'ci','ci');
 INSERT INTO farmetrica.abonos_laboratorio
 (cliente_slug,id,promocion_id,concepto,laboratorio_clave,laboratorio_nombre,importe_centimos,
  archivo_nombre,archivo,creado_por,actualizado_por)
 VALUES('ampedia',linked_id,'promocion-ci','Promo del catálogo','P:1','Laboratorio prueba',5000,
  'prueba.xlsx',convert_to('excel','UTF8'),'ci','ci');
 UPDATE farmetrica.abonos_laboratorio SET estado='parcial',abonado_centimos=4500,revision=revision+1
 WHERE cliente_slug='ampedia' AND id=claim_id;
 IF NOT EXISTS(SELECT 1 FROM farmetrica.abonos_laboratorio WHERE cliente_slug='ampedia' AND id=claim_id
   AND estado='parcial' AND importe_centimos-abonado_centimos=7845 AND revision=2
   AND archivo=convert_to('justificante','UTF8') AND promocion_id IS NULL) THEN
  RAISE EXCEPTION 'No se conservan importe, pago parcial y justificante del abono';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM farmetrica.abonos_laboratorio WHERE cliente_slug='ampedia' AND id=linked_id
   AND promocion_id='promocion-ci') THEN
  RAISE EXCEPTION 'No se conserva el origen de la promoción';
 END IF;
 UPDATE farmetrica.abonos_laboratorio SET fecha_envio='2026-12-10',pagos='[{"date":"2026-12-15","method":"cuenta","amountCents":2000},{"date":"2026-12-16","method":"producto","amountCents":2500}]'::jsonb
 WHERE cliente_slug='ampedia' AND id=claim_id;
 IF NOT EXISTS(SELECT 1 FROM farmetrica.abonos_laboratorio WHERE cliente_slug='ampedia' AND id=claim_id
   AND fecha_envio='2026-12-10' AND jsonb_array_length(pagos)=2 AND abonado_centimos=4500) THEN
  RAISE EXCEPTION 'No se conservan fecha y abonos parciales';
 END IF;
 BEGIN
  UPDATE farmetrica.abonos_laboratorio SET estado='abonado' WHERE cliente_slug='ampedia' AND id=claim_id;
  RAISE EXCEPTION 'Se aceptó un estado de abono completo con pago parcial';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  UPDATE farmetrica.abonos_laboratorio SET archivo=''::bytea WHERE cliente_slug='ampedia' AND id=claim_id;
  RAISE EXCEPTION 'Se aceptó un justificante vacío';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
-- Ejecutar sobre una instalación con migración 079. Comprobar que el alta
-- automática es parte de la escritura de la promoción y no depende de la UI.
DO $$
DECLARE
 p text := 'promocion-ci-auto-'||txid_current();
 a uuid;
BEGIN
 INSERT INTO ampedia.fm_promociones(id,documento,creado_por,actualizado_por)
 VALUES(p,jsonb_build_object('id',p,'name','Promoción borrador CI','status','Borrador',
  'laboratory','Laboratorio prueba','laboratoryKey','P:1','start','2026-12-01','end','2026-12-31'),'ci','ci');
 SELECT id INTO a FROM farmetrica.abonos_laboratorio WHERE cliente_slug='ampedia' AND promocion_id=p;
 IF a IS NULL OR NOT EXISTS(SELECT 1 FROM farmetrica.abonos_laboratorio WHERE cliente_slug='ampedia' AND id=a
   AND estado='pendiente' AND importe_centimos IS NULL AND archivo IS NULL AND NOT gestionado) THEN
  RAISE EXCEPTION 'No se crea el abono pendiente automáticamente';
 END IF;
 UPDATE ampedia.fm_promociones SET documento=documento||'{"name":"Promoción actualizada CI"}'::jsonb WHERE id=p;
 IF (SELECT count(*) FROM farmetrica.abonos_laboratorio WHERE cliente_slug='ampedia' AND promocion_id=p)<>1
  OR NOT EXISTS(SELECT 1 FROM farmetrica.abonos_laboratorio WHERE id=a AND concepto='Promoción actualizada CI') THEN
  RAISE EXCEPTION 'La promoción no sincroniza su abono o lo duplica';
 END IF;
 UPDATE farmetrica.abonos_laboratorio SET gestionado=true,importe_centimos=1000,estado='reclamado',
  fecha_envio='2026-12-10',archivo_nombre='envio.pdf',archivo=convert_to('pdf','UTF8') WHERE cliente_slug='ampedia' AND id=a;
 DELETE FROM ampedia.fm_promociones WHERE id=p;
 IF NOT EXISTS(SELECT 1 FROM farmetrica.abonos_laboratorio WHERE id=a AND importe_centimos=1000 AND archivo IS NOT NULL) THEN
  RAISE EXCEPTION 'Se ha perdido un expediente ya gestionado';
 END IF;
END $$;
ROLLBACK;

