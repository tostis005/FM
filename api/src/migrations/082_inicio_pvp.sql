-- Caché descartable e independiente de los cierres permanentes en neto.
CREATE UNLOGGED TABLE IF NOT EXISTS farmetrica.inicio_pvp_diario (
 cliente text NOT NULL, esquema text NOT NULL, codigo text NOT NULL, dia date NOT NULL,
 datos jsonb NOT NULL, actualizado timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(cliente,esquema,codigo,dia)
);
