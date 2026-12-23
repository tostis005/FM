-- Ampliación aditiva: mantener importes, justificantes y estados históricos.
-- No inferir fechas ni modalidades de cobros anteriores.
ALTER TABLE farmetrica.abonos_laboratorio
 ADD COLUMN IF NOT EXISTS fecha_envio date,
 ADD COLUMN IF NOT EXISTS pagos jsonb NOT NULL DEFAULT '[]'::jsonb;
