-- 2026-12-15 — Bifurcación de una especialización (fase 1): la capacidad
-- `disciplinas.asignar` (asignar a cada alumno su disciplina en una etapa con
-- ramas). Para Dirección y Coordinación, por llave; re-ejecutable. No hay
-- tabla ni columna nueva: una bifurcación son módulos hermanos con la misma
-- `cohort.position`.

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('disciplinas.asignar'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('disciplinas.asignar'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('disciplinas.asignar'),
    "updated_at" = now()
where "key" = 'coordinacion'
  and not ("capabilities" @> jsonb_build_array('disciplinas.asignar'));
