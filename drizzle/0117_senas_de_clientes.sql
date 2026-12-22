-- 0117 — Señas de clientes: plata que una persona deja ANTES de tener una venta.
--
-- Vive aparte, a nombre del contacto. Al aplicarla a una venta se convierte en un
-- pago (`payment`) de esa venta —lo hace el servidor por `recordPayment`— y queda
-- ligada a él; si no se usa, se devuelve. Sin backfill: nace vacía.
--
-- Sin capacidad nueva: leer `cobranza.ver`, registrar y aplicar
-- `cobranza.registrar`, devolver `cobranza.editar`.
--
-- RLS: nace con `tenant_isolation` (`db:generate` no genera políticas;
-- `tests/unit/rls-cobertura.test.ts`).
--
-- RE-EJECUTABLE (constitución IV): `if not exists` en tabla e índices; las FKs
-- dentro de un `do $$` contra `pg_constraint`; política con `drop ... if exists`.

create table if not exists "customer_deposit" (
	"id" text primary key not null,
	"organization_id" text not null,
	"contact_id" text not null,
	"concept" text,
	"amount" bigint not null,
	"currency" text default 'UYU' not null,
	"paid_at" timestamp not null,
	"method" text not null,
	"bank" text,
	"notes" text,
	"applied_enrollment_id" text,
	"applied_payment_id" text,
	"applied_at" timestamp,
	"refunded_at" timestamp,
	"refund_note" text,
	"refunded_by" text,
	"created_by" text,
	"created_at" timestamp default now() not null,
	constraint "customer_deposit_amount_positive" check ("customer_deposit"."amount" > 0),
	constraint "customer_deposit_one_outcome" check (not ("customer_deposit"."applied_at" is not null and "customer_deposit"."refunded_at" is not null))
);--> statement-breakpoint

do $$
declare
  f record;
begin
  for f in
    select * from (values
      ('customer_deposit', 'customer_deposit_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('customer_deposit', 'customer_deposit_contact_id_contact_id_fk', 'contact_id', 'contact', 'cascade'),
      ('customer_deposit', 'customer_deposit_applied_enrollment_id_enrollment_id_fk', 'applied_enrollment_id', 'enrollment', 'set null'),
      ('customer_deposit', 'customer_deposit_applied_payment_id_payment_id_fk', 'applied_payment_id', 'payment', 'set null'),
      ('customer_deposit', 'customer_deposit_refunded_by_user_id_fk', 'refunded_by', 'user', 'set null'),
      ('customer_deposit', 'customer_deposit_created_by_user_id_fk', 'created_by', 'user', 'set null')
    ) as t(tabla, nombre, columna, referida, accion)
  loop
    if not exists (select 1 from pg_constraint where conname = f.nombre) then
      execute format(
        'alter table %I add constraint %I foreign key (%I) references public.%I("id") on delete %s on update no action',
        f.tabla, f.nombre, f.columna, f.referida, f.accion
      );
    end if;
  end loop;
end $$;--> statement-breakpoint

create index if not exists "customer_deposit_org_contact_idx" on "customer_deposit" using btree ("organization_id","contact_id");--> statement-breakpoint
create index if not exists "customer_deposit_org_available_idx" on "customer_deposit" using btree ("organization_id","paid_at") where "customer_deposit"."applied_at" is null and "customer_deposit"."refunded_at" is null;--> statement-breakpoint

-- RLS, la parte que `db:generate` NO escribe.
alter table "customer_deposit" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "customer_deposit";--> statement-breakpoint
create policy tenant_isolation on "customer_deposit"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));
