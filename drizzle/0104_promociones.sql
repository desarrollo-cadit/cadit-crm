-- 0104 — Promociones: un descuento con vigencia (días de calendario INCLUSIVOS,
-- en la zona de la organización) sobre el precio de lista de los cursos, con la
-- imagen y el texto del popup de la web, y qué promoción se aplicó a cada
-- inscripción (`enrollment.promotion_id`).
--
-- Sin backfill: las tablas nacen vacías (se cargan desde Configuración) y las
-- inscripciones que ya existen quedan con `promotion_id` NULL = ninguna. La FK
-- de la inscripción es `restrict`: una promoción con ventas se desactiva, no se
-- borra.
--
-- RLS: las dos tablas nacen con `tenant_isolation` (`db:generate` no genera
-- políticas; `tests/unit/rls-cobertura.test.ts`).
--
-- RE-EJECUTABLE (constitución IV): `if not exists` en tablas, columna e
-- índices; los CHECK y las FKs dentro de un `do $$` contra `pg_constraint`;
-- política con `drop ... if exists`.

create table if not exists "promotion" (
	"id" text primary key not null,
	"organization_id" text not null,
	"name" text not null,
	"kind" text not null,
	"discount_pct" integer,
	"discount_amount" bigint,
	"currency" text,
	"scope" text default 'all' not null,
	"category_id" text,
	"start_date" date not null,
	"end_date" date not null,
	"active" boolean default true not null,
	"popup_title" text,
	"cta_url" text,
	"cta_label" text,
	"image_version" bigint,
	"created_at" timestamp default now() not null,
	"updated_at" timestamp default now() not null,
	constraint "promotion_name_present" check (length(trim("promotion"."name")) between 1 and 120),
	constraint "promotion_discount_consistent" check (("promotion"."kind" = 'percent' and "promotion"."discount_pct" between 1 and 99) or ("promotion"."kind" = 'fixed' and "promotion"."discount_amount" > 0 and "promotion"."currency" is not null)),
	constraint "promotion_dates_ordered" check ("promotion"."end_date" >= "promotion"."start_date")
);--> statement-breakpoint

create table if not exists "promotion_course" (
	"organization_id" text not null,
	"promotion_id" text not null,
	"course_id" text not null,
	constraint "promotion_course_promotion_id_course_id_pk" primary key("promotion_id","course_id")
);--> statement-breakpoint

alter table "enrollment" add column if not exists "promotion_id" text;--> statement-breakpoint

do $$
declare
  f record;
begin
  for f in
    select * from (values
      ('promotion', 'promotion_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('promotion', 'promotion_category_id_course_category_id_fk', 'category_id', 'course_category', 'set null'),
      ('promotion_course', 'promotion_course_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('promotion_course', 'promotion_course_promotion_id_promotion_id_fk', 'promotion_id', 'promotion', 'cascade'),
      ('promotion_course', 'promotion_course_course_id_course_id_fk', 'course_id', 'course', 'cascade'),
      ('enrollment', 'enrollment_promotion_id_promotion_id_fk', 'promotion_id', 'promotion', 'restrict')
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

create index if not exists "promotion_org_idx" on "promotion" using btree ("organization_id");--> statement-breakpoint
create index if not exists "promotion_course_org_idx" on "promotion_course" using btree ("organization_id");--> statement-breakpoint

-- RLS, la parte que `db:generate` NO escribe.
alter table "promotion" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "promotion";--> statement-breakpoint
create policy tenant_isolation on "promotion"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));--> statement-breakpoint

alter table "promotion_course" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "promotion_course";--> statement-breakpoint
create policy tenant_isolation on "promotion_course"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));
