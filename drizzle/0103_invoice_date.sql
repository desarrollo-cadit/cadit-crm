-- 0103 — Fecha de factura: el día real en que se emitió la factura de una
-- inscripción (distinto de `invoice_recorded_at`, cuándo se cargó).
--
-- Sin backfill: las facturas que ya existen quedan con `invoice_date` NULL =
-- "Sin fecha". No se adivina (y jamás se usa `invoice_recorded_at` como sustituto).
-- `enrollment` ya tiene `tenant_isolation`: una columna nueva no cambia la RLS.
--
-- RE-EJECUTABLE (constitución IV): `if not exists`.

alter table "enrollment" add column if not exists "invoice_date" date;
