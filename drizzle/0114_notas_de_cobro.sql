-- 0114 — Notas de cobranza de una venta, con fecha de promesa opcional.
--
-- Administración deja escrito lo acordado con quien paga («pagará en 2 facturas,
-- una en marzo»). `due_date` es un día de calendario en la zona de la
-- organización y es OPCIONAL: con fecha es una promesa y el día que vence sale un
-- correo (`staff_notice`, tipo `nota_de_cobro`, a quienes tienen
-- `cobranza.avisos`); sin fecha es solo una nota. Sin backfill: nace vacía.
--
-- Capacidad nueva `facturacion.notas` (escribir notas): la reciben `direccion`
-- (que tiene todas) y `administracion`, por llave. Ningún otro rol de sistema ni
-- rol propio la trae: el dueño la reparte desde /settings/roles. Leer las notas
-- sigue siendo `cobranza.ver`.
--
-- RLS: nace con `tenant_isolation` (`db:generate` no genera políticas;
-- `tests/unit/rls-cobertura.test.ts`).
--
-- RE-EJECUTABLE (constitución IV): `if not exists` en tabla e índices; las FKs
-- dentro de un `do $$` contra `pg_constraint`; política con `drop ... if exists`;
-- cada CHECK de `staff_notice` se reemplaza solo si su definición no incluye
-- todavía lo nuevo (mismo patrón que 0101 y 0111); la capacidad no se repite.

create table if not exists "billing_note" (
	"id" text primary key not null,
	"organization_id" text not null,
	"enrollment_id" text not null,
	"author_user_id" text,
	"body" text not null,
	"due_date" date,
	"done_at" timestamp,
	"done_by_user_id" text,
	"created_at" timestamp default now() not null,
	constraint "billing_note_body_len" check (length(trim("billing_note"."body")) between 1 and 1000)
);--> statement-breakpoint

do $$
declare
  f record;
begin
  for f in
    select * from (values
      ('billing_note', 'billing_note_organization_id_organization_id_fk', 'organization_id', 'organization', 'cascade'),
      ('billing_note', 'billing_note_enrollment_id_enrollment_id_fk', 'enrollment_id', 'enrollment', 'cascade'),
      ('billing_note', 'billing_note_author_user_id_user_id_fk', 'author_user_id', 'user', 'set null'),
      ('billing_note', 'billing_note_done_by_user_id_user_id_fk', 'done_by_user_id', 'user', 'set null')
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

create index if not exists "billing_note_org_enrollment_idx" on "billing_note" using btree ("organization_id","enrollment_id");--> statement-breakpoint
create index if not exists "billing_note_org_due_pending_idx" on "billing_note" using btree ("organization_id","due_date") where "billing_note"."due_date" is not null and "billing_note"."done_at" is null;--> statement-breakpoint

-- RLS, la parte que `db:generate` NO escribe.
alter table "billing_note" enable row level security;--> statement-breakpoint
drop policy if exists tenant_isolation on "billing_note";--> statement-breakpoint
create policy tenant_isolation on "billing_note"
  using (organization_id = current_setting('app.current_org', true))
  with check (organization_id = current_setting('app.current_org', true));
--> statement-breakpoint

-- `staff_notice`: un tipo nuevo, `nota_de_cobro`. Cuelga de la venta
-- (`enrollment_id`, como `inscripcion_nueva`); la llave es
-- `nota_de_cobro:<venta>:<id de la nota>:<día>`.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'staff_notice_kind_valid'
      and pg_get_constraintdef(oid) not like '%nota_de_cobro%'
  ) then
    alter table "staff_notice" drop constraint "staff_notice_kind_valid";
  end if;
  if not exists (select 1 from pg_constraint where conname = 'staff_notice_kind_valid') then
    alter table "staff_notice" add constraint "staff_notice_kind_valid"
      check ("kind" in ('cohorte_confirmada', 'facturacion_t7', 'facturacion_t2',
                        'inscripcion_nueva', 'pago_registrado', 'morosidad_semanal',
                        'interesado_nuevo',
                        'sin_confirmar_t7', 'sin_confirmar_t2', 'sin_confirmar_inicio',
                        'recordatorio_contacto',
                        'disciplinas_sin_asignar',
                        'nota_de_cobro'));
  end if;

  if exists (
    select 1 from pg_constraint
    where conname = 'staff_notice_subject_valid'
      and pg_get_constraintdef(oid) not like '%nota_de_cobro%'
  ) then
    alter table "staff_notice" drop constraint "staff_notice_subject_valid";
  end if;
  if not exists (select 1 from pg_constraint where conname = 'staff_notice_subject_valid') then
    alter table "staff_notice" add constraint "staff_notice_subject_valid"
      check (
        ("kind" in ('cohorte_confirmada', 'facturacion_t7', 'facturacion_t2',
                    'sin_confirmar_t7', 'sin_confirmar_t2', 'sin_confirmar_inicio',
                    'disciplinas_sin_asignar')
          and "cohort_id" is not null)
        or ("kind" in ('inscripcion_nueva', 'nota_de_cobro') and "enrollment_id" is not null)
        or ("kind" = 'pago_registrado' and "enrollment_id" is not null and "payment_id" is not null)
        or ("kind" = 'morosidad_semanal' and "period_key" is not null)
        or ("kind" in ('interesado_nuevo', 'recordatorio_contacto') and "contact_id" is not null)
      );
  end if;
end $$;--> statement-breakpoint

-- La capacidad `facturacion.notas`: dirección y administración.
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('facturacion.notas'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('facturacion.notas'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('facturacion.notas'),
    "updated_at" = now()
where "key" = 'administracion'
  and not ("capabilities" @> jsonb_build_array('facturacion.notas'));
