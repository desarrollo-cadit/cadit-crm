-- 0116 — Notas de crédito: el documento que anula una factura.
--
-- Anular no borra la historia: la nota guarda el número, la fecha y la emisora de
-- la factura que anuló. Al emitirla, la venta queda sin factura y vuelve a
-- Pendientes de facturar (lo hace el servidor, no esta migración). Sin backfill:
-- nace vacía.
--
-- Sin capacidad nueva: emitir pide `facturacion.editar` y leer `cobranza.ver`.
--
-- RLS: nace con `tenant_isolation` (`db:generate` no genera políticas;
-- `tests/unit/rls-cobertura.test.ts`).
--
-- RE-EJECUTABLE (constitución IV): `if not exists` en tabla e índices; las FKs
-- dentro de un `do $$` contra `pg_constraint`; política con `drop ... if exists`.

create table if not exists "credit_note" (
	"id" text primary key not null,
	"organization_id" text not null,
	"enrollment_id" text not null,
	"number" text not null,
	"issued_on" date not null,
	"reason" text,
	"invoice_number" text not null,
	"invoice_date" date,
	"issuing_company_id" text,
	"created_by" text,
	"created_at" timestamp default now() not null,
	constraint "credit_note_number_len" check (length(trim("credit_note"."number")) between 1 and 120)
);--> statement-breakpoint

do $$
declare
  f record;
begin
  for f in
    select * from (values
      ('credit_note', 'credit_note_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('credit_note', 'credit_note_enrollment_id_enrollment_id_fk', 'enrollment_id', 'enrollment', 'cascade'),
      ('credit_note', 'credit_note_issuing_company_id_issuing_company_id_fk', 'issuing_company_id', 'issuing_company', 'set null'),
      ('credit_note', 'credit_note_created_by_user_id_fk', 'created_by', 'user', 'set null')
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

create index if not exists "credit_note_org_enrollment_idx" on "credit_note" using btree ("organization_id","enrollment_id");--> statement-breakpoint

-- RLS, la parte que `db:generate` NO escribe.
alter table "credit_note" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "credit_note";--> statement-breakpoint
create policy tenant_isolation on "credit_note"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));
