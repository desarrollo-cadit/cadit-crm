# CadIT CRM — Guía para Claude

CadIT es un CRM de WhatsApp open source (MIT), self-hosted, con agente de IA y
Laboratorio de auto-evaluación. Una instancia = un negocio. Este archivo guía a
Claude Code (u otro asistente) para operar y **modificar** este repositorio —
el caso típico: una agencia adaptando CadIT para un cliente.

## Stack

**Next.js 15 (App Router) + React 19** en monolito · TypeScript estricto
(`strict` + `noUncheckedIndexedAccess`) · Tailwind CSS (**tema Atlas, claro y
oscuro**, acento sobreescribible por white-label) · **PostgreSQL + Drizzle ORM**
(migraciones versionadas en
`drizzle/`, aplicadas al ARRANCAR el contenedor) · **Better Auth** + plugin
organization · **Zod** en todo input externo · nanoid con prefijos (`ct_`,
`cv_`, `msg_`…) · pnpm · Vitest (unit) + guiones E2E en `tests/e2e/`
conducidos con Playwright · Docker multi-stage (standalone, healthcheck
`/api/health`) · deploy en Coolify (Ruta A) o docker compose + Caddy (Ruta B).

Tiempo real por **SSE** (`/api/events`): heartbeat `: ping` ~25s, headers
anti-buffering, catch-up por refetch con `since=`. Sin WebSockets, sin colas
externas: el trabajo en segundo plano (agente, Laboratorio) es in-process.

## Mapa del código (fronteras de modificación)

| Quieres cambiar… | Toca… |
|---|---|
| El cerebro/proveedor LLM | `src/lib/ai/` (adaptador OpenRouter-compatible, `chatJson<T>`) |
| El comportamiento/prompt del agente | `src/server/ai/prompts.ts` |
| Las acciones que puede tomar el agente | `src/server/ai/actions.ts` + ejecución en `src/server/ai/pipeline.ts` |
| Las personas o el juez del Laboratorio | `src/server/lab/personas.ts` · `src/server/lab/judge.ts` |
| El canal WhatsApp (Graph API) | `src/lib/meta/` (cliente único) + `src/server/whatsapp/` |
| Cobranza (cuotas, pagos, morosidad) | `src/server/billing.ts` + `/api/enrollments/[id]/{installments,payments}` |
| **Montos** (DV-008 revisada 2026-10-21: `bigint` en CENTÉSIMOS, ×100 en toda moneda; la API interna también viaja en centésimos) | `src/lib/money.ts` (único formateo `formatAmount`/`formatMinorNumber`, símbolos, `splitMinor`, `minorFromDb` para `sum()` que postgres-js devuelve como texto, `minorToCsv`) + `src/lib/money-input.ts` / `MoneyInput` (coma decimal, emite centésimos) + `src/lib/money-schema.ts` (Zod). Excepción: `/api/public/talleres` manda `price` en unidades MAYORES |
| **Facturación** (número de factura y de recibo, pendientes de facturar) | `src/lib/facturacion-regla.ts` (`pendienteDeFacturar`, la MISMA regla del aviso T-7/T-2 de 039) + `src/lib/facturacion.ts` (vista, filtros, totales por moneda, CSV) + `src/server/facturacion.ts` + `/facturacion` + `/api/facturacion` (`cobranza.ver`) + `PATCH /api/enrollments/[id]/invoice` y `PATCH /api/payments/[id]/receipt` (`facturacion.editar`: solo documentos, nunca montos). **Empresa emisora** (2026-12-02: «Nuestras empresas» = razones sociales PROPIAS que emiten facturas, otra lista que `company`; tabla `issuing_company`, migración 0102, `enrollment.issuing_company_id`, NULL = «Sin asignar», nunca se borran —se archivan—; con número de factura la emisora es OBLIGATORIA, 422 `emisora_requerida`/`emisora_invalida`/`emisora_archivada`, y borrar el número la borra; el recibo NO tiene campo: toma la de la factura de su inscripción, derivada al leer): regla pura `reglaDeEmisora` en `src/lib/emisoras.ts` + `resolverEmisoraDeFactura` en `src/server/facturacion.ts` (la usan `registrarFactura`, `createEnrollment` y `updateEnrollmentCommercial`: TODA escritura de `invoiceNumber` pasa por ahí) + `src/server/issuing-companies.ts` + `/api/settings/issuing-companies{,/[id]}` (`emisoras.editar`, capacidad PROPIA desde 2026-12-03, migración 0106: Dirección de fábrica y el dueño la reparte por rol; ya no cuelga de `configuracion.editar`) + `GET /api/issuing-companies` (`inscripciones.editar`; en Facturación la lista viaja en `GET /api/facturacion`, `cobranza.ver`) + `/settings/empresas-emisoras`; filtro, totales por emisora y moneda (`totalesPorEmisora`) y CSV en `src/lib/facturacion.ts`; el aviso de factura repetida compara dentro de la misma emisora. **Fecha de factura** (`enrollment.invoice_date`, `date` como texto AAAA-MM-DD, migración 0103, `src/lib/fecha-factura.ts`: el día real de emisión, NO `invoiceRecordedAt`; mismas reglas que la emisora —obligatoria con número, 422 `fecha_factura_requerida`/`fecha_factura_invalida` (no futura, día real), borrar el número la borra, facturas viejas «Sin fecha» sin backfill y fechables sin tocar el número— y viaja en las mismas rutas, formularios, roster y unificación de contactos; filtro por rango y CSV). Una venta de **monto 0 no es pendiente de facturar**: la regla única `pendienteDeFacturar` (`src/lib/facturacion-regla.ts`, con `montoDeLaVenta`: una cubierta sigue al titular; NULL sigue siendo pendiente) la saca de la pantalla, el aviso T-7/T-2 y Tareas de Hoy; si ya tiene factura se sigue viendo como facturada. No viaja a los portales |
| **Venta de empresa** (2026-11-06: una empresa que paga un TOTAL por varios alumnos del mismo grupo se gestiona UNA vez. Una inscripción —la TITULAR— lleva el monto, las cuotas y los pagos; las demás quedan CUBIERTAS con `enrollment.billing_enrollment_id` apuntando a ella, sin monto, cuotas ni pagos propios: `recordPayment`, `generateInstallmentPlan` y el monto de `updateEnrollmentCommercial` las rechazan con 422 `cubierta_por_empresa`. Como todas son del mismo grupo y curso, finanzas, morosidad y reportes por curso siguen sumando bien. Pasar un grupo a venta única exige que ninguna tenga cuotas ni pagos; si la titular se da de baja, `reasignarTitular` mueve la venta —monto, cuotas y pagos— a otra del grupo. Seguimiento de pagos desde Facturación: `cobranza.registrar` carga plan y pagos —con `payment.bank`— sin anular ni corregir, que sigue siendo `cobranza.editar`) | `src/lib/venta-empresa.ts` (puro: titular, quién puede quedar cubierta, `estaCubierta`) + `src/server/venta-empresa.ts` (`pasarAVentaUnica`, `cubrirConVenta`, `soltarDeVenta`, `reasignarTitular`, `ventaDeEmpresaEnGrupo`) + `sumarAVentaDeEmpresa` en `createEnrollment` + `GET/POST /api/cohorts/[id]/company-sale` y `POST /api/enrollments/[id]/company-sale` (`cobranza.registrar`) + `resumenDeCobro`, `agruparPorEmpresa` y `VentaDeEmpresaDeFila` en `src/lib/facturacion.ts` + `PATCH /api/facturacion/empresa` (una factura para todos los alumnos de la empresa en el grupo, `facturacion.editar`) + `src/components/facturacion/facturacion-client.tsx` + `BillingPanel` (el mismo panel de cuotas y pagos, con `puedeRegistrar` / `puedeCorregir`). Migraciones 0099 y 0100 |
| Clases y asistencia | `src/server/attendance.ts` + `/api/cohorts/[id]/attendance` |
| **El % de asistencia** (solo clases DICTADAS, `classHasEnded`; la marca cuenta siempre; sin marca, lo anterior a la inscripción no cuenta) y la planilla compacta (Todos presentes, menú por clase) | `src/lib/attendance-percentage.ts` (`attendancePercentage`, `estadoDeClase`; ÚNICA regla, la usan planilla, legajo, portal, recorrido, escolaridad, empresa y aprobación) + `src/lib/attendance-grid.ts` + `src/components/cohorts/attendance-client.tsx` + `PATCH /api/class-sessions/[id]` con `onlyUnmarked` |
| **Quién puede qué** (2026-11-04: Licencias, Cursos offline y Talleres tienen capacidad propia —`licencias.ver`, `cursosoffline.ver`, `talleres.ver`, migración 0092—; Administración conserva `academico.ver` para leer la cobranza y NO las recibe; `tests/unit/pantallas-sin-academico-ver.test.ts` lo fija) | `src/lib/capabilities.ts` (lista CERRADA) + `src/server/roles.ts` + `/settings/roles` |
| Clases, cronograma y calendario | `src/server/classes.ts` + `/api/cohorts/[id]/{classes,schedule}` + `/api/calendar` |
| **Calendario por profesor** (filtro `?profesor=`, carga semanal sin dinero) | `src/lib/teacher-load.ts` (puro: profesor efectivo = suplencia ∪ cohorte, filtro, horas) + `listCalendarClasses(…, teacherIds)` / `listCalendarTeachers` en `src/server/classes.ts` + `/api/calendar?teacherIds=` + `src/components/calendar/calendar-client.tsx` |
| Horarios con zona horaria | `src/lib/schedule-time.ts` — **el único lugar** que compone fechas de clase |
| **Recesos** (días sin clase: un RANGO, un día de UN año o un FERIADO ANUAL —`recess.recurring`, migración 0096: un solo día que vale cada año desde el de su fecha, y un 29/02 cae el 28/02 en los años no bisiestos—; TODO lo que pregunta si un día es receso pasa por `recesoCubreDia`/`fechaEnReceso`, y el calendario recibe los anuales ya expandidos por `recesosDelRango`), borrar clases y **suspender una clase + su clase de reemplazo** (2026-11-04: suspender crea SOLA el reemplazo —`reemplazarClaseSuspendida`, `PATCH /api/class-sessions/[id]` con `autoReplacement`, default sí y solo con `academico.editar`—: el próximo día de cursada después de la última clase vigente, sin recesos ni feriados —`proximoDiaDeClase`—; si pasa el fin, el fin se estira y la entrega final se CORRE los mismos días sin pedir confirmación, y `avisoDeExtension` lo dice en pantalla; las suspendidas de ANTES, o cuyo reemplazo automático no se creó, se reponen con la SUGERENCIA primero —`ReemplazoConSugerencia`: «Aceptar sugerencia» o «Elegir otra fecha», que abre el formulario de siempre— o todas juntas con «Crear reemplazos» en la pestaña Clases (`CrearReemplazos`: sugerencias EN FILA con `sugerirReemplazos`, cada fila acepta / cambia día / ignora, el efecto en el fin y la entrega se muestra una vez con `efectoDeLote`; `GET/POST /api/cohorts/[id]/replacements`, `academico.editar`, todo o nada: `crearReemplazosEnLote` VALIDA todas las filas con `validarReprogramacionDeClase` antes de escribir con `escribirReprogramacion` —los dos pasos de `reprogramarClase`—, 409 `en_receso` con `rows` por fila hasta confirmar); una clase viva cambia de fecha con `moverClase` / `POST /api/class-sessions/[id]/move` —`academico.editar`, 409 si está suspendida o tiene asistencia/grabación—, con la misma extensión; en pantalla "suspendida" = `canceled_at` en la base; suspender es `asistencia.editar` por `PATCH /api/class-sessions/[id]`; el reemplazo es `academico.editar` y pasa SOLO por `reprogramarClase`; si cae después del fin del grupo, el fin se extiende en la misma transacción y, con entrega final, se elige no cambiarla / correrla los mismos días / otra fecha —409 `reemplazo_despues_del_fin` sin confirmar, 422 `opcion_de_entrega_requerida`, 422 `entrega_final_antes_del_fin`—) | `src/lib/recess.ts` (puro) + `src/lib/clase-de-reemplazo.ts` (`efectoDelReemplazo`, `planDeReemplazo`, `proximoDiaDeClase`, `avisoDeExtension`, `sugerirReemplazos`, `efectoDeLote`; puro) + `src/server/recesses.ts` + `src/server/class-changes.ts` + `/api/recesses` + `/settings/recesos` + `/api/class-sessions/[id]/reschedule` + `src/components/cohorts/suspender-clase.tsx` (diálogo compartido por Asistencia y Clases; `MoverClase` = «Cambiar fecha») + `src/components/cohorts/crear-reemplazos.tsx` + `src/components/academic/recess-manager.tsx` (rango / día / feriado anual) |
| **Inscripción automática a módulos** (especializaciones) | `src/lib/module-auto-enroll.ts` (puro) + `src/server/module-enrollment.ts` + `/api/cohorts/[id]/modules/enrollments` (vista previa + regularización) + `/api/enrollments/[id]/module` (sacar de un módulo) |
| **Disciplinas (bifurcación de una especialización)** (2026-12-15: una etapa con ramas son módulos hermanos con la MISMA `cohort.position`, sin columna nueva; cada alumno cursa UNA rama, la asigna una persona con `disciplinas.asignar` —Dirección y Coordinación, migración 0110— y ninguna rama inscribe a nadie sola. Quien no tiene rama está «sin disciplina»: su etapa NO está aprobada por omisión, deja el programa `pendiente`, sin certificado general —`programApprovalState(estados, etapasSinCursar)` y `programaConfirmado(confirmados, etapasSinCursar)`; con 0 el resultado no cambia—. Un programa sin posiciones compartidas no cambia en nada. El número de etapa («Módulo 2») sale SIEMPRE de `modulosConOrdinal`, nunca de contar sobre la lista de la persona. **Mover** de una rama a otra borra la hija vieja solo sin historia —409 `modulo_con_historia`, la misma guarda de «Sacar del módulo»—; el lote es todo o nada. **Aviso a T-7** del inicio más temprano de las ramas con gente sin asignar, UNA vez por especialización, etapa y fecha de inicio, a quienes tienen `disciplinas.asignar`, por la periódica `STAFF_NOTICES_INTERVAL_MIN`; sin nadie sin disciplina no sale) | `src/lib/program-order.ts` (`etapasDelPrograma`, `bifurcacionesDelPrograma`, `modulosConOrdinal`, `planDeReorden`: reordenar mueve la etapa entera) + `src/lib/disciplinas.ts` (puro: `etapasSinCursar`, `planDeAsignacion`, cuerpos Zod) + `src/lib/module-auto-enroll.ts` (`sinRama`; las ramas fuera de «sin inscribir») + `src/server/disciplinas.ts` (`asignarDisciplinas` en lote, `asignarDisciplina`, `vistaDeDisciplinas`, `etapasSinCursarPorMadre` —la lectura en lote que usan grading, program-staff, legajo, portal del alumno, recorrido comercial, resultados confirmados, certificados y escolaridad—, `ordinalesDeProgramas`) + `PUT /api/enrollments/[id]/discipline` y `POST /api/cohorts/[id]/disciplinas` (`disciplinas.asignar`) + `GET /api/cohorts/[id]/disciplinas` (`academico.ver`) + `src/components/cohorts/disciplinas-panel.tsx` (en la pestaña Recorrido, con el aviso «N alumnos sin disciplina») + `src/lib/avisos-disciplinas.ts` y `src/server/avisos-disciplinas.ts` (tipo `disciplinas_sin_asignar` en `staff_notice`, migración 0111). Tests: `disciplinas{,-guard}`, `avisos-disciplinas`, `migracion-disciplinas{,-aviso}`, `bifurcacion-de-modulos` |
| **Dividir un módulo en curso en disciplinas** (2026-12-15, fase 3: herramienta de operación, retroactiva, para partir UN módulo ya cursándose en N ramas; la PRIMERA rama del pedido ES la cohorte original —conserva id, clases con grabación, material, avisos, costos y la asistencia de los suyos— y se renombra y cambia de curso; cada otra rama nace como cohorte nueva bajo la misma especialización y `position`, con la fila de la original copiada —fechas, horario, aula, enlace de reunión—, una COPIA de cada clase —mismo número, fecha, tema y estado; sin grabación, sin suplente—, las inscripciones de sus alumnos RE-APUNTADAS (mismo id y madre) y su asistencia MOVIDA a la clase copiada del mismo número, no copiada. Cursos nuevos solo por `createCourse` (kind `modulo`); evaluaciones solo por `copyAssessments` y solo si la original tiene; profesor opcional por rama. **Se rehúsa** con 409/422 en vez de dejar huérfanos: ya bifurcado, evaluaciones con notas/entregas/correcciones de alguien que se muda, certificados emitidos, exclusiones, accesos offline del grupo, alumno activo sin rama o en dos. `dryRun` es TRUE por defecto en la ruta y el CLI; la ejecución es todo o nada —LANZA ante cualquier falla— y deja `auditoria` en la respuesta y un log) | `src/lib/dividir-modulo.ts` (puro: `planDeDivision`, validaciones, cuerpo Zod) + `src/server/dividir-modulo.ts` (`dividirModuloEnDisciplinas`, `leerModuloADividir`) + `POST /api/cohorts/[id]/split-disciplines` (`disciplinas.asignar`, `dryRun` explícito `false` para ejecutar) + `scripts/dividir-modulo.ts` (`pnpm dividir-modulo -- <módulo> <spec.json> [--apply]`, con el DATABASE_URL del entorno). Tests: `dividir-modulo{,-servidor}` |
| La pestaña Alumnos de un módulo | `src/server/module-roster.ts` + `src/components/cohorts/module-roster-client.tsx` |
| Licencias (varias por inscripción, una por programa) | `src/server/licenses.ts` + `src/lib/license-rules.ts` + `src/components/enrollments/license-list.tsx`. **Asignar/quitar** (por alumno, del grupo, correo de la licencia, Desasignar en `/licencias`) es `licencias.gestionar` (Soporte y Dirección, migración 0076); Coordinación las ve sin controles. El catálogo sigue en `academico.editar`; las sincronizaciones automáticas no piden capacidad propia |
| Material y avisos | `src/server/resources.ts` + `/api/resources` + `/api/cohorts/[id]/announcements` |
| Legajo del alumno | `src/server/student-record.ts` + `/contacts/[id]/legajo` |
| Reporte por empresa (pantalla y CSV; resultado y asistencia con las MISMAS funciones que la constancia) | `src/server/company-report.ts` (`filaDeReporte`, puro) + `/empresas` |
| **Constancia para una empresa** (carta en PDF: General o un grupo, a una fecha de corte; inscripciones FACTURADAS a la empresa —`enrollment.company_id`, nunca `contact.company_id`—, sin talleres ni etapa perdida, las hijas de una especialización facturada; asistencia con la regla única, "X de Y clases (Z%)" y días de falta; días sin clase = canceladas + recesos; resultado con `resultadoDeCursada`: En curso / Aprobado-Reprobado SOLO confirmado por el profesor / Resultado pendiente; avisos solo para el staff: personas sin facturar, clases sin lista, sin marca) | `src/lib/resultado-de-cursada.ts` (la regla del resultado, compartida con la pantalla y el CSV) + `src/lib/constancia-empresa.ts` (armado puro, `relojDeCorte`, `diasSinClase`, `avisosDeGrupo`, config) + `src/lib/constancia-empresa-pdf.ts` (Poppins, pie repetido) + `src/server/constancia-empresa.ts` + `GET /api/companies/[id]/constancia{,/preview}` (`contactos.ver`) + `src/components/companies/company-constancia.tsx`; firma, ciudad y pie en `organization.metadata.constancias` (sin migración) por `/api/settings/constancias` (`configuracion.editar`) + `src/components/settings/constancia-settings.tsx` en `/settings/branding` |
| **Empresas y sus datos de facturación** (RUT, dirección fiscal, contacto, contado/crédito) | `src/lib/company.ts` (puro: Zod, RUT por país, normalización) + `src/server/companies.ts` (alta/edición, 409 `rut_duplicado`) + `/api/companies` (GET `contactos.ver`, POST `empresas.editar`) + `/api/companies/[id]` (PATCH `empresas.editar`) + `src/components/companies/` |
| **Rol Ventas** (todo lo académico en lectura, sin plata) | `SYSTEM_ROLES` en `src/lib/capabilities.ts` + migración 0061; lo que puede llamar y que no viaje plata lo fija `tests/unit/rol-ventas.test.ts`. Escribir en el seguimiento de una inscripción (mover leads, checklist, correos) es `inscripciones.seguimiento`, NO `inscripciones.ver` |
| **Cuenta del panel de un vendedor** | `darCuentaAVendedor()` en `src/server/sellers.ts` (pasa por `addTeamMember`, rol `ventas`) + `/api/sellers/[id]/account` + `src/components/settings/sellers-client.tsx` |
| Costo por hora de los profesores (plata) | `puedeVerCostoDocente()` en `src/server/teachers.ts`: viaja solo con `academico.editar` o `cobranza.ver` |
| **Avisos push del portal del alumno** (constitución 1.10.0, OPCIONAL: sin claves VAPID queda apagado; el aviso es mínimo —título, frase, destino en la app—, jamás notas ni montos; un fallo del envío NUNCA deshace la acción de negocio) | `src/lib/push/` (adaptador ÚNICO: `index.ts` envía con `web-push`, nunca lanza; `payload.ts` y `client-keys.ts` puros; `vapid.ts`; `dev.ts`) + tabla `push_subscription` (0097, claves cifradas, `disabled_at` ante 404/410) + `src/server/push/subscriptions.ts` (`registrarSuscripcion` idempotente por endpoint, `enviarAUsuario`) + `/api/portal/me/push/{config,subscribe}` (cuenta: no vence) + `public/sw.js` (`push` y `notificationclick`) + `src/components/portal/push-toggle.tsx`. **Disparadores reales** (`src/lib/push/notices.ts` puro: llaves, texto mínimo, ventana; `src/server/push/notices.ts`): *corrección publicada* (`publicarCorreccion`, MISMO selector que el correo) y *prórroga decidida* (`decidirPedido`), ambos con `onAfterCommit`, y *clase por empezar* (periódica `PUSH_CLASS_REMINDER_INTERVAL_MIN`, default 0; `PUSH_CLASS_REMINDER_LEAD_MIN`, default 60; saltea archivados, etapa perdida, contactos de prueba y acceso vencido). Idempotencia en `push_notice.dedup_key` (0098), reclamada ANTES de mandar: a lo sumo una vez, sin reintentos; el HTTP al servicio de push va FUERA de toda transacción (cargar → mandar → registrar); sin dispositivos o sin claves no se reclama nada; nunca lanza. `pnpm push:test` manda un ejemplo desde la PC (solo local). **Solo local / túnel**: `PUSH_DEV_TOOLS=true` Y `APP_BASE_URL` localhost o `*.trycloudflare.com` (`pushDevToolsEnabled`) habilitan `/api/portal/me/push/dev-test` y las claves auto-generadas en `.dev-vapid.json`; en un dominio real son 404 aunque la bandera quede. `tests/unit/push-adapter-guard.test.ts` fija el adaptador único |
| **Acceso al portal** (alumnos y profesores) | `src/server/access.ts` + `src/lib/auth/portal.ts` |
| **El portal del profesor** | `src/lib/portal-api.ts` + `src/server/teacher-portal.ts` + `/api/portal/{cohorts,classes,hours}` |
| **El portal del alumno** | `src/lib/portal-api.ts` + `src/server/student-portal.ts` + `/api/portal/me/*` |
| **El caparazón del portal** (barra lateral) | `src/app/(portal)/layout.tsx` + `src/components/portal/portal-nav.tsx` |
| **La pantalla de acceso** | `src/app/(auth)/layout.tsx` + `src/app/(auth)/login/page.tsx` |
| Copiar evaluaciones entre cohortes | `planAssessmentCopy()` en `src/server/grading.ts` |
| **Plantilla de corrección** (escala, mínimo, ejercicios, campos) | `src/lib/grading-template.ts` (puro) + `guardarPlantilla()` en `src/server/grading.ts` + `/api/assessments/[id]/template` |
| **Correcciones** (borrador, envío, publicación) | `src/server/corrections.ts` + `/api/assessments/[id]/corrections/[enrollmentId]` (staff) + `/api/portal/assessments/[id]/corrections/[enrollmentId]` (profesor) + `src/components/grading/` |
| **Consigna de una evaluación** (texto en la gramática en línea + enlaces adjuntos; NO se congela; los adjuntos son CONTENIDO y vencen con el acceso) | `assessment.instructions_md` + `resource.assessment_id` (0084, quinto contenedor del CHECK `resource_contenedor_unico`) + `src/lib/assessment-consigna.ts` (`validarConsigna`, `rubricaParaElAlumno`) + `leerConsigna`/`guardarConsigna` en `src/server/grading.ts` + `adjuntosPorContenedor`/`reemplazarAdjuntos`/`copiarAdjuntos` en `src/server/resources.ts` + `GET/PUT /api/assessments/[id]/consigna` (`evaluacion.ver` / `evaluacion.editar`) + `src/components/grading/consigna-editor.tsx` (staff) y `consigna-view.tsx` (alumno, con `<Markdown>`, nunca HTML); al alumno viaja en `entregasDeCursada` (`src/server/submissions.ts`), con los adjuntos cortados si venció el acceso |
| **Rúbrica con niveles FIJOS** (Excelente / Bueno / Suficiente / Insuficiente = 100 / 75 / 50 / 0 % del máximo, redondeado al entero; frase opcional de UNA línea por nivel; cambiar frases tras publicar = 409 `plantilla_congelada`) y **corregir por nivel** (el nivel pone los puntos, el corrector los ajusta 0..máx; la nota sigue siendo la suma) | `NIVELES`, `PORCENTAJE_DE_NIVEL`, `puntosDeNivel`, `Criterion.levels`, `normalizarPlantilla`, `completarPuntosDeNivel` y `plantillaCongelada` en `src/lib/grading-template.ts` + `criterion_scores[].level` (jsonb, sin columna) guardado en `guardarConContexto` (`src/server/corrections.ts`) + `src/components/grading/{template-editor,correction-form}.tsx`; el alumno ve la rúbrica ANTES de entregar y, publicada, nivel + puntos + comentario por criterio (`CorreccionDelAlumno`) |
| **Correos al alumno sobre sus evaluaciones** (solo correo, nunca WhatsApp: recordatorio N días antes del plazo VIGENTE a quien no entregó; «Tu corrección fue publicada» después del commit) | `src/lib/assessment-notices.ts` (selección, llaves, contenido; puro) + `src/lib/fecha-vigente.ts` + `src/server/email/assessment-notices.ts` (reclamo idempotente en `assessment_notice.dedup_key`, Graph fuera de transacción, hasta 3 intentos, nunca lanza; periódica `ASSESSMENT_REMINDER_INTERVAL_MIN`, default 0, días `ASSESSMENT_REMINDER_DAYS`, default 2) + `onAfterCommit` en `publicarCorreccion()`. Saltea acceso vencido, contacto archivado, etapa perdida, sin correo y contactos de prueba |
| **Evaluaciones modelo del curso** («Tomar del curso»: copia con la regla de `planAssessmentCopy`, nunca hereda) | `course_assessment_template` (0084) + `resource.course_assessment_template_id` + `src/server/course-assessment-templates.ts` + `GET/POST /api/courses/[id]/assessment-models` (`academico.ver` / `academico.editar`) + `PUT/DELETE /api/course-assessment-models/[id]` (`academico.editar`) + `tomarEvaluacionesDelCurso`/`modeloComoEvaluacion` en `src/server/grading.ts` + `POST /api/cohorts/[id]/assessments/from-course` (`evaluacion.editar`) + `src/components/academic/assessment-models-dialog.tsx`. Copiar de otro grupo también lleva consigna, adjuntos y frases (`CopyPlan.origenIds`) |
| **Bandeja de aprobación** | `/correcciones` + `/api/corrections/*` (`correcciones.aprobar`) + `src/components/grading/correction-inbox.tsx` |
| **Escolaridad** (PDF descargable) | `src/lib/escolaridad.ts` (armado puro) + `src/lib/escolaridad-pdf.ts` (PDF con `pdf-lib`) + `src/server/transcript.ts` + `/api/contacts/[id]/escolaridad/print` + `/api/portal/me/escolaridad/print` |
| **Certificados en PDF** (diseño, emisión masiva, descarga) | `src/lib/certificado.ts` (contenido y diagramación, puro) + `src/lib/certificado-pdf.ts` (dibuja sobre `assets/certificados/*.pdf` con Poppins/Parisienne vía `@pdf-lib/fontkit`) + `src/server/certificate-pdf.ts` (snapshot congelado al emitir) + `emitirATodos()` en `src/server/certificates.ts` + `/api/portal/me/certificados/[code]/pdf` (alumno) + `/api/certificates/[code]/pdf` (`contactos.ver`) + `/api/enrollments/[id]/certificate/print` (`evaluacion.ver`) + `/api/cohorts/[id]/certificates` (`certificados.emitir`) + `/api/certificates/preview` (`academico.ver`) |
| La regla de aprobación (cursada, módulo, programa) — desde 0086 es solo una SUGERENCIA | `src/lib/approval.ts` (re-exportada por `src/server/grading.ts`) |
| **Resultado final confirmado** (decisión del dueño 2026-10-23: ninguna aprobación es automática; el profesor del grupo —o Coordinación con `correcciones.aprobar`— confirma o corrige cada alumno cuando el grupo terminó; la madre de una especialización sale de sus módulos confirmados; sin confirmar, el certificado emitido queda SUSPENDIDO: no se descarga y `/verificar` no lo valida; confirmar «reprobado» lo anula. Solo entra al circuito un grupo COMPLETO (`grupoCompleto` en `src/lib/resultado-final.ts`: toda clase dictada con la lista tomada); uno terminado e incompleto no tiene resultado («Sin datos»), no se confirma ni emite (422 `grupo_incompleto`) y sus certificados cuentan como anulados al leer) | `enrollment_final_result` (0086) + `src/lib/resultado-final.ts` (puro: elegibilidad, afirmado vs sugerencia, programa, visibilidad del certificado) + `src/server/resultados-confirmados.ts` (LECTURA en lote, la usan todos los consumidores) + `src/server/final-results.ts` (cierre y escritura) + `GET/PUT /api/portal/cohorts/[id]/final-results` (profesor) y `GET /api/cohorts/[id]/final-results` (`evaluacion.ver`) / `PUT` (`correcciones.aprobar`) + `src/components/grading/final-results-panel.tsx` + regla `resultados` de Tareas de Hoy; `tests/unit/resultado-final-guard.test.ts` falla si aparece un llamador nuevo del cálculo |
| Baja de alumnos y profesores | `src/server/contacts-admin.ts` (`decidirBaja`) |
| **Licencias del grupo** (un programa para toda la cohorte; lo grupal bloquea lo individual) | `src/lib/group-licenses.ts` (planes puros: todo o nada, conversión, sincronización) + `src/server/group-licenses.ts` (`asignarAlGrupo`, `quitarDelGrupo`, `sincronizarLicenciasDelGrupo`, que llaman el alta, los módulos automáticos, "Mudar" y la baja) + `/api/cohorts/[id]/group-licenses` + `src/components/cohorts/group-licenses-panel.tsx`; el bloqueo individual vive en `assignLicense`/`unassignLicense` (`src/server/licenses.ts`) y en `setEnrollmentOverride` (cursos offline) |
| **Vista de Licencias** (quién tiene cada programa) y **catálogo de programas** (alta, nombre, foto; ya no es una pestaña de Académico) | `src/lib/license-view.ts` (cuentas puras, misma regla que el stock) + `src/server/license-view.ts` + `/api/licenses` + `/licencias` (`src/components/licenses/licenses-view.tsx`; alta/edición con `src/components/licenses/software-form.tsx` → `/api/software`, controles sólo con `academico.editar`) |
| **Licencias por EQUIPO** (0089: el cupo es de cada equipo de Autodesk —Uruguay ATC, Paraguay ATC—, no del programa; cada licencia descuenta del equipo elegido AL ASIGNAR; el equipo de las del grupo se elige una vez y queda en `cohort_group_software.team_id`) | `license_team` + `license_team_seat` + `license.team_id` (0089; los datos de antes quedaron en el equipo «Sin asignar», con `software.total_licenses` copiado como cupo: la columna sigue pero NADIE la lee) + `src/lib/license-team.ts` (puro: `claveDeStock`, cupos, regla de no bajar de lo ocupado) + `src/server/license-teams.ts` + `/api/license-teams*` (GET `academico.ver`; alta, edición, archivo y cupos `academico.editar`) + `teamId` OBLIGATORIO (422) en `PUT /api/enrollments/[id]/license` y `POST /api/cohorts/[id]/group-licenses` + `src/components/licenses/{team-select,team-form}.tsx`. `bloquearStock` toma el candado por equipo y programa |
| **Mover un programa o una licencia de equipo, y licencias de PROFESORES** (0090: `license` cuelga de una inscripción O de un profesor, CHECK `license_un_titular`; la de un profesor ocupa su asiento hasta que alguien la libera o vence —`licenciaDeProfesorOcupada`, sin cohorte—; los flujos del grupo y los módulos automáticos solo ven inscripciones; si el destino de un movimiento ya tiene el programa, 409 `programa_en_destino` hasta confirmar `sumar`) | `planDeMovimientoDePrograma` en `src/lib/license-team.ts` (puro) + `moverProgramaDeEquipo` (cupo, licencias y `cohort_group_software.team_id` juntos) en `src/server/license-teams.ts` + `POST /api/license-teams/[id]/move-program` (`academico.editar`) + `moverLicenciaDeEquipo` / `assignTeacherLicense` / `unassignTeacherLicense` / `listTeacherLicenses` en `src/server/licenses.ts` + `PUT /api/licenses/[id]/team` y `GET/PUT/DELETE /api/teachers/[id]/license` (leer `academico.ver`, escribir `licencias.gestionar`) + `src/components/licenses/move-dialogs.tsx` + `src/components/academic/teacher-licenses-dialog.tsx`; filtro Alumnos / Profesores en `/licencias`. El portal del profesor NO muestra licencias |
| **Vencimiento de accesos** (un mes después del fin de la cohorte) y fecha fijada a mano | `src/lib/access-expiry.ts` (reglas puras: referencia, +1 mes calendario, aviso) + `src/server/access-expiry.ts` (`estadosDeAcceso`, `fijarAccesoHasta`) + `PATCH /api/enrollments/[id]/access-until` + `/api/cohorts/[id]/content-access` + `/api/contacts/[id]/content-access` + `src/components/access/content-access.tsx`; el corte del alumno vive en `src/server/student-portal.ts` y `src/server/offline-courses/{access,student,submit}.ts` |
| **Entrega final del grupo y pedidos de prórroga** (`cohort.delivery_deadline`, día estrictamente posterior al fin; las evaluaciones sin plazo la heredan a las 23:59 de la academia; un plazo propio no la pasa; el acceso vence un mes después de ella, estirado por la prórroga APROBADA más tardía sin otro mes; "En período de entrega · hasta el …" en el portal; el alumno pide, Coordinación decide) | `src/lib/entrega-final.ts` (puro: `entregaFinalValida` → 422 `entrega_final_antes_del_fin`, `instanteDeEntregaFinal`, `plazoDeEvaluacion`, `plazoSuperaEntregaFinal` → 422 `plazo_supera_entrega_final`, `periodoDeEntrega`, `validarPedidoDeProrroga`) + `referenciaDeCohorte` / `diaDeProrrogaMasTardia` / `estadoDeAcceso({…, prorroga})` en `src/lib/access-expiry.ts` + `estadosDeAcceso` (lee `assessment_extension`) + `entregaFinalDeCohorte` en `src/server/submissions.ts` + `src/server/extension-requests.ts` (tabla `assessment_extension_request`, migración 0083, un `pendiente` por evaluación e inscripción; aprobar escribe la `assessment_extension` en la misma transacción) + `/api/portal/me/assessments/[id]/extension-request` (alumno, CONTENIDO) + `/api/cohorts/[id]/extension-requests` y `PATCH /api/extension-requests/[id]` (`evaluacion.editar`, la misma que otorga prórrogas) + regla `prorrogas` de Tareas de Hoy + `src/components/portal/student-submissions.tsx` (Solicitar prórroga) + `PedidosDeProrroga` en `src/components/cohorts/grading-client.tsx` + campo "Entrega final" en `src/components/academic/cohort-form.tsx` |
| **Deshabilitar una lección o un tema de un curso offline** (un video que no anda; la fila NO se borra. Deshabilitada no se muestra al alumno —un tema apagado responde 404, como uno inexistente—, no frena el tema siguiente y no cuenta para completar el curso. Quien YA terminó el curso lo conserva al volver a habilitar y lo que no hizo pasa a ser OPCIONAL; quien no, lo ve obligatorio otra vez) | `offline_lesson.disabled_at` / `offline_topic.disabled_at` + `enabledOutline`, `courseProgressState({ completedBefore })` y `topicOpenFor` en `src/server/offline-courses/logic.ts` (puro) + `courseOutlines` en `outline.ts` (la ÚNICA lectura que arma el curso del alumno: sin lo apagado) + `snapshotCompletedContacts` en `completion-snapshot.ts` (HABILITAR es lo único que puede quitar un curso terminado: se llama JUSTO ANTES, desde `updateLesson`/`updateTopic`, y anota en `offline_course_completion`, migración 0092, a quien cumplía el curso; solo inserta, "completado" sigue derivándose al leer) + `PATCH /api/offline-courses/[id]/{lessons/[lessonId],topics/[topicId]}` con `{ disabled }` (la capacidad del editor) + `src/components/offline-courses/editor/lessons-editor.tsx`; unificar contactos mueve esas filas (`contact-merge.ts`). `tests/unit/cursos-offline-deshabilitada.test.ts` lo fija |
| **Accesos directos a cursos offline** (persona sin inscripción, con fecha) y "asignar a toda la empresa" | `src/lib/offline-grants.ts` (planes puros) + `src/server/offline-courses/grants.ts` + `/api/offline-courses/[id]/{access,grants,grants/company}` + `/api/offline-course-grants/[id]` + `src/components/offline-courses/course-access-panel.tsx` + `src/components/access/direct-grants.tsx` |
| **Cursos offline desde la empresa** (`/empresas`: resumen por curso, gente con sus accesos, asignar / extender / quitar) | `companyOfflineGrants()` en `src/server/offline-courses/grants.ts` + `resumenDeCursosDeEmpresa` / `esExtension` en `src/lib/offline-grants.ts` + `GET /api/companies/[id]/offline-grants` (`contactos.ver`: solo nombres, cursos y fechas) + `src/components/companies/company-offline-courses.tsx`; escribe por las MISMAS rutas de 043 (`academico.editar`) |
| La empresa de una persona (`contact.company_id`) | `src/server/contact-company.ts` (completa, nunca pisa) + `PATCH /api/contacts/[id]` |
| Portal para quien no tiene inscripción | `grantPortalAccessToContact` en `src/server/access.ts` + `/api/contacts/[id]/portal-access` |
| **Aislamiento entre organizaciones (RLS)** | `src/lib/db/with-tenant.ts` + `docs/rls-rol-de-conexion.md` |
| Campos/tablas | `src/lib/db/schema.ts` → `pnpm db:generate` → migración nueva en `drizzle/` |
| La ingesta/envío de mensajes | `src/server/inbox/` (ingest idempotente, send con guard de sandbox, ventana 24h) |
| Cómo se identifica a un contacto | `src/server/inbox/identity.ts` (teléfono normalizado o `bsuid:<id>`) |
| **Contactos sin teléfono** (alta con solo correo) y **correo para la licencia** | `src/lib/contact-identity.ts` (teléfono O correo, correo en minúsculas, identidad provisional `sinwa:<id>` que `destinoDeWhatsApp` nunca deja salir a Graph, `planDeTelefono`: agregar un teléfono cambia la identidad SOLO si era provisional) + `src/server/contact-duplicates.ts` (409 que nombra al contacto existente) + `src/lib/license-email.ts` (`correoDeLicencia` = `enrollment.license_email ?? contact.email`, el ÚNICO lugar que lo resuelve; viaja donde ya viaja el correo del alumno, en Licencias solo con `contactos.ver`) + `PATCH /api/enrollments/[id]/license-email` (`licencias.gestionar`) |
| **Unificar contactos** (dos contactos que son la misma persona; irreversible, con vista previa obligatoria) | `src/lib/contact-merge.ts` (puro: queda el de identidad REAL, el `sinwa:` se absorbe, dos reales bloquean; datos se completan sin pisar; correos: el principal del que queda no se toca, >2 se eligen; choques por tabla; nota) + `src/server/contact-merge.ts` (`prepararUnificacion` lee con `for update`, `aplicarUnificacion` vacía primero lo único del absorbido, mueve todo lo que apunta a `contact.id`, LANZA ante un bloqueo) + `GET /api/contacts/[id]/merge-preview` + `POST /api/contacts/[id]/merge` (`contactos.unificar`, migración 0078) + `src/components/contacts/merge-contacts-dialog.tsx` (legajo «Unificar con…» y el 409 de duplicado al editar) |
| **Unificar empresas** (dos empresas que son la misma, carga duplicada; irreversible, con vista previa obligatoria) | `src/lib/company-merge.ts` (puro: queda la empresa desde la que se abre —el diálogo deja invertirlo—; datos se completan sin pisar; condición de pago + días viajan de a PAR; notas se juntan con separador; «Excluir de los reportes» gana la que queda y se muestran los dos; dos RUT distintos —normalizados— bloquean; `reapuntarFiltrosDeEmpresa` para `companyIds` de audiencias) + `src/server/company-merge.ts` (`prepararUnificacionDeEmpresas` lee con `for update`, `aplicarUnificacionDeEmpresas` mueve `contact.company_id`, `enrollment.company_id`, `offline_course_grant.via_company_id`, `historical_course_taking.company_id` —su `dedup_key` no lleva la empresa— y los filtros de audiencias y campañas en BORRADOR, completa la que queda, borra la absorbida, LANZA ante un bloqueo; `tests/unit/company-merge-servidor.test.ts` falla si aparece otra FK a `company.id` sin moverla) + `GET /api/companies/[id]/merge-preview?with=` + `POST /api/companies/[id]/merge` (`[id]` QUEDA; `empresas.unificar`, migración 0085, mismos roles que `contactos.unificar`) + `src/components/companies/merge-companies-dialog.tsx` («Unificar con…» en `/empresas`) |
| **Conciliar las licencias con Autodesk** (`/licencias?tab=conciliacion`: se sube el Excel de usuarios de UN equipo —`team_alias`, `email`, `offering_name`…—, se guarda la foto del día y se compara con el campus; el campus NUNCA es un espejo en vivo) | `src/lib/autodesk-import/{xlsx,archivo}.ts` (lector propio de .xlsx/.csv, sin dependencias: la unidad de una licencia es (correo, oferta), nunca el `subscription_id`) + `conciliacion.ts` (`planDeConciliacion`: la MISMA para vista previa y reporte; casos *coincide* / *falta en el campus* / *externo* / *falta en Autodesk* / *en otro equipo* / *curso terminado*; `accionesSeguras` = «Aplicar lo seguro»; `contarAjenos`) + `csv.ts` + `src/server/autodesk-import.ts` (vista previa, importar —guarda, recuerda el mapeo oferta→programa, deja 6 fotos por equipo y cierra solas las tareas hechas—, `aplicarAccion`, `aplicarLoSeguro`: SIEMPRE por `assignLicense` / `unassignLicense` / `moverLicenciaDeEquipo`, nunca escriben `license` por su cuenta) + `src/server/license-ajenos.ts` + `/api/license-imports{,/preview,/cases,/apply-safe}` (leer `academico.ver`; importar y actuar `licencias.gestionar`; personas y correos solo con `contactos.ver`) + `src/components/licenses/conciliacion-*.tsx`. Campus sí / Autodesk no: curso FINALIZADO → desmarcar (seguro); en curso, por empezar o profesor → *pendiente en Autodesk* (tarea). Los asientos que Autodesk tiene y el campus no cuenta (externos, o falta marcar) **restan de lo libre** (`externos` en `availableLicenses`); marcar a quien Autodesk ya tiene pasa `yaOcupaEnAutodesk` y es neto cero. Tablas `license_import_batch/row`, `license_offering_map`, `license_email_alias`, `license_case_resolution` (válida mientras no cambie su `fingerprint`), `license_autodesk_task` (0091). Nada llega a los portales |
| **Términos de la licencia y "Tenía licencia propia"** (a quién van, a qué correo; exportar para licenciamiento) | `src/lib/terminos-licencia.ts` (`destinoDeTerminos` / `necesitaLicencia`: licencia asignada —propia o de sus módulos— y sin licencia propia —suya o de la madre—, al `correoDeLicencia`; la usan `sendEnrollmentEmail` y `partitionRecipients`. `exportCohortRosterCsv(…, "licenciamiento")` NO: exporta todo el grupo salvo licencia propia, asignada o no, para pedirlas) + `planMarcarLicenciaPropia` (marcar con una individual asignada → 409 `licencia_asignada`; las del grupo se liberan) + `assignLicense` (422 `licencia_propia`) + `cuentaParaLicenciasDelGrupo` en `src/lib/group-licenses.ts` (el grupo saltea a quien trajo la suya) |
| **Áreas** (casilla y copias de Ventas, Soporte y Administración; derivación del agente) | `src/lib/areas.ts` (`AREAS` = derivación, `CONFIG_AREAS` suma Administración, solo avisos internos) + `src/server/areas/` + `src/lib/area-config-form.ts` (formulario puro) + `/settings/areas` (`areas.configurar`) + `/api/settings/areas*` |
| Conectar TU propio bot en vez del agente | `src/app/api/bot/*` + `src/server/bot/auth.ts` (X-API-Key) |
| **MCP remoto** (Claude consulta la instancia; superficie de ENTRADA, solo lectura: `tareas_de_hoy`, `morosidad`, `buscar_contactos`, `legajo_de_alumno`, `recorrido_comercial`, `estado_de_licencias`) | `src/lib/mcp-token.ts` (puro: forma, SHA-256, Bearer) + `src/server/mcp/tokens.ts` (`resolverToken`: organización única de la instancia + hash buscado DENTRO de su alcance, `mcp_token` conserva RLS; las capacidades salen del ROL de la dueña en cada pedido, o —token de PERFIL, `role_id`, 0095— del rol al que se ligó: solo roles que quien emite ya puede dar, `escalationError`; rol borrado = token borrado; actor `mcp:<id>`, `actorDeToken`) + `src/server/mcp/tools.ts` (`HERRAMIENTAS`: cada una declara su `capacidad` y sus argumentos Zod, corre en `withTenantTransaction`, respuesta acotada por `TOPES`) + `src/server/mcp/consultas.ts` (`buscarContactos`) + `POST /api/mcp` (Streamable HTTP sin estado, respuesta JSON; excepción declarada en `route-capabilities.test.ts`) + `/api/settings/mcp-tokens{,/[id]}` (`accesos.gestionar`; de persona o de perfil, `roleId` opcional con `rolesLigables`/`validarRolParaToken`; valor en claro una sola vez) + pantalla `/settings/mcp` («Conexión con Claude», `accesos.gestionar`: crear eligiendo el perfil, ver el valor una vez con el comando `claude mcp add` y los datos del conector de claude.ai —URL `https://<dominio>/api/mcp`, «Sin inicio de sesión» y encabezado `Authorization: Bearer <token>`, un conector por perfil—, revocar) en `src/app/(app)/settings/mcp/page.tsx` + `src/components/settings/mcp-tokens-client.tsx` + `src/lib/mcp-token-ui.ts` (puro, sin `node:crypto`). Migraciones 0094 y 0095. Un token de perfil identifica al perfil, no a una persona. Guía en `docs/mcp.md`; `tests/unit/mcp-herramientas.test.ts` falla si una herramienta pierde su capacidad o la superficie importa correo/marketing/WhatsApp/Zoom |
| **Grabaciones de Zoom** | `src/lib/zoom/` (adaptador ÚNICO, solo lectura) + `src/server/zoom/` (sync, lease, matching, assignment, scheduler) + `/grabaciones` + `/settings/zoom` + `/api/recordings*` + `/api/settings/zoom/*` |
| **Duración del curso** (cantidad de clases, horas por clase, duración total en horas; el total se guarda, no se deriva, y es lo que dice el certificado) | `src/lib/course-duration.ts` (puro: sugerencia, aviso de no coincide, `formatHoras` "37,5 horas", Zod, `numeric` ↔ número) + `course.{class_count,hours_per_class,total_hours}` (0075; `duration_weeks`/`hours_per_week` DEPRECADAS, solo las devuelve el catálogo público por compatibilidad) + `src/components/academic/course-form.tsx` + `verifyCertificate` en `src/server/certificates.ts` + `docs/integracion-catalogo-web.md` |
| **Listado de Académico** (Cursos y Grupos: buscador, una barra de filtros con estado multi-selección / año / tipo, "Mostrando N de M", progreso "Clase X de Y", cupos, color por curso) | `src/lib/academic-filters.ts` (búsqueda = `coincideConBusqueda` de `src/lib/contact-search.ts`, la MISMA de contactos; resaltado con `tramosResaltados`, sin `innerHTML`) + `src/lib/cohort-progress.ts` (`progresoDeCursada` sobre `estadoDeClase`) + `src/lib/cohort-color.ts` (paleta categórica `--cohort-N`, compartida con el calendario) + `listCohorts` en `src/server/courses.ts` (`progress` y `enrolledCount` en lote: inscriptos con contacto sin dar de baja) + `src/components/academic/{academic-client,academic-toolbar}.tsx` |
| **Asistencia sugerida desde Zoom** (constitución 1.9.0: reporte de participantes de una reunión YA terminada → sugerencia que una persona CONFIRMA; nunca escribe `attendance` sola) | `src/lib/zoom-attendance.ts` (puro: normalizar nombres, unión de tramos, coincidencia SOLO contra la lista del grupo, confianza, `planDeAprendizaje`, `planDeConfirmacion`) + `src/lib/zoom-instance.ts` (qué instancia es la de la clase; ante dos, "ambigua") + `src/lib/zoom-attendance-estado.ts` (reintentos 30 min → 24 h, estados y mensajes) + `src/server/zoom/attendance-fetch.ts` (traer por clase y cola de clases pasadas sin lista, sin las de grupos finalizados: `deGrupoFinalizado` = `computeCohortStatus`; lease de `zoom_sync_state`, sin transacción durante el HTTP) + `attendance-review.ts` (sugerencia al leer; `confirmarAsistenciaDeZoom` es lo ÚNICO que escribe, con `source='zoom'`, `zoom_minutes` y autor) + `attendance-settings.ts` + `attendance-scheduler.ts` (`ZOOM_ATTENDANCE_INTERVAL_MIN`, default 0) + `/api/class-sessions/[id]/zoom-attendance{,/confirm}` (`asistencia.editar`) + `/api/settings/zoom/{attendance,attendance/backfill,aliases}` (`configuracion.editar`) + `src/components/cohorts/zoom-attendance-review.tsx` + `src/components/settings/zoom-attendance-settings.tsx`; tablas `zoom_attendance_fetch`, `zoom_participant_segment` (crudo, se purga a los `ZOOM_ATTENDANCE_RAW_DAYS`), `zoom_participant_alias` (lo aprendido, por contacto; unificar contactos lo mueve), `zoom_attendance_settings` (0080). Nada de esto viaja a los portales (`tests/unit/zoom-asistencia-portales.test.ts`) |
| **Tipos de curso** (curso / módulo / taller) | `src/lib/course-kind.ts` (puro) + `condicionDeCatalogo()` en `src/server/public-catalog.ts` + filtros de Académico en `src/lib/academic-filters.ts` |
| **Talleres** (ediciones, inscriptos, cobro, avisos) | `src/lib/workshops.ts` (reglas puras: cupo, elegibilidad, cuota, DTO público, recordatorio) + `src/server/workshops.ts` + `src/server/workshop-scope.ts` (los talleres NO son cursadas) + `src/server/workshop-notices.ts` / `workshop-reminders.ts` (WhatsApp, `WORKSHOP_REMINDER_INTERVAL_MIN`) + `/talleres` + `/api/talleres/*` + `/api/public/talleres` |
| **Taller: ¿tiene evaluaciones? ¿emite certificado?** (por GRUPO de un curso `taller` cursable, `registration_status IS NULL`; cualquier otro grupo vale "sí" siempre, se ignora lo guardado. Sin evaluaciones: no hay pestañas ni rutas de evaluaciones, entregas, consigna, plantilla, correcciones ni prórrogas, **pero el resultado final lo sigue confirmando una persona** (profesor o `correcciones.aprobar`, sugerido solo por asistencia): sin confirmar es «Resultado pendiente», no hay aprobación implícita y el certificado no vale ni se emite. Sin certificado: se rechaza la emisión NUEVA `grupo_sin_certificado` y lo ya emitido queda SUSPENDIDO por `noEmite` en `estadosAfirmados` → `visibilidadSegun` (la misma vía que "sin confirmar"; la fila no se toca, si el grupo vuelve a emitir vuelve a valer). Apagar evaluaciones con evaluaciones cargadas = 409 `grupo_con_evaluaciones`) | `cohort.{has_assessments,issues_certificate}` (0087, default true) + `src/lib/taller-config.ts` (regla pura, códigos) + `src/server/taller-config.ts` (`exigir*` → 409 en staff; `grupoTieneEvaluacionesPorId` → 404 en portales; SQL en lote) + `configAGuardar` en `createCohort`/`updateCohort` (`src/server/courses.ts`) + casillas en `cohort-form.tsx`; `tests/unit/taller-config-guard.test.ts` falla si una superficie pierde la regla |
| **Basar un grupo nuevo en otro** («Basar en un grupo existente» del alta de Académico: precarga el formulario —todo editable— y copia además el material propio, el material de las CLASES y las evaluaciones; sin alumnos, clases, enlaces de reunión ni de WhatsApp, avisos, licencias asignadas ni confirmación; una especialización copia también cada módulo, colgado de la nueva en el mismo orden y con fechas elegidas una por una; un módulo suelto y una edición de taller no sirven de base) | `src/lib/clonar-grupo.ts` (puro: fin, entrega final y módulos sugeridos corridos lo mismo que el inicio; plazos corridos en la zona de la academia con `wallClockInZone`/`classInstant`, el que pasa la entrega final queda vacío con aviso; `etiquetaDeClaseDeOrigen`, `claseSugerida`) + `crearGrupoBasadoEn` en `src/server/clonar-grupo.ts` (alta por `createCohort` con los datos del FORMULARIO, evaluaciones por `copyAssessments(…, { plazos })`, el ÚNICO camino de copia; valida antes de escribir, después LANZA) + `cloneFrom` en `POST /api/cohorts` y `GET /api/cohorts/[id]/clone-preview` (`academico.editar`) + `src/components/academic/{cohort-form,cohort-base-picker}.tsx`. El material de una clase del origen se copia como material del GRUPO que recuerda su clase (`resource.origin_class_{number,label}`, migración 0088) y se asigna a mano en la pestaña Clases (`src/components/cohorts/material-por-asignar.tsx` + `GET /api/cohorts/[id]/material-por-asignar` + `PATCH /api/resources/[id]/class` → `asignarMaterialAClase` en `src/server/resources.ts`, misma clase del grupo o 404). Nace sin cronograma, como cualquier alta |
| **Confirmar una cohorte** ("sale"; ortogonal a `status`) | `src/server/cohort-confirmation.ts` + `/api/cohorts/[id]/confirmation` (`cohortes.confirmar`) + `src/components/cohorts/cohort-confirmation.tsx` |
| **Avisos internos por correo** (Soporte al confirmar; Administración a T-7/T-2 con las inscripciones sin factura) | `src/lib/staff-notices.ts` (ventanas, idempotencia, contenido; puro) + `src/server/staff-notices.ts` (reclamo en `staff_notice`, envío fuera de transacción, periódica `STAFF_NOTICES_INTERVAL_MIN`). Los que van por CAPACIDAD (hoy solo "Grupo sin confirmar", `correosConCapacidad` en `src/lib/avisos-sin-confirmar.ts`) saltean a quien tiene `member.receives_internal_notices = false` (0079; Dirección arranca apagada), que se cambia por persona en `/settings/team` (`accesos.gestionar`, `setMemberInternalNotices` en `src/server/team.ts`) |
| **Avisos de cobranza a Administración** (pago registrado y morosidad semanal los lunes van a Administración; **la venta nueva va SOLO al vendedor de la venta desde 2026-12-03, decisión del dueño**: Administración ya no la recibe —ni casilla ni copias—, el asunto no lleva «[Administración]» y sin vendedor con correo se omite con `vendedor_sin_correo`) | `src/lib/billing-notices.ts` (qué es una venta, destinatarios, semana ISO, saldo y morosidad por moneda, correos; puro) + `src/server/billing-notices-queue.ts` (`avisarAAdministracion`: encola en la transacción del alta o del pago y manda con `onAfterCommit`) + `src/server/billing-notices.ts` (envío y periódica, misma `STAFF_NOTICES_INTERVAL_MIN`); llave `staff_notice.dedup_key` (`claveDeAviso`). Guiones y cargas pasan `avisoInterno: false` |
| **Aviso de inscripción de comercial** (2026-12-30: lo que inscribe alguien con `inscripciones.avisar_alta` —de fábrica Ventas; la inscripción en sí pide `inscripciones.editar`— avisa por correo a quienes tienen `inscripciones.avisos` —Coordinación y Dirección—, salvo que hayan apagado sus avisos internos en Equipo; quien recibe el aviso nunca lo dispara; no lleva montos) | `src/lib/aviso-inscripcion-comercial.ts` + `src/server/aviso-inscripcion-comercial{,-queue}.ts` (tipo `inscripcion_comercial` en `staff_notice`, migración 0118; reintento en la periódica `STAFF_NOTICES_INTERVAL_MIN`); lo disparan `POST /api/enrollments` y `PATCH /api/pipeline/leads/[id]` |
| **Avisos de nuevos interesados** (cada formulario público: página de curso, formulario de campaña, inscripción a taller → correo al área "Nuevos interesados", con vendedores en copia) | `src/lib/lead-notices.ts` (llave por persona + interés + día, destinatarios, contenido; puro) + `src/server/lead-notices-queue.ts` (`avisarInteresadoNuevo`: encola en un savepoint de la transacción del formulario, con el payload congelado, y manda con `onAfterCommit`; nunca rompe el envío) + `src/server/lead-notices.ts` (envío y reintento en la misma periódica `runInternalNoticesForOrg`); lo llaman SOLO `registerPublicLead` (`src/server/intake-forms.ts`) y `submitPublicWorkshopRegistration` (`src/server/workshops.ts`). Área `interesados` en `CONFIG_AREAS` (migración 0065) |
| **Seguimiento de leads** (pestaña «Seguimiento» del contacto: cada envío de formulario público, notas y «le escribí por correo / WhatsApp»; abre primero en un lead) | `src/lib/seguimiento.ts` (puro: wa.me, mailto, línea de tiempo, pestaña inicial, body del POST) + `src/server/seguimiento.ts` (`registrarEnvioDeFormulario`, en savepoint, lo llaman SOLO `registerPublicLead` y `submitPublicWorkshopRegistration`) + tablas `contact_form_submission` / `contact_activity` (migración 0066, backfill desde `staff_notice`) + `/api/contacts/[id]/seguimiento` (GET `contactos.ver`, POST `inscripciones.seguimiento`) + `src/components/contacts/seguimiento-client.tsx` |
| **Recordatorios de seguimiento** (0101: «llamarlo el jueves», un motivo y un DÍA de calendario en la zona de la organización; los ve y resuelve CUALQUIERA con `inscripciones.seguimiento` —quien lo resuelve queda en `done_by_user_id`—, leer pide `contactos.ver`; vencido = día ≤ hoy en esa zona. Sale en la línea de tiempo («creado» / «resuelto»), en Tareas de Hoy (`recordatorios`, uno por recordatorio) y como línea de sistema en el hilo de la bandeja —notas, «le escribí» y recordatorios, solo con `contactos.ver`, jamás mensajes—. Correo el día que vence, 08:00 de la organización, SOLO al autor, por el motor de `staff_notice` (tipo `recordatorio_contacto`, llave por recordatorio y día; corre en la periódica `STAFF_NOTICES_INTERVAL_MIN`). **Un recordatorio NO es contacto**: agendarlo no apaga el «nuevo» de un lead; sí lo apaga CUALQUIER `contact_activity` posterior a la llegada, y esa regla única —`fueContactado`/`esLlegadaReciente`— es la del badge «Alumnos» del menú —`countRecentFormArrivals`, `not exists` en SQL— y la del resaltado de la tabla de contactos) | `contact_reminder` (0101) + `src/lib/recordatorios.ts` (puro: Zod, hoy en zona, vencido, orden) + `src/lib/recordatorios-aviso.ts` (08:00, llave, correo) + `src/lib/eventos-del-hilo.ts` (líneas del chat, `mezclarHilo`) + `src/server/recordatorios.ts` + `src/server/recordatorios-aviso.ts` + `GET/POST /api/contacts/[id]/recordatorios` y `PATCH /api/contact-reminders/[id]` (hecho / reabrir / eliminar) + `tareasDeRecordatorios` en `src/lib/tareas-del-dia.ts` + `events` en `GET /api/conversations/[id]/messages` + `RemindersCard` en `seguimiento-client.tsx`; unificar contactos los mueve (`contact-merge`) |
| Áreas configurables (Ventas, Soporte, **Administración**, **Nuevos interesados**) vs. áreas a las que deriva el agente (solo Ventas y Soporte) | `CONFIG_AREAS` / `AREAS` en `src/lib/areas.ts` + `src/server/areas/config.ts` (`getAllAreaConfigs` / `getAreaConfigs`) |
| **Marketing: audiencias** (filtros, excluidos por motivo, tope 500) | `src/lib/marketing/audience.ts` (puro: filtros Zod, partición, dedupe) + `src/server/marketing/audiences.ts` (`candidatosDeAudiencia`, ÚNICA lectura de `contact` que arma destinatarios) + `/api/marketing/audiences*` + `/marketing?tab=audiencias` |
| **Marketing: campañas** (bloques, imágenes, vista previa, prueba, envío, resultados) | `src/lib/marketing/{body,render-email,transitions,link-token}.ts` (puros) + `src/server/marketing/{campaigns,images,send,runner}.ts` + `/api/marketing/campaigns*` + `/marketing/campanas/[id]` + plantilla `docs/email-templates/campana-marketing.html` |
| **Marketing: bajas y clics** (públicas, firmadas) | `src/server/marketing/{bajas,unsubscribe}.ts` + `/baja/[token]` + `/api/public/marketing/{unsubscribe,click/[token]/[linkId],images/[token]}` + reactivar en `DELETE /api/contacts/[id]/marketing-unsubscribe` (`marketing.configurar`) |
| **Marketing: buzón, remitente y pie** | `src/server/marketing/settings.ts` + `/settings/marketing` + `/api/settings/marketing{,/test}` (`marketing.configurar`) |
| **Recorrido comercial** (qué cursó de verdad cada persona, "Le podría interesar", filtros de audiencia por historial, Recompra) | `src/lib/recorrido-comercial.ts` (`historialesComerciales`: la ÚNICA definición de aprobó / cursó sin aprobar / en curso / por empezar; especialización una vez, talleres y grupos no dictados afuera) + `src/server/estado-de-cursada.ts` (`estadoDeAprobacionDeCursada`, compartida con el legajo) + `src/server/recorrido-comercial.ts` (lectura en lote, reusa `inscripcionesNoDictadas`) + `GET /api/contacts/[id]/recorrido-comercial` (`contactos.ver`) + `src/components/contacts/recorrido-comercial-card.tsx` (pestaña Seguimiento); filtros `history*` en `src/lib/marketing/historial-filtros.ts` + `condicionDeHistorial` en `src/server/marketing/audiences.ts`; Recompra en `src/lib/marketing/recompra.ts` + `/api/marketing/recompra` (`marketing.ver`, sin plata) |
| **Promociones** (2026-12-02: un descuento con vigencia sobre el precio de lista —`course.list_price` o el `cost` del grupo— que el staff carga en `/settings/promociones` y que mueve TRES cosas con la MISMA regla: el precio `price` del catálogo público, el monto con el que nace una inscripción y el popup de la web. Vigencia en DÍAS de calendario INCLUSIVOS en la zona de la organización —`start_date`/`end_date` son `date` como texto, igual que `invoice_date`; «hasta el 14/12» vale todo el 14 y el 15 ya no—; porcentaje 1–99 o monto fijo en centésimos y moneda —un fijo NO cruza monedas—; alcance todos / una categoría / cursos puntuales; si varias aplican gana la que más ahorra, NUNCA se acumulan; jamás por debajo de 0; solo cursos de tipo `curso` —ni módulos ni talleres—. **Inscribir**: el formulario precarga el monto con el precio con descuento (editable, con la leyenda «Promo X −30% hasta 14/12») y manda `promotionId`; `createEnrollment` aplica la promoción SOLO si `amount` viene OMITIDO (con promoción vigente: monto, moneda y `enrollment.promotion_id`; sin promoción sigue sin monto, como siempre) y guarda `promotionId` solo si sigue vigente y el monto es EXACTAMENTE su precio; un monto cargado a mano —incluido `null`— NUNCA se pisa. Una promoción con ventas no se borra, se desactiva (409 `promocion_con_ventas`). **Popup**: la imagen de la agencia vive en el volumen local —`MEDIA_DIR`, como la portada del curso, sin S3/R2—, `image_version` rompe el caché; sin imagen no hay popup, y el catálogo igual muestra el descuento. El popup lo dibuja LA WEB, no el CRM: script listo en `docs/popup-promocion-web.md`) | `src/lib/promociones.ts` (puro: `precioVigente`, `vigenteEn` y `aplicaAlCurso`, `promocionSchema` —Zod que normaliza—, `hoyEnZona`, `leyendaDePromo`) + tablas `promotion` / `promotion_course` y `enrollment.promotion_id` (migración 0104, con RLS) + `src/server/promotions.ts` (CRUD, imagen, `promocionesVigentes` —la ÚNICA lectura de las vigentes—, `popupActivo`) + `src/server/promotion-pricing.ts` (`precioDeInscripcion`, `promocionCoincideConMonto`; aparte porque arrastra `courses.ts`) + `/api/settings/promotions{,/[id],/[id]/image}` (`academico.ver` lee, `academico.editar` escribe; sin capacidad nueva) + `GET /api/cohorts/[id]/enroll-price` (`inscripciones.editar`, centésimos) + `GET /api/public/promotions/active` y `/api/public/promotions/[id]/image` (públicas, con alcance) + `price` en `PublicCourseDto` (`src/server/public-catalog.ts`, en unidades MAYORES como `/api/public/talleres`; `null` = sin precio de lista, no gratis) + `src/components/settings/promotions-client.tsx` + `docs/integracion-catalogo-web.md` §10. Tests: `promociones{,-inscripcion,-popup}.test.ts` |
| **Rutas entre cursos** (curso → cursos siguientes, en orden) | `course_route` (0072) + `src/lib/rutas-de-cursos.ts` (validación y sugerencias, puro) + `src/server/course-routes.ts` + `GET /api/course-routes` (`academico.ver`) + `PUT /api/courses/[id]/next-courses` (`academico.editar`, reemplazo total) + `src/components/academic/next-courses-dialog.tsx` |
| **Importar historial** (planilla 2020–2024 → cursadas históricas, sin grupos falsos) | `historical_import_batch` + `historical_course_taking` (0073, `dedup_key` único) + `src/lib/historial-import/{csv,planilla,plan}.ts` (puro: lector CSV, filas, sugerencias, `planDeImportacion` — el MISMO para vista previa y tandas; completa, nunca pisa) + `src/server/historial-import.ts` (tandas de 300 en la transacción del pedido, deshacer) + `/api/historial/importaciones*` (`historial.importar`, solo Dirección) + `/settings/historial`. La derivación las cuenta como `curso_historico` (cursó, nunca aprobó) |
| **Tipo de contacto** (lead / alumno activo / exalumno, derivado, nunca guardado) | `tipoDeContacto` en `src/lib/recorrido-comercial.ts` (sobre `activo` y `esCursado` de la derivación única) + `src/server/contact-types.ts` (conjuntos de ids → `IN`/`NOT IN` en el WHERE de `GET /api/contacts?tipo=`, con cantidades) + pestañas en `contacts-client.tsx` + filtro `contactTypes` de audiencias |
| **Reportes** (pantalla `/reportes`, `reportes.ver`: Dirección y Coordinación; en el menú solo con esa capacidad, y en el inicio solo una fila que lleva) | `src/lib/reportes.ts` (agregaciones puras sobre los historiales: compras por primer inicio; empresas "Excluir de los reportes" fuera de todo, cursos "Gratuito" fuera de las ventas) + `src/server/reportes.ts` + `GET /api/dashboard/reportes` (ingresos SOLO con `cobranza.ver`) + `src/app/(app)/reportes/page.tsx` + `src/components/dashboard/reports-panel.tsx` (Recharts, colores `--chart-1…5` validados con la skill dataviz). Banderas: `course.is_free` y `company.exclude_from_reports` (0074) |
| **Objetivo de facturación anual en USD** (2026-12-03: un objetivo por año en `/settings/objetivos` —`objetivos.editar`, capacidad PROPIA, Dirección de fábrica, migración 0107— y un gráfico en el inicio, solo con `cobranza.ver`: lo facturado acumulado mes a mes contra el ritmo esperado lineal. «Facturado» = lo de la pestaña Facturadas: ventas de curso —no talleres—, sin bajas, con número de factura y monto > 0; de una venta de empresa cuenta SOLO la titular, porque las cubiertas repiten el número de factura. Cada factura se pasa a USD con la cotización OFICIAL de SU día de factura —BCU para UYU, BCP para PYG—, la del día hábil anterior si ese día no se publicó; el día es `invoice_date` o, en las viejas, el día en que se anotó el número; sin ninguna de las dos no cuenta y se informa. El avance NO se guarda: se calcula al leer. El gráfico y la pantalla dicen qué cotización usan, de qué banco y de qué día; sin cotización de una moneda esas facturas no se cuentan y se avisa, nunca se inventa) | `src/lib/fx-tasas.ts` (puro: `aUsd`, `tasaParaDia`, `tasaVerosimil`) + `src/lib/objetivo-facturacion.ts` (puro: `calcularProgreso`, validación, formato) + `src/lib/fx/` (adaptador ÚNICO a Frankfurter, solo lectura; constitución 1.11.0; `tests/unit/fx-adapter-guard.test.ts`) + tablas `fx_rate` y `billing_goal` (0107, con RLS) + `src/server/fx.ts` (`sincronizarCotizaciones`: lee lo guardado, HTTP SIN transacción, guarda sin pisar) + `src/server/fx-scheduler.ts` (periódica `FX_SYNC_INTERVAL_MIN`, default 720; solo organizaciones con objetivo) + `src/server/billing-goals.ts` (`progresoDelObjetivo`, `facturasFacturadas`) + `/api/settings/billing-goals{,/[year],/rates}` (`objetivos.editar`; el avance solo viaja con `cobranza.ver`) + `GET /api/dashboard/objetivo-facturacion` (`cobranza.ver`) + `src/components/dashboard/objetivo-facturacion-panel.tsx` + `src/components/settings/objetivos-client.tsx` |
| **Cobros** (2026-12-03: `/cobros`, quién pagó de verdad. Facturar es el documento fiscal; cobrar es que la plata entró: el modelo ya los separaba —número de factura en la inscripción, pagos en `payment`— y esta es la vista propia. UNA fila por VENTA —la de una empresa es una, a nombre de la empresa—: pactado, cobrado, saldo, estado —sin cobrar / parcial / vencida / pagada—, próximo vencimiento y último cobro (fecha, medio, banco). **No hay datos ni criterio nuevos**: se arma con `listarFacturacion` de las dos pestañas y su `ResumenDeCobro` (pactado − pagado, el mismo de Morosidad). Las cuotas y los pagos se corrigen en el mismo `BillingPanel` de Facturación. **«Cobrar el saldo»** registra el cobro completo de una vez: con plan REPARTE el pago entre las cuotas que faltan, de la más próxima a la última (`repartirCobroTotal`), porque un único pago «a cuenta» no baja ninguna cuota y el plan seguiría figurando pendiente —y vencido en Morosidad y como «pago por vencer» en Para resolver—; sin plan, un pago a cuenta por el saldo; sin aviso de «pago registrado» por cada parte; si una parte falla LANZA, para revertir el pedido entero. Sin capacidad nueva: se ve con `cobranza.ver`, se cobra con `cobranza.registrar`, se anula con `cobranza.editar`) | `src/lib/cobros.ts` (puro: `estadoDeCobro`, `armarFilasDeCobro`, `filtrarCobros`, `totalesDeCobros` por moneda, `ordenarCobros`, `repartirCobroTotal`) + `src/server/cobros.ts` (`listarCobros`, `registrarCobroTotal`) + `GET /api/cobros` (`cobranza.ver`) + `POST /api/enrollments/[id]/payments/total` (`cobranza.registrar`) + `src/app/(app)/cobros/page.tsx` + `src/components/cobros/cobros-client.tsx`; menú «Cobros» con `cobranza.ver`. Tests: `cobros{,-servidor,-guard}.test.ts` |
| **Notas de cobranza** (2026-12-22: lo que Administración deja escrito en una VENTA de Facturación o Cobros —«pagará en 2 facturas, una en marzo»—: texto de hasta 1000 caracteres, autor y fecha. La **fecha de promesa es opcional**: con fecha, el día que vence —08:00 de la organización, misma regla `recordatorioQueToca` que los recordatorios de seguimiento— sale UN correo a quienes tienen `cobranza.avisos` (y no apagaron los avisos internos), por el motor de `staff_notice` (tipo `nota_de_cobro`, llave `nota_de_cobro:<venta>:<nota>:<día>`, cuelga de `enrollment_id`; mover la fecha reabre el aviso; sin destinatarios se omite). Una promesa se marca cumplida o se reabre; una nota se borra. Leer pide `cobranza.ver`; escribir, resolver y borrar, la capacidad PROPIA `facturacion.notas` (migración 0114: Dirección y Administración de fábrica, no Coordinación ni Soporte; el dueño la reparte por rol). La nota cuelga de la inscripción que se ve en la fila —la titular en una venta de empresa—; no viaja a los portales) | `src/lib/notas-de-cobro.ts` (puro: Zod, `ordenarNotas`, `sujetoDeNota`, `armarAvisoNota`) + tabla `billing_note` (0114, con RLS) + `src/server/notas-de-cobro.ts` (`notasDeLaVenta`, `crearNota`, `cambiarNota`) + `src/server/notas-de-cobro-aviso.ts` (envío y periódica, enganchada en `runInternalNoticesForOrg`) + `GET/POST /api/enrollments/[id]/billing-notes` y `PATCH /api/billing-notes/[id]` + `src/components/cohorts/billing-notes.tsx` (`BillingNotes`, bajo el `BillingPanel` en Facturación y Cobros). Tests: `notas-de-cobro.test.ts`. Falta, a propósito: una regla en Tareas de Hoy para promesas vencidas sin resolver |
| **Costos de un grupo** (2026-12-03: pestaña «Costos» de `/cohorts/[id]`, al final: lo que cuesta DICTAR el grupo —el profesor y la factura que nos emitió, material, plataforma, alquiler, publicidad, otro— frente a lo cobrado. **Por grupo**, porque ahí están el profesor asignado y los cobros. **Categorías en lista CERRADA** en el código (`CATEGORIAS_DE_COSTO`; sin restricción en la base: agregar una no pide migración) y no texto libre, para poder filtrar y sumar después sin que «Profesor», «profe» y «Prof.» sean tres cosas; «Otro» exige su detalle (también restricción de la base). Cada costo: categoría, profesor (solo en «profesor»), quién nos factura, detalle, monto y moneda, **factura del proveedor** (nº y fecha) y `paid_on` (NULL = por pagar). Resumen **por moneda, nunca mezcladas**: cobrado (pagos no anulados de las inscripciones del grupo, lo mismo que Facturación y Finanzas), costos, resultado y margen, y por pagar a proveedores; en un MÓDULO no se calcula resultado porque los cobros están en la especialización. **Capacidades propias** `costos.ver` y `costos.editar` (migración 0109): es lo que la academia le PAGA a otros, así que de fábrica solo Dirección y Administración, y el dueño las reparte desde /settings/roles. El costo por hora de los profesores NO viaja acá) | `src/lib/cohort-costs.ts` (puro: `costoSchema`, `resumenDeCostos`) + tabla `cohort_cost` (0109, con RLS) + `src/server/cohort-costs.ts` (`costosDelGrupo`, `crearCosto`, `actualizarCosto`, `borrarCosto`) + `GET/POST /api/cohorts/[id]/costs` y `PUT/DELETE /api/cohort-costs/[id]` + `src/components/cohorts/costs-client.tsx` + `pestanasDelGrupo({ verCostos })` en `src/lib/pestanas.ts`. Tests: `cohort-costs`, `costos-{servidor,guard}`, `migracion-costos`. Falta, a propósito: un gráfico global de cobrado contra costos (los datos ya están por moneda y categoría) |
| **El inicio del staff** (2026-10-26: saludo + pulso en píldoras; fila principal «Para resolver» | «Agenda de hoy», apilada bajo 1100px; «Este mes» en tarjetas calladas: Facturación, Morosidad —3 filas y enlace—, Licencias; fila a Reportes) | `src/app/(app)/page.tsx` + `src/components/dashboard/` (`today-panel.tsx` saludo, pulso y agenda; `tareas-de-hoy-panel.tsx`; `morosidad-resumen.tsx`) + `src/lib/agenda-de-hoy.ts` (puro: terminada / en curso / próxima y la línea de ahora, con `classInstant`/`classHasEnded` en la zona de la organización, que `/api/dashboard/summary` devuelve como `timeZone`). La lista entera de morosidad, con el filtro de atraso mínimo, vive en `/finanzas/morosidad` (`cobranza.ver`) |
| **Tareas de Hoy** (bandeja «Para resolver» del inicio: asistencia sin pasar, grabaciones para resolver, grupos por confirmar, pendientes de facturar, **pagos próximos a vencer** (2026-12-03: regla `cobros`, que pide `cobranza.ver` Y la capacidad propia `cobranza.avisos` —migración 0108—, así que la reciben Administración y Dirección (que las tiene todas), NO Coordinación, Soporte ni Ventas, y el dueño la reparte desde /settings/roles; un item por VENTA con su cuota más próxima con saldo que vence de hoy a 7 días —`DIAS_DE_COBRO`—, dice quién debería pagar y hasta qué día como máximo; en una venta de empresa figura la razón social; SIN montos; lo ya vencido NO está acá, es de Morosidad; lleva a Facturación en la pestaña de la venta, donde se registra el pago), interesados sin contactar) | `src/lib/tareas-del-dia.ts` (reglas puras, cada una con SU capacidad; las dos de asistencia dan UN item por grupo —la clase más vieja manda— con el resumen en clases, y dejan afuera los grupos finalizados (`computeCohortStatus`); REUSAN `estadoDeClase`, `avisoSinConfirmarQueToca`, `enLaVista`/`pendienteDeFacturar` y `origenDelFormulario`) + `src/server/tareas-del-dia.ts` (lectura en lote, solo de las reglas que la sesión puede ver) + `GET /api/hoy` (`academico.ver`) + `src/components/dashboard/tareas-de-hoy-panel.tsx`. Las tareas son DERIVADAS, nunca guardadas: sin tabla, sin "hecho", sin posponer; se van solas cuando el dato se arregla. «Grabaciones para resolver» (`grabaciones.gestionar`: Coordinación sí, Soporte no) cuenta `zoom_recording` `ambigua`/`conflicto` sin las faltantes en Zoom, un item por estado → `/grabaciones?state=…`. Sin montos |
| **Búsqueda de contactos por texto** (cada palabra en algún campo, en cualquier orden, sin tildes ni mayúsculas; teléfono por dígitos) | `src/lib/contact-search.ts` (puro, también para listas en memoria: bandeja, licencias, finanzas) + `src/lib/contact-search-sql.ts` (`condicionDeBusqueda`: `translate(lower(…))`, sin `unaccent`) + `GET /api/contacts?q=` |
| **Correo secundario** (`contact.secondary_email`, migración 0077: laboral / personal, en minúsculas, distinto del principal) | `correoSecundarioRepetido` en `src/lib/contact-identity.ts` (422 `correo_secundario_igual`) + `condicionDeCorreoTomado` / `buscarContactoDuplicado` en `src/server/contact-duplicates.ts` (un correo, principal o secundario, que otro contacto usa como principal O secundario → 409 que lo nombra) + `POST /api/contacts` y `PATCH /api/contacts/[id]`. Se BUSCA y se chequea; NUNCA es un destino (ni envíos, ni campañas, ni `correoDeLicencia`, ni login, ni identidad de WhatsApp) y viaja solo al staff con `contactos.ver` (`serializeContact`, encabezado del legajo); `tests/unit/correo-secundario.test.ts` lo fija |
| La gramática en línea (negrita, cursiva, enlaces, variables) | `src/lib/markdown-inline.ts` — UNA para cursos offline (`markdown.tsx`) y campañas |
| **Pestañas en la URL** (toda página con pestañas abre en `?tab=<clave>`; enlazable) | `src/lib/tab-param.ts` (`leerPestana`: valida contra las pestañas VISIBLES para esa persona, desconocida/oculta → default; `urlConPestana`) + claves y alias en `src/lib/pestanas.ts` + `usePestanaEnUrl` (`src/components/use-pestana-en-url.ts`: el servidor lee `searchParams` y baja `initialTab`; el clic hace `router.replace` sin scroll) |
| UI | `src/components/` + `src/app/(app)/` |

Los mocks del entorno de pruebas viven en `src/app/api/dev/` (wa-mock +
ai-mock) tras un gate único (`src/lib/dev-guard.ts`): 404 incondicional en
producción.

**Identidad de contacto**: Meta está migrando de teléfono a Business-Scoped
User IDs, así que `from` puede no venir. La llave estable es
`contact.wa_identity` (teléfono normalizado 521→52, o `bsuid:<id>`); `phone` es
un atributo OPCIONAL. Nunca asumas que un contacto tiene teléfono.

**Cerebro externo**: `/api/bot/*` (autenticada por `BOT_API_KEY`) deja que un
microservicio propio conduzca la conversación sin que el token de WhatsApp
salga del CRM: marcar leído + "escribiendo…", descargar adjuntos y reiniciar la
conversación de pruebas. Respeta `conversation.ai_enabled`/`handoff_at` igual
que el agente in-process. Sin la key, esa superficie responde 401 y el CRM
funciona igual.

## Reglas de la constitución (no negociables)

Ver [.specify/memory/constitution.md](.specify/memory/constitution.md).

- **Soberanía (II, endurecida)**: dependencias de runtime SOLO WhatsApp Cloud
  API, proveedor LLM OpenRouter-compatible opcional, Microsoft Graph para el
  correo transaccional a alumnos (constitución 1.3.0, tras `src/lib/m365`) y,
  desde 1.8.0, para campañas de marketing a contactos PROPIOS (buzón de
  marketing separado, baja obligatoria que no corta el correo operativo, tope
  de 500 por campaña; spec 045) y el
  reproductor embebido de Vimeo para los videos de cursos offline (constitución
  1.4.0: solo el navegador carga el iframe de `player.vimeo.com`; el servidor no
  llama a Vimeo, sin tokens, sin almacenar video, tras un único componente) y
  Zoom para LEER las grabaciones en la nube (constitución 1.6.0, tras
  `src/lib/zoom`, solo lectura, Server-to-Server OAuth, credenciales cifradas
  cargadas por la UI, opcional) y, desde 1.7.0, para que el NAVEGADOR cargue
  en un iframe el reproductor oficial de una grabación de Zoom ya adjudicada
  (solo el navegador; el servidor no descarga, retransmite ni guarda video;
  tras `src/components/portal/zoom-recording-player.tsx`; una clase sin
  enlace de Zoom funciona igual). Desde 1.8.0, campañas de correo a contactos
  PROPIOS por el mismo `src/lib/m365`, con cuatro condiciones: buzón de
  marketing SEPARADO de `M365_SENDER` (y en la misma ApplicationAccessPolicy),
  enlace de baja firmado sin login que toda campaña respeta y que nunca frena
  el correo operativo, tope de 500 de a uno, e `is_test` jamás.
  Desde 1.9.0, Zoom también para LEER el reporte de participantes de una
  reunión YA TERMINADA y PROPONER la asistencia de la clase (mismo adaptador,
  solo lectura): la sugerencia jamás escribe asistencia sola —la confirma
  alguien con `asistencia.editar` y la marca guarda su autor—, se guarda lo
  mínimo (nombre visible, correo si viene, ids de Zoom, entrada/salida; nunca
  IP ni dispositivo) y el crudo se purga a los 180 días, los nombres
  aprendidos son de la organización y se pueden olvidar, nada viaja a los
  portales, es opcional y los tests jamás llaman a Zoom real.
  Desde 1.11.0, las cotizaciones OFICIALES del BCU (UYU) y del BCP (PYG) por la
  API pública de Frankfurter, solo para medir el objetivo de facturación en USD:
  tras UN solo adaptador (`src/lib/fx`), solo lectura y sin credenciales (manda
  la moneda y las fechas, nunca datos propios), lo traído se guarda y manda
  sobre la fuente, la pantalla dice qué cotización usa, opcional y los tests
  jamás llaman a Frankfurter real.
  PROHIBIDO en v1 introducir S3/R2, Stripe, Google u otros servicios externos.
  Auth y BD self-hosted.
- **Seguridad (I)**: secretos cifrados en reposo (AES-256-GCM, `lib/crypto`);
  jamás al cliente ni a logs. El token de WhatsApp solo muestra sus últimos 4.
- **Multi-tenancy (III)**: `organization_id` NOT NULL en toda tabla de dominio;
  toda query pasa por `scoped()` de `src/lib/db/tenant.ts`.
- **Idempotencia (IV)**: webhooks dedup por `wa_message_id` UNIQUE; estados
  monotónicos; seeds y migraciones re-ejecutables.
- **Sandbox del Laboratorio**: las conversaciones `is_test` JAMÁS tocan la API
  real — el sender lanza excepción (no lo "arregles": es un guardrail).

## Permisos, portal y aislamiento (ciclo 012)

**Capacidades, no roles.** Nunca compares `session.role === "algo"`: los roles
se renombran y se editan desde `/settings/roles`, así que ese `if` miente en
cuanto alguien toca la pantalla. Preguntá por la capacidad:

```ts
export const GET = requireCapability("cobranza.ver", async (session) => { … });
// en server components / UI:
sessionCapabilities(session).includes("cobranza.ver")
```

La lista de capacidades es **cerrada y tipada** (`src/lib/capabilities.ts`):
el compilador rechaza una inventada. Los ROLES viven en la base porque son lo
que el dueño cambia sin deploy; el mapeo de código queda como respaldo si la
organización no tiene roles sembrados. Hay tests que fallan si vuelve a
colarse una comparación por nombre de rol o si una ruta nueva no declara
capacidad.

**Dos audiencias, dos puertas.** El staff vive en `member` y entra por
`requireSession()`. Alumnos y profesores viven en `account_link` y entran por
`resolvePortalSession()`. La separación es **estructural**: una cuenta de
portal no tiene fila en `member`, así que falla `withAuth` por construcción,
no por disciplina.

**La cuenta dual (030).** Un PROFESOR puede ser además del equipo: el alta de
Equipo con su correo no crea otra cuenta, le agrega una fila de `member` al
MISMO usuario (`addTeamMember` en `src/server/team.ts`; sin contraseña nueva,
la regla de escalada vale igual). Un correo de ALUMNO se sigue rechazando.
La cuenta dual pasa las dos puertas porque TIENE las dos filas — ninguna
puerta tiene un `if` para ella. Quitar del equipo borra solo `member`; dar de
baja al profesor borra solo su `account_link` (cascada). "Ver como: Equipo /
Profesor" aparece en las dos barras y guarda la elección en la cookie `vista`
(`src/lib/view-preference.ts`), que solo decide a dónde lleva `/`.

**RLS.** Toda tabla de dominio tiene la política `tenant_isolation`, y cada
pedido autenticado corre dentro de una transacción que declara
`app.current_org` (`withAuth` → `withTenantTransaction`). Consecuencias que
hay que tener presentes al escribir código nuevo:

- Si un handler **lanza**, la transacción revierte las escrituras de ese
  pedido. Devolver una `Response` de error NO revierte.
- Una superficie SIN sesión que toque datos (webhook, `/api/bot/*`, catálogo
  público) debe envolverse en `withOrganizationScope(orgId, actor, fn)`.
- Una tarea *fire-and-forget* **no ve las filas que la transacción que la
  disparó acaba de crear**. Usá `onAfterCommit()`.
- Cinco tablas quedan fuera de RLS a propósito (`member`, `account_link`,
  `role`, `invitation`, `meta_credentials`): son las que responden "¿de quién
  es esto?" y se leen antes de que exista un alcance que declarar.

La app se conecta como `cadit_app`, un rol de PostgreSQL **sujeto** a RLS.
Conectarse como `postgres` (dueño de las tablas) desactiva el filtrado sin
avisar. Ver `docs/rls-rol-de-conexion.md`.

**`db:generate` NO genera las políticas RLS.** Produce tablas e índices y las
deja afuera. Al agregar una tabla de dominio hay que sumar a mano
`enable row level security` + la política `tenant_isolation` en la migración;
`tests/unit/rls-cobertura.test.ts` falla si alguien se olvida.

## Cursada y legajo (ciclo 013)

- **Los horarios de clase se componen en UN solo lugar**: `classInstant()` de
  `src/lib/schedule-time.ts`. Nunca armes una fecha de clase a mano — el texto
  `"18:30"` no lleva zona, y hay 87 alumnos fuera de Uruguay.
- **`days_of_week` cuenta desde el LUNES** (`WEEKDAY_LABELS`), no desde el
  domingo como `Date.getDay()`. `buildClassSchedule` convierte con
  `(getDay() + 6) % 7`.
- **El calendario mezcla clases reales y proyección.** Una fila `projected` es
  un dibujo: no se cancela, no lleva enlace ni grabación y no registra
  asistencia. Se vuelve real cuando alguien genera el cronograma.
- **Cuidado con los defaults optimistas.** `approvalState([], null, null)`
  devuelve "aprobado", y en la planilla de cohorte está bien. En el legajo se
  convierte en una afirmación falsa sobre una persona: por eso ahí existe
  `sin_datos`. Igual con la asistencia — **0% porque nadie pasó lista no es 0%
  porque no vino**.
- **Un dato que no se debe ver NO VIAJA.** El estado de cuenta del legajo no se
  arma si falta `cobranza.ver`; no se esconde en la UI.

## Identidad visual (ciclo 020)

**Los colores viven en tokens. Punto.** `globals.css` declara `:root` (claro) y
`:root[data-theme="dark"]`, y `tailwind.config.ts` los mapea a nombres
semánticos. Escribir un color en un `.tsx` —un hex, `bg-white`, `bg-amber-500`,
lo que sea— **hace fallar `tests/unit/tema-oscuro.test.ts`**, que además dice el
archivo y la línea. No es celo: cada color escrito a mano es una mancha clara
en el tema oscuro.

**Tres trampas que ya costaron caro:**

1. **`bg-token/50` NO EXISTE.** Tailwind solo aplica el modificador de opacidad
   a los colores de SU paleta; sobre un `var(--x)` no emite ninguna regla. Eran
   52 clases que no hacían nada, incluido el hover de las filas de tabla. Si
   necesitás una variante más suave, agregá un token.
2. **Tailwind escanea el archivo entero**, comentarios incluidos: escribir el
   nombre de una clase vieja en un comentario le hace generar la regla muerta.
3. **Los comentarios de `globals.css` viajan al CSS servido.** Cualquier script
   que verifique el CSS tiene que quitarlos primero o va a dar falsos
   negativos.

**El contraste se calcula, no se mira.** `contrastRatio()` vive en
`src/lib/branding.ts` —una sola fórmula— y `contraste.test.ts` recorre las
combinaciones declaradas en los dos temas exigiendo 4.5:1 (3:1 para íconos y
bordes de control). Los valores se LEEN del CSS: un test que repite los colores
a mano deja de hablar del producto.

**`resolveAccentSet(hex, theme)` aleja el color DEL FONDO** hasta alcanzar el
umbral. Sobre fondo claro alejarse es oscurecer; sobre oscuro, aclarar. La
misma frase sirve para los dos temas — decirla como "oscurecer hasta contrastar
con blanco" fue el bug que ató todo al tema claro. `THEME_SURFACES` es la única
fuente de verdad del color de fondo y hay un test que compara contra el CSS.

**La preferencia de tema va en COOKIE, no en `localStorage`**: el servidor tiene
que saber qué pintar antes de mandar el HTML, o hay un fogonazo blanco en cada
carga.

**Dos intensidades, un solo sistema.** `[data-surface="portal"]` sube radios y
presencia de marca en el portal, y **no puede** redefinir `--bg`, `--bg-panel`
ni ningún token de texto: eso invalidaría las garantías de contraste. El panel
del staff conserva su densidad (`--row-py`, `text-xs/sm/base` intactos) porque
el equipo lo mira ocho horas por día.

**El alumno tiene su propio mundo: "campus"** (2026-09-29). Es un portal de
estudio moderno (referencia: Coderhouse), a todo el ancho y con migas de pan
en cada pantalla. Las rutas del ALUMNO encienden `data-world="campus"`
(`PortalWorld`, lista de exclusión con las rutas del profesor). El bloque NO
redefine texto ni `--bg`: solo agrega `--bg-page` y los radios/sombras, y
`tests/unit/mundo-campus.test.ts` exige contraste también sobre ese fondo.
Las piezas viven en `src/components/portal/campus.tsx`; el detalle, en
`DESIGN.md`.

**La barra lateral es navy (#001b5e) en toda la app y en los dos temas**
(clase `barra-marca`): redefine sus propios tokens para que todo lo de
adentro quede en blanco, y fija `color` porque el texto sin clase hereda el
color ya resuelto de la página. Al agregar colores a `tailwind.config.ts`,
**reiniciá el dev server**: si no, las clases nuevas no se generan y no avisa
nada.

## El portal del profesor (ciclo 014)

**Dos puertas, y un test que las separa.** El staff entra por
`requireCapability`; el profesor, por `requireTeacherPortal`
(`src/lib/portal-api.ts`). No se mezclan en ningún sentido: una ruta de
`api/portal/` con `requireCapability` le estaría exigiendo a un profesor una
capacidad de staff —o no entra nunca, o alguien se la asigna para destrabarlo y
de paso le abre el panel entero—. `tests/unit/route-capabilities.test.ts` falla
si pasa cualquiera de las dos cosas.

**Ausencia = 404, jamás 403.** `teacherReachesCohort()` devuelve un **booleano**
y `teacherCohortDetail()` devuelve **`null`**: quien elige el código de estado
es la ruta. Un 403 confirmaría que la cohorte existe, y eso ya es información
que el profesor ajeno no tenía. Hay un test que exige que
`src/server/teacher-portal.ts` **no contenga ningún `403`** fuera de
comentarios: la regla se rompe con cualquier `if (!puede) return 403` bien
intencionado, y como no hay ninguno para copiar, quien lo agregue tiene que
escribirlo a mano.

**Un dato que el profesor no debe ver no se consulta.** No se consulta, no se
arma y no viaja. El roster del staff hace casi lo mismo que el del portal —
casi: trae correo, teléfono y estado de cuenta. Reusarlo es exactamente cómo un
campo financiero termina en la pantalla equivocada (FR-008). Hay un guard
estructural que prohíbe nombrar columnas de plata o de contacto en ese módulo.

**El alcance incluye la suplencia**: `cohort.teacher_id` ∪
`class_session.teacher_id`. Quien cubrió UNA clase tiene que poder ver su
asistencia.

**Asistencia y grabaciones son de Coordinación** (decisión 2026-10-26). El
portal del profesor las muestra en SOLO LECTURA: la planilla de la clase (quién
vino, quién dejó la marca y cuándo) y la grabación para mirarla. No hay ruta de
escritura en `api/portal/classes/` (la de asistencia solo tiene `GET`; la de
grabación no existe) ni botones en la pantalla;
`tests/unit/portal-profesor-solo-lectura.test.ts` falla si vuelve alguna.
Se escribe solo del lado del staff (`PATCH /api/class-sessions/[id]`,
`.../links`, adjudicación de Zoom). **`attendance.recorded_by`** (migración
0031) sigue: dice qué persona de coordinación dejó o corrigió cada marca. Es
nullable: las marcas viejas no tienen autor, e inventarles uno sería peor.

**Un fallo del correo no se lleva puesta la contraseña.** Invitar crea la
cuenta y RECIÉN DESPUÉS manda el correo. Como devolver una `Response` de error
no revierte la transacción, un fallo del envío dejaba la cuenta creada y la
contraseña perdida —y reintentar generaba otra y volvía a fallar igual—. Hoy
`GrantPortalAccessResult` trae `emailError` y el acceso se entrega igual: la
pantalla muestra la contraseña y dice que hay que dictarla. **Vale con M365
configurado y sin configurar**: una caída de Graph produce el mismo agujero.

## El portal del alumno y el caparazón (ciclos 015 / 021)

**Tres puertas, no dos.** Al staff (`requireCapability`) y al profesor
(`requireTeacherPortal`) se les suma el alumno (`requireStudentPortal`). Son
tres envoltorios y no uno con un parámetro a propósito: un envoltorio único que
decide adentro "¿alumno o profesor?" tiene, por construcción, un camino en el
que la respuesta se elige mal. `tests/unit/route-capabilities.test.ts` falla si
una ruta mezcla dos, y `tests/unit/student-portal.test.ts` guarda la forma del
módulo — sin `403`, sin escrituras, y **toda función exportada recibe
`contactId`**: no existe un camino de lectura que no pase por "¿de quién es
esto?".

**`student-portal.ts` no reusa `student-record.ts`** aunque calculen casi lo
mismo. Casi: el legajo lleva cédula y teléfono, y su estado de cuenta aparece
según una capacidad de STAFF que un alumno nunca va a tener. Hay test.

**El portal tiene la MISMA forma que el panel: barra lateral.** 014 lo había
resuelto con un encabezado angosto y una columna de 768px centrada, pensando en
el profesor de pie en el aula; se ganó el celular y se perdió el escritorio.
Hoy `PortalNav` es barra fija en `md+` y cajón abajo de `md`, con blancos de
44px. `tests/unit/portal-intensidad.test.ts` declara qué superficies encienden
`data-surface="portal"` — hoy el portal y el acceso — y falla si aparece otra
sin declararla.

**Las evaluaciones son por cohorte, no por curso** (`assessment.cohort_id`), y
eso es lo que impide que editar un curso altere una cohorte en marcha. El
precio es que cada cohorte nace vacía, y por eso existe *copiar de otra
cohorte* — copiar, no heredar. La deduplicación es por **nombre normalizado**,
no por `id`: la copia crea filas nuevas, así que el `id` nunca coincide.

## Grabaciones de Zoom (ciclo 030)

- **Zoom solo en `src/lib/zoom`** (constitución 1.6.0): ninguna URL, token ni
  `fetch` a Zoom fuera del adaptador — `tests/unit/zoom-adapter-guard.test.ts`
  falla si aparece. **Solo lectura**: el adaptador no tiene ningún método que
  escriba en Zoom.
- **El reproductor embebido** (constitución 1.7.0) vive SOLO en
  `ZoomRecordingPlayer` (`src/components/portal/zoom-recording-player.tsx`)
  y lo que se embebe lo decide `zoomEmbedUrl()` de `src/lib/zoom/links.ts`
  (https, `zoom.us`/`*.zoom.us`, `/rec/share/` o `/rec/play/`). Cualquier
  otro enlace sigue siendo enlace. Lo usan los portales del alumno y del
  profesor; el panel del staff NO embebe. Siempre lleva "Abrir en Zoom"
  debajo: un iframe de otro origen que falla no se puede detectar.
  `tests/unit/zoom-recording-player.test.ts` guarda las tres cosas.
- **La adjudicación se proyecta sobre `class_session.recording_url`** (+
  `recording_source` = `zoom`|`manual`). Los portales no se tocan: ven la
  grabación por la misma columna de siempre, y una grabación sin adjudicar no
  tiene por dónde llegarles (`tests/unit/portal-grabaciones.test.ts`). **Un
  enlace manual nunca se pisa** y una decisión manual nunca la deshace la
  sincronización.
- **Grabación compartida** (0082): las clases de una grabación viven en
  `zoom_recording_class` (UNIQUE por clase: una clase, una grabación; una
  grabación, N clases). El matcher da `compartida` solo por REUNIÓN, con el
  MISMO inicio exacto y grupos DISTINTOS; cualquier otra cosa sigue `ambigua`
  (PMI con grupos seguidos). Cada clase se decide sola (`veredicto` en
  `assignment.ts`); pegar un enlace a mano en una clase de una compartida
  suelta SOLO esa clase. `zoom_recording.class_session_id` ya no existe.
- **Una corrida por organización**: lease en `zoom_sync_state` (UPDATE … WHERE
  lease vencido), no un advisory lock de sesión. El botón responde 409 si está
  tomado. Ninguna transacción abierta durante el HTTP a Zoom: cada página se
  guarda en su propio `inOrgScope` corto.
- **La periódica** (`src/server/zoom/scheduler.ts`) arranca desde
  `instrumentation-node.ts` solo si `ZOOM_SYNC_INTERVAL_MIN > 0` (**default 0
  = apagada**), nunca en tests ni en `next build`. Quién está vencido lo dice
  la base (`zoom_connection.last_sync_at`), así que sobrevive a reinicios; al
  arrancar, las corridas huérfanas sin lease vigente pasan a `error`.
- **Verificación diaria de borradas** (`src/server/zoom/verify.ts`, migración
  0069): la incremental no vuelve a mirar lo viejo, así que una vez por día
  (misma periódica, marca `zoom_connection.last_verify_at`; botón "Verificar
  en Zoom" en `/grabaciones` → `POST /api/recordings/verify`, 409 si el lease
  está tomado) se re-listan `ZOOM_VERIFY_DAYS` días (default 180, tope 180)
  en tramos de ≤ 30 días. **Si falla CUALQUIER página/aula/conexión no se
  marca ni se borra nada**: un listado parcial nunca es "borrado". Una
  faltante suelta su clase (solo si `recording_source='zoom'` y es su URL),
  queda `sin_clase` recordando la clase (`missing_from_class_session_id`) y se
  borra a los `ZOOM_MISSING_PURGE_DAYS` (default 30). Si vuelve: la
  automática pasa por el matcher; la manual vuelve a su clase solo si está
  libre. Lo reconcilia `src/server/zoom/missing.ts` (por estado, también desde
  la incremental). Nada referencia a `zoom_recording`. **Freno de borrado
  masivo** (`frenoDeBorradoMasivo`, `src/lib/recording-purge.ts`): si un aula
  marcaría ≥ 50 % y ≥ 5 de sus conocidas, o todas con ≥ 3, esa aula no marca
  nada, la conexión no purga y `last_verify_error` lo dice.
- **E2E**: la app de pruebas se levanta SIEMPRE con
  `ZOOM_API_BASE_URL=<app>/api/dev/zoom-mock/v2` y
  `ZOOM_OAUTH_BASE_URL=<app>/api/dev/zoom-mock`; la sección
  `grabaciones-zoom` aborta si `/api/dev/zoom-mock/config` dice que no.

## Correcciones y escolaridad (ciclo 031)

- **Una sola puerta escribe el resultado oficial: `publicarCorreccion()`**
  (`src/server/corrections.ts`). Pasa la anterior a `superseded`, publica, llama
  a `recordResults` con origen `correccion` y espeja la devolución en la
  entrega. **Lanza, no devuelve**: si devolviera un error, la transacción
  quedaría con una versión `published` sin resultado. Quien quiera "publicar"
  por otro lado está abriendo una segunda verdad.
- **Borrador y pendiente NO VIAJAN al alumno.** `correccionesPublicadasDeCursada`
  filtra `published` en el WHERE, y el DTO del alumno no tiene `status` ni
  `reviewComment`: el comentario de quien aprueba es para quien corrigió.
  Editar una publicada crea una versión nueva en trámite; el alumno sigue
  viendo la vigente hasta que la nueva se publique.
  `tests/unit/correcciones-guard.test.ts` guarda las dos cosas.
- **Los atajos son solo para `pass_fail` sin aprobación** (`admiteAtajo()`).
  La celda de la planilla, la del profesor y `PATCH /api/portal/entregas/[id]`
  responden 422 `usar_correccion` en cualquier otra evaluación. El default
  de `recordResults` es el origen `atajo` (el lado seguro); solo
  `publicarCorreccion()` pasa `correccion` y solo ese camino escribe `score`.
  La corrección vieja de la entrega, cuando aplica, igual crea y publica una
  versión.
- **`passed` sigue siendo la verdad de la aprobación** (DV-001 de 010
  revertida de forma compatible): la nota 1–100 deriva `passed` contra el
  mínimo y se muestra, pero no pondera nada.
- **La plantilla se congela con la primera publicación**: cambiar escala,
  mínimo o ejercicios responde 409 `plantilla_congelada` — si no, las notas
  ya publicadas dejarían de sumar contra lo que dicen. Los ejercicios suman
  100 o no hay ejercicios.
- **Quién publica lo decide la ruta, no el módulo**: recibe un booleano
  `puedeAprobar` (la capacidad `correcciones.aprobar`). El profesor nunca la
  tiene, así que en una evaluación con aprobación solo puede enviar.
- **La escolaridad es derivada y pura.** `armarEscolaridad` y
  `renderEscolaridadHtml` (`src/lib/escolaridad.ts`) no leen la base; la
  lectura está en `src/server/transcript.ts`, que **nunca lee cobranza** ni
  importa el legajo (hay test). "Pendiente" (sin resultado oficial) no es
  "No aprobada", y no hay nota final ponderada.
- **La regla de aprobación vive en `src/lib/approval.ts`** para que la
  escolaridad la use sin arrastrar el servidor; `grading.ts` la re-exporta,
  así que los llamadores viejos no cambian.

## Vencimiento de accesos (ciclo 043)

- **Se calcula al LEER, no se revoca.** Un mes calendario después del fin de
  la cohorte (`end_date`; sin ella, la última clase no cancelada; sin
  ninguna, no vence) el alumno deja de ver grabaciones, enlaces de clase,
  material, avisos y los cursos offline que le dio ESA cohorte. Notas,
  asistencia, certificados, escolaridad y legajo no vencen. No hay cron ni
  columna "vencido": `src/lib/access-expiry.ts` decide con fechas.
- **El corte es del servidor.** Vencido = no viaja: `studentCourseDetail`
  ni consulta material ni avisos y vacía `recordingUrl`/`meetingUrl`; los
  cursos offline vencidos responden 404 como si no existieran.
  `tests/unit/vencimiento-de-accesos-estructura.test.ts` obliga a clasificar
  toda ruta nueva de `api/portal/me` como CONTENIDO (vence) o LOGRO (no).
- **Especialización**: madre e hijas vencen juntas, un mes después del ÚLTIMO
  módulo; un módulo sin fecha deja al programa sin vencimiento. La fecha
  manual (`enrollment.access_until`) va en la madre; en una hija, 422.
- **Cursos offline** = cohortes vigentes ∪ accesos directos vigentes
  (`offline_course_grant`, de la PERSONA, con fecha obligatoria, se revoca
  marcando). Gana la fecha más tarde. Un acceso directo da el curso aunque una
  cohorte lo haya quitado. El intento de un curso que llega solo por acceso
  directo se guarda con `enrollment_id` NULL.
- El portal del profesor NO vence.
- Antes de desplegar algo que toque esto: `scripts/accesos-que-vencen.sql`
  lista a quién le vence a una fecha (solo lectura).

## Campañas de marketing (ciclo 045)

- **Un solo camino arma destinatarios**: `candidatosDeAudiencia`
  (`src/server/marketing/audiences.ts`), que SIEMPRE trae si el contacto es de
  prueba (`is_test`) y si tiene baja. `evaluarAudiencia` (vista previa) y
  `destinatariosDeAudiencia` (confirmar) pasan por ahí; el ejecutor solo lee
  las filas congeladas de `marketing_campaign_recipient`.
  `tests/unit/marketing-guard.test.ts` lo fija.
- **A lo sumo una vez**: cada destinatario se reclama (`pendiente → enviando`)
  ANTES de llamar a Graph. Lo que quedó `enviando` tras un reinicio pasa a
  `fallido / interrumpido` y NO se reintenta (decisión P-03). Un 429 vuelve a
  `pendiente` (Graph no lo aceptó) y se reintenta tras `Retry-After`; un 403
  detiene la campaña (`last_error`) y la periódica la retoma.
- **Una campaña `enviando` por organización** (índice único parcial): el cupo
  de Exchange es por buzón. El lease vive en `lease_until`.
- **La baja es en dos pasos** (la página LEE, el botón REGISTRA): los
  escáneres de correo abren los enlaces solos. Es por contacto O por correo
  normalizado (`whereDeBajaActiva`, `src/server/marketing/bajas.ts`), la MISMA
  regla para audiencias y ejecutor. Revertir marca, no borra, y pide
  `marketing.configurar`.
- **El correo operativo no lee bajas**: nada de `src/server/email/**`, envíos
  por grupo ni avisos internos importa `@/server/marketing` (test).
- **Solo `src/server/marketing/send.ts` pasa `sender` a `sendMail`** (el buzón
  de marketing). Los enlaces de baja y de clic son HMAC por destinatario con
  propósitos distintos (`src/lib/marketing/link-token.ts`, clave HKDF de
  `ENCRYPTION_KEY`); un clic solo redirige a una URL guardada de la campaña.
- **El HTML del correo lo arma una sola función** (`renderCampaignEmail`): la
  vista previa, la prueba y el envío real pasan por ahí. Las variables se
  insertan como TEXTO después de interpretar el Markdown.
- Variables: `MARKETING_SEND_PAUSE_MS` (2000 ≈ 30/min; 0 solo en pruebas) y
  `MARKETING_TICK_SEC` (60; 0 = solo al arrancar).

## Variables de entorno

Ver `.env.example` (cada una con guía inline). Las claves: `APP_BASE_URL`,
`DATABASE_URL`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY` (32 bytes base64),
`META_WEBHOOK_VERIFY_TOKEN` (segmento secreto del webhook), `META_APP_SECRET`
(opcional, firma), y para IA:

```bash
OPENROUTER_API_TOKEN=sk-or-...
OPENROUTER_MODEL=anthropic/claude-sonnet-4.5
OPENROUTER_JUDGE_MODEL=anthropic/claude-haiku-4.5   # opcional: juez más barato
```

Para el self-test local existe además el modo de pruebas interno (mocks) —
ver `specs/001-vocero-core/quickstart.md`. Nunca actives mocks en producción.

## Manejo de credenciales (obligatorio)

Cuando una feature necesite una variable/credencial nueva: (1) agrégala a
`.env` como placeholder `REEMPLAZA_...` (append), (2) deja guía inline `#` de
cómo obtenerla, (3) resume en el chat y sigue. `.env` está gitignored; para
deploy, las vars van también en la plataforma de hosting (runtime, no build).

## Definición de Hecho REFORZADA (obligatoria)

"Typecheck + lint + build (+ tests)" es el piso, NO el techo. Una feature no
está "Hecha" hasta correr el **self-test de COMPORTAMIENTO de punta a punta**
(Playwright + mocks: `WA_MOCK_ENABLED=true`, `META_GRAPH_BASE_URL` → wa-mock,
`OPENROUTER_BASE_URL` → ai-mock) y dejarlo verde: flujo real como usuario,
resultado observable, y el camino infeliz degradando sin colgarse. Prohibido
delegar la prueba al usuario. Si algo depende de un LLM/proveedor externo,
todo turno tolera formato inesperado con extracción robusta + reintentos — un
hipo del proveedor nunca tumba el turno. Al detectar un fallo: diagnostica,
corrige y re-verifica tú mismo hasta verde (loop de auto-corrección).

Gate técnico:

```bash
pnpm typecheck && pnpm lint && pnpm build && pnpm test
```

**Con el dev server levantado, el build va a OTRO directorio.** `pnpm build`
escribe en `.next`, que es el mismo que usa `next dev`: los dos procesos se
pisan los chunks y el dev server empieza a tirar `Cannot find module
'./XXXX.js'` en rutas al azar. El error no dice nada sobre la causa y parece
que se perdieron datos, porque las pantallas quedan en 500.

```bash
NEXT_DIST_DIR=.next-build pnpm build   # con `pnpm dev` corriendo
```

`next.config.ts` ya lee `NEXT_DIST_DIR` desde el ciclo 008 justamente por
esto. Si ya pasó: parar el dev server, `rm -rf .next` y volver a levantarlo —
la base no se toca, el estropicio es solo del build.

Guiones E2E por historia en `tests/e2e/*.md`. Parte de ellos ya están
automatizados: con la app viva y los mocks encendidos, `pnpm test:e2e`
(`scripts/e2e-selftest.mjs`) los conduce contra la app real y sale distinto de
cero si algo falla. Al agregar una historia, extiende el arnés en vez de dejar
solo el `.md`.

## Modo Objetivo — Loop SDD

Cuando el dueño da una META (no prompts paso a paso): Discover → Plan →
Execute → Verify → Iterate, de forma autónoma, volviendo solo con el objetivo
verificado en vivo o con un bloqueo real (decisión de producto, credenciales,
acción irreversible/costosa). Agrupa TODAS las preguntas bloqueantes al inicio.
El estado durable son los artefactos SDD en `specs/` (spec/plan/tasks) —
manténlos al día. Invocable como `/loop-sdd <objetivo>`.

## Memoria persistente

Memoria de archivos en `memory/` (índice `memory/MEMORY.md`, cargado por
sesión). Persiste decisiones, gotchas y correcciones; no dupliques lo que el
repo ya registra. Los subagentes con `memory: project` usan
`.claude/agent-memory/`.

## Arquitectura de agentes

1. **Orquestador** = la sesión principal de Claude Code (este CLAUDE.md + skill
   `loop-sdd`).
2. **Subagentes** (`.claude/agents/`): `deploy-ops` (deploy/logs/healthchecks,
   no escribe código de app) · `public-site-builder` (páginas públicas/legales
   y config de paneles externos).
