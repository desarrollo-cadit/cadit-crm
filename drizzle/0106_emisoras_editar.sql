-- 2026-12-03 — `emisoras.editar`: «Nuestras empresas» con capacidad propia, para
-- poder dársela o quitársela a un rol sin abrir toda la Configuración.
--
-- Nadie pierde nada: hasta hoy la pantalla pedía `configuracion.editar`, así que
-- la reciben Dirección (por llave) y los roles PROPIOS que ya la tenían. Los
-- demás roles de sistema no la traen: el dueño la reparte desde /settings/roles.
-- Re-ejecutable: no repite la capacidad.
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('emisoras.editar'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('emisoras.editar'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('emisoras.editar'),
    "updated_at" = now()
where "system" = false
  and "capabilities" @> jsonb_build_array('configuracion.editar')
  and not ("capabilities" @> jsonb_build_array('emisoras.editar'));
