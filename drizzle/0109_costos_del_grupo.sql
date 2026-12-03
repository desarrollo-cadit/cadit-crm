-- 0109 — COSTOS de un grupo: lo que cuesta dictarlo (el profesor y la factura que
-- nos emitió, el material, la plataforma, el alquiler…), para compararlo con lo
-- cobrado. Y las capacidades `costos.ver` / `costos.editar`.
--
-- La categoría es una lista CERRADA en el código (`src/lib/cohort-costs.ts`) y a
-- propósito sin restricción acá: agregar una categoría no pide migración. «otro»
-- sí exige su detalle (restricción de la base). Todo en centésimos y en la moneda
-- del costo. `paid_on` NULL = todavía por pagar. El profesor es opcional (si se
-- borra, el costo queda con su proveedor en texto).
--
-- Las capacidades: solo Dirección y Administración, por llave. Ningún otro rol de
-- sistema ni rol propio las trae: el dueño las reparte desde /settings/roles. Una
-- sentencia por capacidad y rol (`seed-roles.test.ts` lee una por sentencia).
--
-- RLS: nace con `tenant_isolation` (`db:generate` no genera políticas;
-- `tests/unit/rls-cobertura.test.ts`).
--
-- RE-EJECUTABLE (constitución IV): `if not exists` en tabla e índice; las FKs dentro
-- de un `do $$` contra `pg_constraint`; política con `drop ... if exists`; las
-- capacidades no se repiten.

create table if not exists "cohort_cost" (
	"id" text primary key not null,
	"organization_id" text not null,
	"cohort_id" text not null,
	"category" text not null,
	"teacher_id" text,
	"supplier" text,
	"detail" text,
	"amount" bigint not null,
	"currency" text not null,
	"invoice_number" text,
	"invoice_date" date,
	"paid_on" date,
	"notes" text,
	"created_by" text,
	"created_at" timestamp default now() not null,
	"updated_at" timestamp default now() not null,
	constraint "cohort_cost_amount_positive" check ("cohort_cost"."amount" > 0),
	constraint "cohort_cost_otro_con_detalle" check ("cohort_cost"."category" <> 'otro' or length(trim(coalesce("cohort_cost"."detail", ''))) > 0)
);--> statement-breakpoint

do $$
declare
  f record;
begin
  for f in
    select * from (values
      ('cohort_cost', 'cohort_cost_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('cohort_cost', 'cohort_cost_cohort_id_cohort_id_fk', 'cohort_id', 'cohort', 'cascade'),
      ('cohort_cost', 'cohort_cost_teacher_id_teacher_id_fk', 'teacher_id', 'teacher', 'set null')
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

create index if not exists "cohort_cost_org_cohort_idx" on "cohort_cost" using btree ("organization_id","cohort_id");--> statement-breakpoint

-- RLS, la parte que `db:generate` NO escribe.
alter table "cohort_cost" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "cohort_cost";--> statement-breakpoint
create policy tenant_isolation on "cohort_cost"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('costos.ver'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('costos.ver'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('costos.editar'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('costos.editar'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('costos.ver'),
    "updated_at" = now()
where "key" = 'administracion'
  and not ("capabilities" @> jsonb_build_array('costos.ver'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('costos.editar'),
    "updated_at" = now()
where "key" = 'administracion'
  and not ("capabilities" @> jsonb_build_array('costos.editar'));
