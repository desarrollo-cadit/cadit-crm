-- La capacidad `cobranza.medio` (corregir el medio y el banco de un cobro):
-- dirección y administración. Re-ejecutable: no duplica la capacidad.
update "role"
set "capabilities" = "capabilities" || jsonb_build_array('cobranza.medio'),
    "updated_at" = now()
where "key" = 'direccion'
  and not ("capabilities" @> jsonb_build_array('cobranza.medio'));--> statement-breakpoint

update "role"
set "capabilities" = "capabilities" || jsonb_build_array('cobranza.medio'),
    "updated_at" = now()
where "key" = 'administracion'
  and not ("capabilities" @> jsonb_build_array('cobranza.medio'));
