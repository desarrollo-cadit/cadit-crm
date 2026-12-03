-- 0107 — Objetivo de facturación anual (en USD) y las cotizaciones oficiales
-- que lo hacen posible.
--
-- `fx_rate`: la cotización de un día (unidades de moneda local por 1 USD; UYU del
-- BCU, PYG del BCP), traída por `src/lib/fx` y GUARDADA: una por (organización,
-- moneda, día). `billing_goal`: el objetivo de un año, en centésimos de USD. El
-- avance NO se guarda: se calcula al leer.
--
-- Nace vacío (el objetivo se carga desde Ajustes y las cotizaciones se traen
-- solas). Y la capacidad `objetivos.editar`: Dirección, y los roles PROPIOS que ya
-- configuraban la instancia (`configuracion.editar`); nadie más la trae de fábrica.
--
-- RLS: nacen con `tenant_isolation` (`db:generate` no genera políticas;
-- `tests/unit/rls-cobertura.test.ts`).
--
-- RE-EJECUTABLE (constitución IV): `if not exists` en tablas e índices; las FKs
-- dentro de un `do $$` contra `pg_constraint`; política con `drop ... if exists`;
-- la capacidad no se repite.

create table if not exists "billing_goal" (
	"id" text primary key not null,
	"organization_id" text not null,
	"year" integer not null,
	"amount" bigint not null,
	"updated_by" text,
	"created_at" timestamp default now() not null,
	"updated_at" timestamp default now() not null,
	constraint "billing_goal_year_range" check ("billing_goal"."year" between 2000 and 2100),
	constraint "billing_goal_amount_positive" check ("billing_goal"."amount" > 0)
);--> statement-breakpoint

create table if not exists "fx_rate" (
	"id" text primary key not null,
	"organization_id" text not null,
	"currency" text not null,
	"rate_date" date not null,
	"rate" numeric(18, 6) not null,
	"source" text not null,
	"fetched_at" timestamp default now() not null,
	constraint "fx_rate_positive" check ("fx_rate"."rate" > 0)
);--> statement-breakpoint

do $$
declare
  f record;
begin
  for f in
    select * from (values
      ('billing_goal', 'billing_goal_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('fx_rate', 'fx_rate_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade')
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

create unique index if not exists "billing_goal_org_year_uq" on "billing_goal" using btree ("organization_id","year");--> statement-breakpoint
create unique index if not exists "fx_rate_org_currency_date_uq" on "fx_rate" using btree ("organization_id","currency","rate_date");--> statement-breakpoint
create index if not exists "fx_rate_org_idx" on "fx_rate" using btree ("organization_id");--> statement-breakpoint

-- RLS, la parte que `db:generate` NO escribe.
alter table "billing_goal" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "billing_goal";--> statement-breakpoint
create policy tenant_isolation on "billing_goal"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));--> statement-breakpoint

alter table "fx_rate" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "fx_rate";--> statement-breakpoint
create policy tenant_isolation on "fx_rate"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));--> statement-breakpoint

-- La capacidad `objetivos.editar`: Dirección por llave...
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('objetivos.editar'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('objetivos.editar'));--> statement-breakpoint

-- ...y los roles propios que ya configuraban la instancia, para que nadie pierda nada.
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('objetivos.editar'),
    "updated_at" = now()
where "system" = false
  and "capabilities" @> jsonb_build_array('configuracion.editar')
  and not ("capabilities" @> jsonb_build_array('objetivos.editar'));
