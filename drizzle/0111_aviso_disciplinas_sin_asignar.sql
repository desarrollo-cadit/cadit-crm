-- 2026-12-15 — Disciplinas: el aviso `disciplinas_sin_asignar` en `staff_notice`.
--
-- A T-7 del inicio de una etapa con ramas, un correo a quienes pueden asignar
-- disciplinas (`disciplinas.asignar`) con las personas que todavía no tienen una.
-- Cuelga de la especialización (`cohort_id`); la llave es
-- `<tipo>:<especialización>:<position>:<día de inicio>`.
--
-- Sin tabla ni columna nueva (RLS: `staff_notice` ya tiene `tenant_isolation`).
-- RE-EJECUTABLE: cada CHECK se reemplaza solo si su definición no incluye todavía
-- lo nuevo (mismo patrón que 0101).
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'staff_notice_kind_valid'
      and pg_get_constraintdef(oid) not like '%disciplinas_sin_asignar%'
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
                        'disciplinas_sin_asignar'));
  end if;

  if exists (
    select 1 from pg_constraint
    where conname = 'staff_notice_subject_valid'
      and pg_get_constraintdef(oid) not like '%disciplinas_sin_asignar%'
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
        or ("kind" = 'inscripcion_nueva' and "enrollment_id" is not null)
        or ("kind" = 'pago_registrado' and "enrollment_id" is not null and "payment_id" is not null)
        or ("kind" = 'morosidad_semanal' and "period_key" is not null)
        or ("kind" in ('interesado_nuevo', 'recordatorio_contacto') and "contact_id" is not null)
      );
  end if;
end $$;
