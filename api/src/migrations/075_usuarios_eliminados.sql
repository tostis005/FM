-- Keep the membership key reserved against automatic Workspace enrollment.
ALTER TABLE farmetrica.usuario_clientes
  ADD COLUMN IF NOT EXISTS eliminado boolean NOT NULL DEFAULT false;
