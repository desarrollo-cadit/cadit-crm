-- 2026-12-18 — Cobros en otra moneda.
--
-- `payment.amount` / `payment.currency` siguen siendo lo que se ACREDITA, en la
-- moneda de la venta o de la cuota: de ahí salen el saldo, la morosidad y las
-- finanzas, así que nada de eso cambia. Lo nuevo es lo que REALMENTE entró
-- cuando la persona pagó en otra moneda, y la cotización con la que se convirtió.
--
-- La cotización se CONGELA al registrar el pago (constitución 1.12.0): un saldo
-- no cambia porque el banco publique otra cotización mañana.
--
-- Todas nullable y todas juntas o ninguna: NULL = se pagó en la moneda de la
-- venta. Sin tabla nueva (RLS: `payment` ya tiene `tenant_isolation`).
-- RE-EJECUTABLE.

alter table "payment" add column if not exists "received_amount" bigint;--> statement-breakpoint
alter table "payment" add column if not exists "received_currency" text;--> statement-breakpoint
-- Unidades de la moneda recibida por 1 unidad de la acreditada.
alter table "payment" add column if not exists "fx_rate" numeric(18, 8);--> statement-breakpoint
alter table "payment" add column if not exists "fx_rate_date" date;--> statement-breakpoint
-- 'bcu' | 'bcp' | 'bcu+bcp' | 'manual'. Sin CHECK: sumar una fuente no pide migración.
alter table "payment" add column if not exists "fx_source" text;--> statement-breakpoint

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'payment_otra_moneda_completa') then
    alter table "payment" add constraint "payment_otra_moneda_completa" check (
      (
        "received_amount" is null and "received_currency" is null
        and "fx_rate" is null and "fx_rate_date" is null and "fx_source" is null
      ) or (
        "received_amount" > 0 and "received_currency" is not null
        and "received_currency" <> "currency"
        and "fx_rate" > 0 and "fx_source" is not null
      )
    );
  end if;
end $$;
