<!--
SYNC IMPACT REPORT
==================
Versión: 1.11.0 → 1.12.0

Cambios (1.12.0, 2026-12-18, aprobada por el dueño para los cobros en otra
moneda):
  - Principio II, ítem de cotizaciones oficiales AMPLIADO: además de medir el
    objetivo de facturación en USD, las MISMAS cotizaciones (BCU y BCP, tras el
    mismo adaptador `src/lib/fx`) precargan la cotización de un cobro registrado
    en una moneda distinta a la de la venta. Condiciones nuevas: (h) la
    cotización usada se CONGELA en el pago (`payment.fx_*`) y nunca se recalcula
    después: un saldo no cambia porque el banco publique otro día; (i) la
    persona puede corregirla (queda marcada «manual»); (j) la pantalla dice qué
    cotización se tomó, de qué banco y de qué día. (f) se amplía: no se llama a
    nadie mientras no haya un objetivo cargado NI se registre un cobro en otra
    moneda; para el cobro, la actualización corre bajo demanda y solo si falta
    la cotización pedida o está vieja. Sin cambios en (a)–(e) y (g).
  Bump: MINOR — misma dependencia, nuevo uso.

Versión anterior: 1.10.0 → 1.11.0

Cambios (1.11.0, 2026-12-03, aprobada por el dueño para el objetivo de
facturación en USD):
  - Principio II, nuevo ítem: cotizaciones oficiales de moneda (Frankfurter).
    La instancia lee, para convertir a USD las facturas en UYU y PYG, la
    cotización oficial del Banco Central del Uruguay (BCU) y del Banco Central
    del Paraguay (BCP) por la API pública de Frankfurter. Condiciones (a)–(g):
    (a) tras UN solo adaptador, `src/lib/fx` (ninguna URL ni `fetch` a
    Frankfurter fuera de él; lo fija un test); (b) solo lectura y sin
    credenciales: manda únicamente la moneda y las fechas, jamás datos de la
    organización, de personas ni montos; (c) lo traído se GUARDA (`fx_rate`) y
    manda sobre la fuente: si Frankfurter cae se usa la última cotización
    guardada y la pantalla dice de qué día es; (d) una cotización fuera de un
    rango verosímil se descarta; (e) la pantalla del objetivo muestra siempre qué
    cotización usa, de qué banco y de qué día; (f) es OPCIONAL: sin objetivo
    cargado no se llama a nadie, y `FX_API_BASE_URL` permite una instancia propia
    de Frankfurter; (g) los tests y entornos de prueba JAMÁS llaman a Frankfurter
    real.
  Bump: MINOR — nueva dependencia externa opcional de solo lectura, mismo patrón
  que Zoom, Vimeo y Web Push.

Plantillas dependientes: plan/spec/tasks — ✅ compatibles. CLAUDE.md — ✅
viñeta de Soberanía actualizada en el mismo cambio.

Versión anterior: 1.9.0 → 1.10.0

Cambios (1.10.0, 2026-11-05, propuesta para el aviso push del portal del
alumno; PENDIENTE DE RATIFICAR por el dueño):
  - Principio II, nuevo ítem: Web Push (avisos del portal). El navegador del
    alumno elige su servicio de push (Apple, Google o Mozilla) y el servidor le
    escribe con una identidad VAPID PROPIA de la instancia. Condiciones (a)–(f):
    (a) OPCIONAL: sin claves VAPID el push queda apagado y todo funciona igual;
    (b) tras UN solo adaptador, `src/lib/push` (`web-push` no se importa en
    otro lado; lo fija un test); (c) sin cuentas, tokens ni paneles de
    terceros: solo el par VAPID propio, con la clave privada solo en el
    servidor; (d) el aviso es mínimo —título, frase corta y destino dentro de
    la app—, jamás notas ni montos, porque la pantalla bloqueada es visible;
    (e) un fallo del envío JAMÁS deshace la acción de negocio que lo disparó;
    (f) los tests y entornos de prueba JAMÁS llaman a un servicio de push real.
  Bump: MINOR — nueva dependencia externa opcional, mismo patrón que Zoom y
     Vimeo.

Versión anterior: 1.8.0 → 1.9.0

Cambios (1.9.0, 2026-10-27, aprobada por el dueño para la asistencia
sugerida desde Zoom):
  - Principio II, ítem 5 (Zoom): se AMPLÍA la lectura de Zoom a los
    reportes de participantes de reuniones YA TERMINADAS de las cuentas del
    negocio, por el mismo adaptador `src/lib/zoom` y las mismas
    credenciales, para PROPONER la asistencia de una clase con confirmación
    humana. Condiciones (a)–(g): solo lectura; la sugerencia jamás escribe
    asistencia sola (confirma o corrige alguien del equipo con la capacidad
    de asistencia, y la marca guarda su autor); se guarda lo mínimo y el
    detalle crudo se purga a los 180 días; los nombres aprendidos son de la
    organización y se pueden olvidar; nada viaja a los portales; es
    opcional; tests y entornos de prueba jamás llaman a Zoom real.
  - Principio II, ítem 5: los scopes de solo lectura suman "leer los
    reportes de reuniones pasadas y sus participantes"; siguen prohibidos
    los de escritura, borrado y los de crear, editar o administrar
    reuniones.
  Bump: MINOR — expansión material del uso de una dependencia ya permitida,
  sin dependencias nuevas; mismo criterio que 1.5.0, 1.7.0 y 1.8.0. La
  viñeta del instalador no cambia (misma app, un permiso más).

Plantillas dependientes: plan/spec/tasks — ✅ compatibles (sin secciones
nuevas). CLAUDE.md — ✅ viñeta de Soberanía actualizada en el mismo cambio.

Versión anterior: 1.7.0 → 1.8.0

Cambios (1.8.0, 2026-10-22, aprobada por el dueño para la spec 045):
  - Principio II, ítem 3 (Microsoft 365 / Graph): se AMPLÍA el uso a
    CAMPAÑAS DE CORREO a contactos PROPIOS de la organización (leads y
    exalumnos llegados por sus formularios, WhatsApp o inscripciones), por el
    mismo adaptador `src/lib/m365`, desde un buzón de marketing SEPARADO del
    operativo y acotado por la misma ApplicationAccessPolicy. Condiciones:
    baja obligatoria en cada correo (enlace firmado, sin login) que toda
    campaña futura respeta y que NO corta el correo operativo; tope de 500
    destinatarios por campaña; envío de a uno; `is_test` jamás recibe
    campañas. Las imágenes de campaña van al almacenamiento propio del
    servidor. Ninguna dependencia externa nueva.
  - Principio VIII: se ACOTA "no es plataforma de marketing masivo". Quedan
    PERMITIDAS las campañas segmentadas a contactos propios cuyo fin es
    convertir leads y reactivar exalumnos. Siguen PROHIBIDOS la difusión a
    terceros (listas compradas, scraping), los constructores visuales de
    flujos genéricos y el broadcast de WhatsApp fuera de plantillas aprobadas.
  Bump: MINOR — expansión material del uso de una dependencia ya permitida y
  acotación de una exclusión, sin redefinir principios ni agregar
  dependencias; mismo criterio que 1.5.0 y 1.7.0.

Plantillas dependientes: plan/spec/tasks — ✅ compatibles (sin secciones
nuevas). CLAUDE.md — ⚠ actualizar la viñeta de Soberanía al implementar 045.

Versión anterior: 1.6.0 → 1.7.0

Cambios (1.7.0, 2026-10-09):
  - Principio II, ítem 5: el alcance de Zoom se AMPLÍA para que el NAVEGADOR
    cargue el reproductor oficial de grabaciones de Zoom en un iframe, en los
    portales del alumno y del profesor, para una grabación ya adjudicada a la
    clase (`class_session.recording_url`). Mismo criterio que el ítem 4
    (Vimeo): solo el navegador lo carga; el servidor NO descarga, retransmite
    ni almacena video; tras UN componente
    (`src/components/portal/zoom-recording-player.tsx`) con una lista de
    permitidos (https, `zoom.us`/`*.zoom.us`, `/rec/share/` o `/rec/play/`);
    una clase sin enlace de Zoom funciona igual (queda el enlace de siempre).
    Sin credenciales ni scopes nuevos. El panel del staff no embebe.
  - Principio II: la viñeta de adaptadores nombra el componente único del
    reproductor de Zoom.
  Bump: MINOR — expansión material del alcance de una dependencia ya
  permitida (un host de Zoom pasa a cargarse en el navegador del alumno), sin
  redefinir principios; mismo criterio que 1.5.0 (M365). No es PATCH porque
  cambia lo que la constitución permite, no solo su redacción.

Plantillas dependientes: plan/spec/tasks — ✅ compatibles (sin secciones nuevas).
Sin Content-Security-Policy en la app: no hay `frame-src` que ampliar.

Versión anterior: 1.5.0 → 1.6.0

Cambios (1.6.0, 2026-10-09):
  - Principio II: se AGREGA Zoom (API REST v2) como quinta dependencia de
    runtime permitida, para LEER las grabaciones en la nube de las cuentas
    del negocio y adjudicar su enlace a las clases (feature
    030-grabaciones-zoom). Adaptador único `src/lib/zoom`; Server-to-Server
    OAuth con scopes de solo lectura; credenciales cifradas AES-256-GCM,
    nunca al cliente ni a logs, solo últimos 4; el CRM no descarga ni
    almacena video (mismo criterio que Vimeo); opcional — sin Zoom el CRM
    funciona idéntico; tests y mocks jamás llaman a Zoom real.
  - Principio II: la viñeta del instalador suma "(opcional) una app
    Server-to-Server OAuth de Zoom por cuenta"; la de adaptadores nombra
    `src/lib/m365` y `src/lib/zoom`.
  - Restricciones de Plataforma: "Aislamiento de integraciones" nombra los
    mismos adaptadores.
  - Retoma la DV-001 de la idea 018 (resuelta: enmienda + opcional con
    degradación). Crear reuniones en Zoom sigue FUERA (requeriría scopes de
    escritura y otra enmienda).
  Bump: MINOR — amplía la lista cerrada del Principio II sin redefinir
  principios existentes.

Plantillas dependientes: plan/spec/tasks — ✅ compatibles (sin secciones nuevas).
TODOs diferidos: webhook `recording.completed` (fuera de esta enmienda; si se
agrega, no requiere enmienda nueva: misma dependencia y adaptador, pero sí
un secreto más por conexión).

Versión anterior: 1.4.0 → 1.5.0

Cambios (1.5.0, 2026-10-08):
  - Principio II, ítem 3: el alcance de Microsoft 365 / Graph se AMPLÍA del
    correo transaccional a alumnos al correo de derivación interna a áreas
    del staff que no usan el CRM (feature 029-agente-por-areas). Sin servicio
    externo nuevo; mismo adaptador. Se nombra a los profesores (ya recibían
    el acceso al portal desde 014) y se fija que `is_test` no envía correo.
    Permisos: Q1 resuelta por el dueño (2026-10-08) — solo `Mail.Send`, sin
    `Mail.ReadWrite`; sin permisos nuevos en Entra ID.
  Bump: MINOR — amplía el alcance de una dependencia ya permitida sin
  redefinir principios.

Cambios (1.4.0, 2026-09-25):
  - Principio II: se AGREGA el reproductor embebido de Vimeo como cuarta
    dependencia de runtime permitida, para los videos de los cursos offline
    que la academia YA aloja en Vimeo. Solo el NAVEGADOR carga el iframe
    oficial (`player.vimeo.com`): el servidor no llama a Vimeo, no hay tokens
    ni credenciales de API y el CRM no almacena video. Aislado tras UN
    componente; un curso sin video sigue funcionando. Decisión del dueño del
    producto (feature cursos-offline, export v2).
  Bump: MINOR (1.3.0 → 1.4.0) — amplía la lista cerrada del Principio II sin
  redefinir principios existentes.

Cambios (1.3.0, 2026-08-17):
  - Principio II: se AGREGA Microsoft 365 / Microsoft Graph como tercera
    dependencia de runtime permitida, para correo transaccional a alumnos
    (términos de licencia ATC y bienvenida a la cohorte), tras el adaptador
    `src/lib/m365`. Se elimina "servicios de email" de la lista de prohibidos
    y se suma la credencial de M365 a los requisitos del instalador. Decisión
    del dueño del producto; se documenta el requisito de acotar el buzón con
    ApplicationAccessPolicy.
  Bump: MINOR (1.2.0 → 1.3.0) — amplía la lista cerrada del Principio II sin
  redefinir principios existentes.

Cambios (1.2.0):
  - Título y descripción del producto: CadIT CRM (CRM de WhatsApp con agente de
    IA, open source MIT, self-hosted, gratuito; una instancia = un negocio).
  - Principio II "Soberanía / Self-Hosted" → ENDURECIDO: se elimina la excepción
    de almacenamiento de objetos S3-compatible; lista cerrada de dependencias
    externas en runtime (WhatsApp Cloud API + proveedor LLM opcional vía
    adaptador OpenRouter-compatible); prohibición explícita v1 de S3/R2, email,
    Stripe y Google; requisitos mínimos del instalador fijados.
  - Principio VIII "Foco Vertical" → definido: CRM de conversaciones y leads de
    WhatsApp que las agencias despliegan para negocios.
  - Principios I, III, IV, V, VI, VII y IX: íntegros (sin cambio semántico).
  - Governance: Ratified / Last Amended = 2026-07-09.

Bump: MINOR (1.1.0 → 1.2.0) — expansión material del Principio II y definición
del Principio VIII; sin eliminaciones ni redefiniciones incompatibles.

Plantillas dependientes:
  - .specify/templates/plan-template.md — ✅ compatible (Constitution Check
    genérico; los gates se evalúan contra esta versión).
  - .specify/templates/spec-template.md — ✅ compatible (sin secciones nuevas).
  - .specify/templates/tasks-template.md — ✅ compatible.
  - CLAUDE.md — ⚠ se personaliza para el usuario final del repo en la fase de
    implementación (tarea planificada de la feature 001).

TODOs diferidos: ninguno.
-->

# CadIT CRM Constitution

CadIT CRM es un CRM de WhatsApp con agente de IA, open source (MIT), self-hosted y
gratuito, diseñado para que las agencias de IA lo desplieguen en el VPS de sus
clientes: una instancia = un negocio. Esta constitución define las reglas no
negociables del producto. Aplica a todas las fases del flujo de trabajo (specify,
plan, tasks, implement). Cualquier conflicto entre una decisión de implementación y
esta constitución SE RESUELVE A FAVOR de esta constitución.

## Core Principles

### I. Seguridad de Datos Primero (NO NEGOCIABLE)

La protección de datos es la primera responsabilidad del sistema, por encima de
velocidad de entrega o conveniencia de desarrollo.

- Tokens, credenciales y secretos sensibles NUNCA se exponen al cliente (navegador,
  app, respuestas de API) ni se escriben en logs, trazas o mensajes de error.
- Todo secreto se almacena cifrado en reposo. Las claves de cifrado se gestionan
  fuera del código fuente y fuera del control de versiones.
- Si el producto es multi-tenant, todo dato de un tenant está aislado de los demás:
  ninguna consulta, endpoint o tarea en segundo plano debe devolver o modificar datos
  de un tenant distinto al del solicitante. El aislamiento se aplica por defecto.

**Rationale**: Una fuga de credenciales o un cruce de datos entre clientes es un
fallo catastrófico e irreversible; prevenirlo siempre cuesta menos que remediarlo.

### II. Soberanía / Self-Hosted (ENDURECIDO)

CadIT CRM opera completo sobre la infraestructura del operador. La lista de
dependencias externas en runtime es CERRADA:

- Dependencias externas permitidas en runtime, ÚNICAMENTE:
  1. **WhatsApp Cloud API** (Meta Graph API) — el canal es la razón de ser del
     producto.
  2. **El proveedor LLM**, opcional, accedido EXCLUSIVAMENTE a través del adaptador
     OpenRouter-compatible (`OPENROUTER_BASE_URL` / `OPENROUTER_MODEL`). Sin token
     configurado, el producto funciona como CRM sin agente de IA.
  3. **Microsoft 365 / Microsoft Graph**, para el envío de correo
     transaccional a alumnos y profesores (términos de licencia ATC,
     bienvenida a la cohorte, acceso al portal) **y para el correo de
     derivación interna que el agente de IA envía a las áreas del propio
     negocio que no operan el CRM (p. ej. Ventas y Soporte), con el resumen
     del caso y la transcripción de la conversación**, accedido EXCLUSIVAMENTE
     a través del adaptador `src/lib/m365`. Autenticación por client
     credentials contra Entra ID; el buzón emisor DEBE estar acotado con una
     `ApplicationAccessPolicy` de Exchange Online, porque los permisos de
     aplicación de correo (`Mail.Send`) sin
     acotar habilitan operar sobre CUALQUIER buzón del tenant. Las
     conversaciones de prueba (`is_test`) JAMÁS envían correo.
     **Además (1.8.0), campañas de correo a contactos PROPIOS** de la
     organización (leads y exalumnos que llegaron por sus formularios,
     WhatsApp o inscripciones), por el mismo adaptador, con estas
     condiciones NO negociables: (a) salen de un buzón de marketing SEPARADO
     del buzón de los correos operativos, incluido en la misma
     `ApplicationAccessPolicy`; (b) cada correo lleva un enlace de baja
     firmado que funciona sin iniciar sesión, la baja se registra en el
     contacto y TODA campaña posterior la respeta, y una baja de marketing
     NUNCA impide el correo operativo; (c) tope de 500 destinatarios por
     campaña y envío de a uno; (d) los contactos y conversaciones de prueba
     JAMÁS reciben campañas. Las imágenes de una campaña se guardan en el
     almacenamiento propio del servidor; no se agrega ningún servicio externo
     de envío ni de alojamiento.
  4. **El reproductor embebido de Vimeo**, para los videos de los cursos offline
     que la academia ya aloja en Vimeo. ÚNICAMENTE el navegador carga el iframe
     oficial del reproductor (`player.vimeo.com`): el servidor NO llama a Vimeo,
     NO hay tokens ni credenciales de API y el CRM NO almacena ni retransmite
     video. Se aísla tras UN solo componente de UI; un curso sin video funciona
     igual.
  5. **Zoom (API REST v2)**, para LEER las grabaciones en la nube de las
     cuentas de Zoom del propio negocio y adjudicar su enlace a las clases,
     accedido EXCLUSIVAMENTE a través del adaptador `src/lib/zoom`.
     Autenticación por Server-to-Server OAuth (account credentials) con
     scopes de SOLO LECTURA (listar grabaciones en la nube, listar usuarios
     y, desde 1.9.0, leer los reportes de reuniones pasadas y sus
     participantes); ningún scope de escritura ni de borrado, y ninguno para
     crear, editar o administrar reuniones. Las credenciales
     (Account ID, Client ID, Client Secret) se almacenan cifradas en reposo
     (AES-256-GCM, `lib/crypto`), NUNCA viajan al cliente ni a logs, y solo se
     muestran sus últimos 4 caracteres. El CRM NO descarga, almacena ni
     retransmite video: una grabación es un ENLACE a la nube de Zoom, igual
     que el principio del reproductor de Vimeo. Es OPCIONAL: sin conexiones de
     Zoom configuradas el CRM funciona idéntico y la grabación se carga a mano.
     Los tests y los entornos de prueba JAMÁS llaman a la API real de Zoom
     (mock tras el gate de desarrollo).
     **Además, el reproductor oficial de grabaciones de Zoom**, para que el
     alumno y el profesor vean en el portal la grabación ya adjudicada a la
     clase. ÚNICAMENTE el navegador carga el iframe del enlace de grabación
     (`https`, `zoom.us` o un subdominio, rutas `/rec/share/` o
     `/rec/play/`): el servidor NO descarga, retransmite ni almacena video y
     no usa credenciales para esto. Se aísla tras UN solo componente de UI;
     una clase sin enlace de Zoom funciona igual (se muestra el enlace).
     **Además, desde 1.9.0, la asistencia sugerida desde Zoom**: el CRM
     puede LEER, por el mismo adaptador y las mismas credenciales, el reporte
     de participantes de una reunión YA TERMINADA de las cuentas del negocio,
     para PROPONER la asistencia de esa clase. Condiciones: (a) solo
     lectura; (b) la sugerencia JAMÁS escribe asistencia por sí sola: solo
     una persona del equipo con la capacidad de asistencia la confirma o la
     corrige, y la marca guarda su autor; (c) se guarda lo mínimo —nombre
     visible, correo si Zoom lo informa, identificadores de Zoom y horarios
     de entrada y salida—, nunca IP, ubicación ni datos del dispositivo, y el
     detalle crudo se purga a los 180 días; (d) los nombres aprendidos son de
     la organización y se pueden olvidar; (e) nada de esto viaja a los
     portales; (f) es OPCIONAL: sin Zoom, sin plan que incluya reportes o sin
     el permiso, la asistencia se pasa a mano como siempre; (g) los tests y
     entornos de prueba JAMÁS llaman a Zoom real.
- **Web Push (desde 1.10.0)**: el portal del alumno puede mandar avisos al
  dispositivo que los activó, por el servicio de push que elija su navegador
  (Apple, Google o Mozilla), con una identidad VAPID propia de la instancia.
  Condiciones: (a) OPCIONAL —sin claves el push queda apagado—; (b) tras UN solo
  adaptador, `src/lib/push`; (c) sin cuentas ni tokens de terceros, y la clave
  privada solo vive en el servidor; (d) el aviso es mínimo (título, frase corta
  y destino dentro de la app), nunca notas ni montos; (e) un fallo del envío
  jamás deshace la acción que lo disparó; (f) los tests JAMÁS llaman a un
  servicio de push real.
- **Cotizaciones oficiales (desde 1.11.0)**: para medir el objetivo de
  facturación en USD, la instancia lee la cotización oficial del BCU (UYU) y del
  BCP (PYG) por la API pública de Frankfurter. Condiciones: (a) tras UN solo
  adaptador, `src/lib/fx`; (b) solo lectura y sin credenciales: manda la moneda
  y las fechas, nunca datos propios; (c) lo traído se guarda y manda sobre la
  fuente —si cae, se usa la última cotización guardada—; (d) lo absurdo se
  descarta; (e) la pantalla dice qué cotización usa, de qué banco y de qué día;
  (f) OPCIONAL, con `FX_API_BASE_URL` para una instancia propia; (g) los tests
  JAMÁS llaman a Frankfurter real. Desde 1.12.0 también precarga la cotización
  de un cobro en otra moneda: (h) se congela en el pago y no se recalcula; (i)
  es editable y entonces queda «manual»; (j) la pantalla dice banco y día.
- **PROHIBIDO en v1**: almacenamiento de objetos externo (S3/R2), Stripe u otro
  billing, y servicios de Google. Cualquier feature que los requiera queda fuera
  del alcance de v1.
- El instalador solo necesita: un VPS con Coolify o Docker, un dominio,
  credenciales de Meta, (opcional) un token de OpenRouter, las credenciales
  de M365 para el envío de correo y (opcional) una app Server-to-Server
  OAuth de Zoom por cuenta para las grabaciones. Nada más (el reproductor de
  Vimeo no requiere credenciales).
- Las funciones core —autenticación y base de datos— corren self-hosted (Better
  Auth + PostgreSQL propios de la instancia).
- Las integraciones externas permitidas se aíslan tras adaptadores dedicados
  (cliente Graph API propio; adaptador LLM; adaptador `src/lib/m365`;
  adaptador `src/lib/zoom`; componente único del reproductor de Vimeo;
  componente único del reproductor de grabaciones de Zoom; adaptador
  `src/lib/push`; adaptador `src/lib/fx`) para
  no acoplar el dominio a ellas.

**Rationale**: El producto se regala para que agencias lo desplieguen en VPS de
clientes; cada dependencia externa adicional es un costo, un punto de fallo y una
fuga de soberanía que rompe la promesa "gratis y tuyo".

### III. Multi-Tenancy Real

El sistema sirve a organizaciones independientes desde una sola instancia lógica.
En CadIT cada instancia sirve a UN negocio, pero el modelo de datos es
multi-tenant real (organización del plugin de auth) para mantener el aislamiento
exigible y no cerrar la puerta a evoluciones.

- Cada organización (tenant) gestiona sus propios usuarios, roles y permisos.
- El identificador de tenant (`organization_id`) es un parámetro de primer nivel en
  el modelo de datos y en la capa de acceso a datos, no un campo opcional añadido a
  posteriori. Toda tabla de dominio lo lleva NOT NULL e indexado org-first.

**Rationale**: Multi-tenancy diseñado desde el inicio evita reescrituras costosas y
hace cumplible el aislamiento del Principio I.

### IV. Idempotencia en Integraciones Externas

Todo evento entrante de un sistema externo (webhooks, callbacks, notificaciones de
terceros) se procesa de forma idempotente.

- Recibir el mismo evento dos o más veces NO duplica efectos observables (mensajes
  reenviados, registros duplicados, acciones del agente repetidas).
- Cada evento entrante se identifica de forma única (p. ej. `wa_message_id` UNIQUE)
  y su procesamiento se registra para detectar y descartar reintentos.

**Rationale**: Los proveedores externos reintentan entregas por diseño; sin
idempotencia, los reintentos corrompen datos y generan acciones duplicadas.

### V. Calidad Verificable Antes de "Hecho" (NO NEGOCIABLE)

Ninguna tarea se considera terminada sin pasar verificación.

- "Hecho" requiere, como mínimo: comprobación de tipos, lint y build; y tests donde
  apliquen al alcance de la tarea.
- Lo que NO se pueda verificar automáticamente se marca explícitamente como
  "pendiente de verificación humana"; no se reporta como completado sin esa marca.
- No se reporta una tarea como terminada describiendo que "debería funcionar": o pasa
  la verificación, o se declara su estado real (incluyendo fallos).

**Rationale**: La verificación automática es la única definición de "hecho" que no
depende de optimismo.

### VI. Specs Antes de Código

Ninguna feature se implementa sin una especificación previa.

- La especificación describe el comportamiento observable por el usuario, no la
  implementación.
- El orden del flujo es specify → plan → tasks → implement; el código de una feature
  no comienza antes de existir su spec.
- Correcciones triviales y cambios sin comportamiento observable nuevo (typos,
  formato, refactors internos sin cambio de contrato) están exentos.

**Rationale**: Especificar el comportamiento observable antes de codificar previene
retrabajo y mantiene alineadas todas las fases del flujo.

### VII. Trazabilidad de Decisiones

Las decisiones tomadas sin contexto suficiente se documentan para revisión humana.

- Cuando una decisión se toma con información incompleta o supuestos no confirmados,
  se registra de forma visible (en el spec, el plan, el PR o un marcador
  `NEEDS CLARIFICATION` / TODO con responsable), no se entierra en el código.
- Los supuestos que condicionan el comportamiento se hacen explícitos para que un
  humano pueda revisarlos y revertirlos.

**Rationale**: Las decisiones implícitas bajo incertidumbre son la principal fuente
de deuda oculta; hacerlas visibles permite corregirlas a tiempo.

### VIII. Foco Vertical — CRM de Conversaciones y Leads de WhatsApp

Es un CRM de conversaciones y leads de WhatsApp que las agencias despliegan para
negocios. No es plataforma de marketing masivo, ni constructor visual de flujos, ni
herramienta de scraping. Lo que no ayude a *atender, organizar y convertir
conversaciones de WhatsApp de UN negocio* se rechaza.

- El modelo de datos y los flujos MUST reflejar ese dominio: contactos que escriben
  por WhatsApp, conversaciones con ventana de 24h, leads en un pipeline, un agente
  de IA que atiende con el conocimiento del negocio y escala a humanos.
- WhatsApp Cloud API es el canal; el producto es el CRM. Features de canal que no
  sirvan a atender/organizar/convertir (broadcast masivo, scraping de números,
  flujos visuales genéricos) quedan FUERA del alcance de v1.
- (1.8.0) Las **campañas segmentadas a contactos propios** del negocio, cuyo fin
  es convertir leads y reactivar exalumnos, SÍ sirven al foco y están
  permitidas, con las condiciones del Principio II (baja obligatoria, tope por
  campaña, buzón separado). Siguen PROHIBIDOS: la difusión a terceros (listas
  compradas o importadas sin relación previa, scraping), los constructores
  visuales de flujos genéricos y el envío masivo de WhatsApp fuera de
  plantillas aprobadas por Meta.
- Toda feature MUST servir a la agencia que despliega o al negocio que opera UNA
  instancia. Lo que solo sirva a una plataforma centralizada (billing, planes,
  multi-instancia) queda FUERA.

**Rationale**: Un foco vertical explícito mantiene el modelo de datos alineado con el
negocio real y da un criterio claro para aceptar o rechazar alcance.

### IX. Verificación de Comportamiento en Vivo (NO NEGOCIABLE)

Complementa el Principio V. TODA feature con comportamiento observable —UI web,
mensajería, API o integración externa— se verifica ejerciendo ese comportamiento como
lo haría un usuario real antes de declararse "Hecha". El gate técnico (Principio V) es
el piso, no el techo.

- **Self-test + loop por el implementador (self-improvement loop).** Tras implementar,
  quien implementa ejecuta el self-test E2E —camino feliz Y camino infeliz (degradación
  sin colgarse)— y, si algo falla, diagnostica, corrige y re-verifica él mismo hasta
  verde. No se entrega trabajo a medio verificar ni se delega la prueba funcional al
  dueño. Lo único delegable a verificación humana es lo intrínsecamente no verificable
  por herramientas (juicio visual, aprobación de un tercero), marcado explícitamente.
- **Se conduce la interfaz real.** Navegador vía Playwright para features de UI; la línea
  del canal (p. ej. una API de WhatsApp de prueba) para mensajería; llamadas a la API
  donde esa sea la superficie. No basta con tipos/lint/build, ni con que un endpoint
  devuelva 2xx, ni con inspeccionar la base de datos: se observa el resultado de cara al
  usuario.
- **Local primero, nube después.** Si el comportamiento puede reproducirse en `localhost`
  —incluyendo integraciones externas vía túnel (p. ej. ngrok + handshake del webhook desde
  el panel del proveedor)—, SHOULD probarse ahí antes de desplegar. El deploy a la nube se
  reserva para lo que el entorno local no pueda reproducir, porque desplegar consume tiempo
  y reduce la agilidad del ciclo.
- **Guardarraíles con herramientas no oficiales.** Cuando la prueba use herramientas no
  oficiales vinculadas a un número/cuenta real, MUST respetarse reglas duras: enviar solo a
  destinatarios de una allowlist, NUNCA mensajes en ráfaga (anti-flood obligatorio), y
  minimizar el volumen. La integridad de la cuenta del operador es un activo a proteger, en
  línea con el Principio I.

**Rationale**: El gate técnico no detecta que un agente "se calló", que una tarjeta no
llegó como un solo mensaje, o que un botón de UI no disparó nada — eso solo aparece
ejerciendo el flujo real. Y el valor del paso no está solo en detectar el fallo sino en
cerrarlo: el implementador itera hasta verde en vez de devolver trabajo a medias. Probar
en local primero mantiene el ciclo ágil; y sin guardarraíles duros, una prueba con
herramientas no oficiales podría provocar un baneo irreversible.

## Restricciones de Plataforma y Seguridad

Estas restricciones derivan de los Principios I y II y son verificables en revisión:

- **Gestión de secretos**: los secretos se inyectan vía configuración de entorno o un
  gestor de secretos; nunca se comprometen a control de versiones.
- **Cifrado en reposo**: credenciales y datos sensibles se almacenan cifrados; el
  almacenamiento en claro de secretos es una violación.
- **Frontera de tenant**: la capa de acceso a datos exige el identificador
  de tenant; cualquier acceso que pueda omitirlo requiere justificación explícita.
- **Aislamiento de integraciones**: las dependencias de APIs externas se
  acceden a través de adaptadores dedicados (cliente Graph API propio,
  adaptador LLM OpenRouter-compatible, `src/lib/m365`, `src/lib/zoom`), no
  dispersas por el dominio.
- **Instancia pública endurecida**: las rutas de mock/desarrollo devuelven 404
  incondicional en producción; el registro se cierra tras la primera organización
  (salvo habilitación explícita); los entornos de prueba internos JAMÁS alcanzan la
  API real de WhatsApp.

## Flujo de Desarrollo y Puertas de Calidad

- **Orden del flujo**: specify → plan → tasks → implement. Cada fase consume el
  artefacto de la anterior.
- **Puerta constitucional (Constitution Check)**: el plan de cada feature evalúa el
  cumplimiento de estos principios antes de la Fase 0 y se re-evalúa tras el diseño de
  la Fase 1. Las violaciones se registran y justifican en Complexity Tracking o se
  eliminan.
- **Puerta de calidad (Definición de "Hecho")**: tipos + lint + build en verde, y
  tests donde apliquen; lo no verificable automáticamente se marca como pendiente de
  verificación humana (Principio V). Para features con comportamiento observable de cara
  al usuario, "Hecho" exige además el self-test de comportamiento en vivo ejecutado por el
  implementador, con sus guardarraíles (Principio IX).
- **Trazabilidad**: decisiones bajo incertidumbre y supuestos se documentan de forma
  visible (Principio VII), no en comentarios enterrados.

## Governance

Esta constitución es la autoridad máxima del proyecto. Prevalece sobre cualquier otra
práctica, convención o preferencia; ante un conflicto, gana la constitución.

- **Procedimiento de enmienda**: toda enmienda se propone por escrito describiendo el
  cambio y su motivación, se aprueba por el responsable del proyecto y se registra en
  el control de versiones junto con el Sync Impact Report actualizado.
- **Política de versionado** (semantic versioning de la constitución):
  - **MAJOR**: eliminación o redefinición incompatible de un principio o de la
    gobernanza.
  - **MINOR**: adición de un principio/sección nueva o expansión material.
  - **PATCH**: aclaraciones, correcciones de redacción y refinamientos no semánticos.
- **Revisión de cumplimiento**: cada PR y cada revisión de diseño verifican el
  cumplimiento de estos principios. La complejidad que viole un principio debe
  justificarse; si no, debe eliminarse.
- **Propagación**: al enmendar la constitución se revisan y, si procede, se actualizan
  las plantillas dependientes (plan, spec, tasks).

**Version**: 1.12.0 | **Ratified**: 2026-07-09 | **Last Amended**: 2026-12-18
