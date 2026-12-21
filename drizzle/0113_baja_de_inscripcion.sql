-- 2026-12-21 — Dar de baja una inscripción sin borrar nada.
--
-- `withdrawn_at` NULL = vigente. Con baja, el alumno pierde el acceso al
-- contenido (se lee como acceso vencido) y sale de las listas de cursada; los
-- pagos, facturas, notas y certificados quedan. `withdrawn_debt` guarda qué se
-- decidió con las cuotas pendientes: 'cancelled' (se anularon) o 'kept'
-- (siguen cobrándose). El unique (contact_id, cohort_id) no cambia: volver a
-- anotar es reactivar la misma inscripción.
-- Sin tabla nueva: `enrollment` ya tiene `tenant_isolation` (RLS).
-- RE-EJECUTABLE.

alter table "enrollment" add column if not exists "withdrawn_at" timestamp with time zone;--> statement-breakpoint
alter table "enrollment" add column if not exists "withdrawn_by" text references "user"("id") on delete set null;--> statement-breakpoint
alter table "enrollment" add column if not exists "withdrawn_reason" text;--> statement-breakpoint
alter table "enrollment" add column if not exists "withdrawn_debt" text;--> statement-breakpoint

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'enrollment_baja_completa') then
    alter table "enrollment" add constraint "enrollment_baja_completa" check (
      (
        "withdrawn_at" is null and "withdrawn_by" is null
        and "withdrawn_reason" is null and "withdrawn_debt" is null
      ) or (
        "withdrawn_at" is not null and "withdrawn_reason" is not null
        and "withdrawn_debt" in ('cancelled', 'kept')
      )
    );
  end if;
end $$;--> statement-breakpoint

create index if not exists "enrollment_org_withdrawn_idx" on "enrollment" ("organization_id") where "withdrawn_at" is not null;
