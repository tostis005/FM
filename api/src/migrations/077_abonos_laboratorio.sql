-- Seguimiento comercial independiente de ventas y contabilidad del ERP.
-- El justificante y la reclamación se guardan en la misma transacción.
CREATE TABLE IF NOT EXISTS farmetrica.abonos_laboratorio (
 cliente_slug text NOT NULL REFERENCES farmetrica.clientes(slug) ON DELETE CASCADE,
 id uuid NOT NULL,
 promocion_id text,
 concepto text NOT NULL CHECK (char_length(btrim(concepto)) BETWEEN 1 AND 250),
 laboratorio_clave text NOT NULL,
 laboratorio_nombre text NOT NULL CHECK (char_length(btrim(laboratorio_nombre)) BETWEEN 1 AND 250),
 periodo_desde date,
 periodo_hasta date,
 importe_centimos integer NOT NULL CHECK (importe_centimos > 0),
 abonado_centimos integer NOT NULL DEFAULT 0 CHECK (abonado_centimos >= 0 AND abonado_centimos <= importe_centimos),
 estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','reclamado','parcial','abonado','rechazado')),
 notas text NOT NULL DEFAULT '',
 archivo_nombre text NOT NULL,
 archivo bytea NOT NULL CHECK (octet_length(archivo) BETWEEN 1 AND 15728640),
 creado_por text NOT NULL,
 actualizado_por text NOT NULL,
 creado_en timestamptz NOT NULL DEFAULT now(),
 actualizado_en timestamptz NOT NULL DEFAULT now(),
 revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY (cliente_slug,id),
 CHECK (periodo_desde IS NULL OR periodo_hasta IS NULL OR periodo_desde <= periodo_hasta),
 CHECK (
  (estado IN ('pendiente','reclamado','rechazado') AND abonado_centimos=0) OR
  (estado='parcial' AND abonado_centimos>0 AND abonado_centimos<importe_centimos) OR
  (estado='abonado' AND abonado_centimos=importe_centimos)
 )
);
CREATE INDEX IF NOT EXISTS abonos_laboratorio_actualizados_idx
 ON farmetrica.abonos_laboratorio(cliente_slug,actualizado_en DESC);
CREATE INDEX IF NOT EXISTS abonos_laboratorio_promocion_idx
 ON farmetrica.abonos_laboratorio(cliente_slug,promocion_id) WHERE promocion_id IS NOT NULL;
