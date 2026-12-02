-- 0102 — Nuestras empresas (razones sociales PROPIAS que emiten facturas) y
-- qué empresa emitió la factura de cada inscripción.
--
-- Sin backfill: la tabla nace vacía (se carga desde Ajustes) y las facturas que
-- ya existen quedan con `issuing_company_id` NULL = "Sin asignar". No se
-- adivina quién emitió una factura vieja.
--
-- La razón social es única por organización sin mirar mayúsculas ni espacios
-- sobrantes. Una emisora no se borra (FK `restrict`): se archiva.
--
-- RLS: nace con `tenant_isolation` (`db:generate` no genera políticas;
-- `tests/unit/rls-cobertura.test.ts`).
--
-- RE-EJECUTABLE (constitución IV): `if not exists` en tabla, columna e índices;
-- las FKs dentro de un `do $$` contra `pg_constraint`; política con `drop ... if exists`.

create table if not exists "issuing_company" (
	"id" text primary key not null,
	"organization_id" text not null,
	"legal_name" text not null,
	"country" text not null,
	"tax_id" text,
	"archived_at" timestamp,
	"created_at" timestamp default now() not null,
	"updated_at" timestamp default now() not null,
	constraint "issuing_company_name_present" check (length(trim("issuing_company"."legal_name")) between 1 and 160)
);--> statement-breakpoint

alter table "enrollment" add column if not exists "issuing_company_id" text;--> statement-breakpoint

do $$
declare
  f record;
begin
  for f in
    select * from (values
      ('issuing_company', 'issuing_company_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('enrollment', 'enrollment_issuing_company_id_issuing_company_id_fk', 'issuing_company_id', 'issuing_company', 'restrict')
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

create index if not exists "issuing_company_org_idx" on "issuing_company" using btree ("organization_id");--> statement-breakpoint
create unique index if not exists "issuing_company_org_name_uq" on "issuing_company" using btree ("organization_id",lower(btrim("legal_name")));--> statement-breakpoint

-- RLS, la parte que `db:generate` NO escribe.
alter table "issuing_company" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "issuing_company";--> statement-breakpoint
create policy tenant_isolation on "issuing_company"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));
