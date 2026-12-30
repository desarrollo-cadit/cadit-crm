-- 0118 — Aviso por correo a Coordinación de las inscripciones que carga comercial.
--
-- `inscripciones.avisar_alta` (sus altas avisan): `ventas`, y `direccion` porque
-- tiene todas (quien recibe el aviso nunca lo dispara).
-- `inscripciones.avisos` (recibir el correo): `direccion` y `coordinacion`.
-- Por llave; el dueño las reparte desde /settings/roles.
--
-- RE-EJECUTABLE (constitución IV).
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('inscripciones.avisar_alta'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('inscripciones.avisar_alta'));--> statement-breakpoint
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('inscripciones.avisar_alta'),
    "updated_at" = now()
where "key" = 'ventas'
  and not ("capabilities" @> jsonb_build_array('inscripciones.avisar_alta'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('inscripciones.avisos'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('inscripciones.avisos'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('inscripciones.avisos'),
    "updated_at" = now()
where "key" = 'coordinacion'
  and not ("capabilities" @> jsonb_build_array('inscripciones.avisos'));--> statement-breakpoint

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'staff_notice_kind_valid'
      and pg_get_constraintdef(oid) not like '%inscripcion_comercial%'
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
                        'nota_de_cobro',
                        'inscripcion_comercial'));
  end if;
end $$;--> statement-breakpoint

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'staff_notice_subject_valid'
      and pg_get_constraintdef(oid) not like '%inscripcion_comercial%'
  ) then
    alter table "staff_notice" drop constraint "staff_notice_subject_valid";
  end if;
  if not exists (select 1 from pg_constraint where conname = 'staff_notice_subject_valid') then
    alter table "staff_notice" add constraint "staff_notice_subject_valid"
      check (("kind" in ('cohorte_confirmada', 'facturacion_t7', 'facturacion_t2',
                    'sin_confirmar_t7', 'sin_confirmar_t2', 'sin_confirmar_inicio',
                    'disciplinas_sin_asignar')
          and "cohort_id" is not null)
        or ("kind" in ('inscripcion_nueva', 'nota_de_cobro', 'inscripcion_comercial') and "enrollment_id" is not null)
        or ("kind" = 'pago_registrado' and "enrollment_id" is not null and "payment_id" is not null)
        or ("kind" = 'morosidad_semanal' and "period_key" is not null)
        or ("kind" in ('interesado_nuevo', 'recordatorio_contacto') and "contact_id" is not null));
  end if;
end $$;
