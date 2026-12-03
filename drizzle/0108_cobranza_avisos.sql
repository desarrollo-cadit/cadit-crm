-- 0108 — `cobranza.avisos`: recibir en «Para resolver» el aviso de los PAGOS
-- PRÓXIMOS A VENCER (las cuotas de un plan que vencen esta semana).
--
-- Es de Administración, que es quien cobra: la reciben `administracion` y
-- `direccion` (que tiene todas las capacidades), por llave. Ningún otro rol de
-- sistema ni rol propio la trae: el dueño la reparte desde /settings/roles.
-- Solo datos: sin tablas nuevas.
--
-- RE-EJECUTABLE (constitución IV): no repite la capacidad.
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('cobranza.avisos'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('cobranza.avisos'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('cobranza.avisos'),
    "updated_at" = now()
where "key" = 'administracion'
  and not ("capabilities" @> jsonb_build_array('cobranza.avisos'));
