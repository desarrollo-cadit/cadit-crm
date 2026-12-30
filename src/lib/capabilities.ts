/**
 * 012 (T002) — Capacidades: qué puede hacer cada rol, dicho una sola vez.
 *
 * Hasta acá la autorización era **una** comparación repartida por el código:
 * `role === "soporte"`. Alcanzaba con una audiencia y dos niveles de acceso.
 * Con alumnos y profesores entrando (fases 014 y 015), "quién puede qué" pasa
 * a tener demasiadas combinaciones para resolverlo con comparaciones sueltas.
 *
 * La lista es CERRADA y tipada a propósito (DV-003): el compilador rechaza una
 * capacidad inventada. Los roles, en cambio, serán configurables en base
 * (fase 4) — lo que se prueba vive en código, lo que se edita vive en la base.
 */

export const CAPABILITIES = [
  // Académico
  "academico.ver",
  "academico.editar",
  "asistencia.ver",
  "asistencia.editar",
  "evaluacion.ver",
  "evaluacion.editar",
  /**
   * 031 (DV-006) — Publicar la corrección que mandó un profesor en una
   * evaluación que "requiere aprobación". Quien además tiene
   * `evaluacion.editar` publica directo sus propias correcciones. Soporte no
   * la recibe (ver `sinAprobarCorrecciones`): aprobar una nota es decidir
   * sobre la cursada de un alumno.
   */
  "correcciones.aprobar",
  "certificados.emitir",
  /**
   * 2026-10-26 (decisión del dueño) — Asignar y quitar licencias de software:
   * las individuales de cada alumno, las de todo el grupo y el correo al que
   * va la licencia. Es tarea de SOPORTE, que instala y da de alta las
   * licencias; hasta acá colgaba de `academico.editar` y la operaba
   * coordinación. Coordinación sigue VIENDO qué licencia tiene cada alumno
   * (`academico.ver`) pero no la cambia (ver `sinGestionarLicencias`).
   * El catálogo de programas sigue en `academico.editar`: es catálogo, no
   * asignación. Las sincronizaciones automáticas (inscribir, módulos, mudar,
   * baja) tampoco la piden: son consecuencia de otra acción.
   */
  "licencias.gestionar",
  /**
   * 2026-11-04 (decisión del dueño) — Abrir las tres pantallas que hasta hoy
   * colgaban de `academico.ver`: Licencias (`/licencias`), Cursos offline
   * (`/cursos-offline`) y Talleres (`/talleres`).
   *
   * `academico.ver` no se puede quitar de Administración —sin ella las filas
   * de cobranza dicen un id de cohorte en vez de un curso— y por eso esas tres
   * pantallas, que Administración no usa, necesitaban capacidad propia. Las
   * reciben todos los roles que tenían `academico.ver` MENOS `administracion`
   * (su lista es explícita; ver la migración 0092 para las bases existentes),
   * así que nadie más pierde nada. Escribir sigue en `academico.editar` /
   * `licencias.gestionar`.
   */
  "licencias.ver",
  "cursosoffline.ver",
  "talleres.ver",
  /**
   * 039 — Confirmar (y quitar la confirmación de) una cohorte: "esta cohorte
   * sale". Dispara el aviso por correo a Soporte y habilita los avisos de
   * facturación a Administración 7 y 2 días antes del inicio. La reciben
   * `direccion` y `coordinacion`; soporte y administración no (ver
   * `sinConfirmarCohortes`): son quienes RECIBEN los avisos, no quienes
   * deciden que la cohorte arranca.
   */
  "cohortes.confirmar",
  // Comercial y financiero
  "contactos.ver",
  "contactos.editar",
  /**
   * 2026-10-26 (decisión del dueño) — Unificar dos contactos que son la misma
   * persona (`src/lib/contact-merge.ts`): todo lo del absorbido pasa al que
   * queda y el absorbido se BORRA. Es irreversible, por eso no cuelga de
   * `contactos.editar`. La reciben dirección, coordinación y soporte (los
   * filtros de esos roles la dejan pasar); ventas y administración no.
   */
  "contactos.unificar",
  "inscripciones.ver",
  /**
   * 040 (DV-001) — Las escrituras del SEGUIMIENTO de una inscripción: mover
   * un lead de etapa, el checklist, el correo de T&C o de bienvenida y el
   * envío a toda la cohorte. Hasta 040 colgaban de `inscripciones.ver` (la
   * "arruga del vocabulario" que 012 dejó anotada): con el rol Ventas en
   * `inscripciones.ver`, un vendedor podía mandarle correos a una cohorte
   * entera. La migración 0061 se la suma a todo rol que tenía
   * `inscripciones.ver`, así que nadie pierde nada; Ventas no la recibe.
   */
  "inscripciones.seguimiento",
  "inscripciones.editar",
  "cobranza.ver",
  "cobranza.editar",
  /**
   * 2026-11-06 — CARGAR cobranza sin poder corregirla: armar el plan de cuotas
   * de una inscripción (nunca rearmarlo) y registrar los pagos que llegan, con
   * su banco. Es lo que Administración necesita para dar seguimiento desde
   * Facturación: transcribe lo que entra, pero no anula ni reescribe plata
   * (eso sigue siendo `cobranza.editar`). Escribe en las MISMAS tablas de
   * cuotas y pagos: no hay un segundo registro.
   */
  "cobranza.registrar",
  /**
   * 040 (DV-003) — Crear y editar empresas: razón social, RUT, dirección
   * fiscal, contacto de facturación y condición de pago. La reciben
   * dirección, coordinación, administración (completa los datos con los que
   * factura) y ventas; soporte no (ver `sinEmpresas`).
   */
  "empresas.editar",
  /**
   * 2026-10-29 — Unificar dos empresas que son la misma (carga duplicada,
   * `src/lib/company-merge.ts`): contactos, inscripciones, accesos y cursadas
   * históricas pasan a la que queda y la absorbida se BORRA. Es irreversible,
   * por eso no cuelga de `empresas.editar`. La reciben los mismos roles que
   * `contactos.unificar`: dirección, coordinación y soporte; ventas y
   * administración no.
   */
  "empresas.unificar",
  /**
   * 042 — Registrar los DOCUMENTOS de una venta y nada más: el número de
   * factura de la inscripción y el número de recibo de un pago (el recibo es
   * del PAGO, DV-006 de 008). No cambia montos, moneda, cuotas, pagos,
   * descuentos ni ningún otro dato: tiene sus propias rutas
   * (`/api/enrollments/[id]/invoice`, `/api/payments/[id]/receipt`), con
   * bodies estrictos. Es lo que le faltaba a Administración, que transcribe y
   * no cobra (026). La reciben dirección, coordinación y administración;
   * soporte y ventas no (ver `sinFacturacion`).
   *
   * NO está en FINANCIAL_CAPABILITIES: esa lista cambia el texto del 403 de
   * las rutas de plata, y esta capacidad no abre ninguna.
   */
  "facturacion.editar",
  // Conversaciones
  "inbox.ver",
  "inbox.responder",
  // Plataforma
  "configuracion.editar",
  "accesos.gestionar",
  /**
   * 2026-10-07 — La pestaña «Administración» del legajo: ingresos al portal
   * (fecha, IP, dispositivo), progreso en cursos offline, la línea de tiempo
   * de interacciones y el registro de actividad. Es AUDITORÍA sobre una
   * persona, no gestión de la cursada: por eso no la heredan coordinación ni
   * soporte (ver `sinAuditoria`).
   */
  "alumnos.auditoria",
  /**
   * 029 (DV-003) — Configurar las áreas de derivación del agente: a qué
   * casilla van las consultas de Ventas y Soporte, con qué copias y qué se le
   * dice al cliente. Es decisión de quien dirige, no de quien configura
   * WhatsApp: por eso es propia y no reusa `configuracion.editar`. Solo la
   * recibe `direccion` (ver `sinAreas`).
   */
  "areas.configurar",
  /**
   * 030 (DV-009) — Grabaciones de Zoom. `.ver`: la sección, la tabla, copiar
   * y abrir enlaces, ver el código de acceso. `.gestionar`: sincronizar y
   * adjudicar grabaciones a clases. Separadas para que soporte pueda pasarle
   * un enlace a un alumno sin mover adjudicaciones (ver `sinGestionarGrabaciones`).
   */
  "grabaciones.ver",
  "grabaciones.gestionar",
  /**
   * 045 (DV-014) — Campañas de marketing por correo (constitución 1.8.0).
   * `.ver`: la sección Marketing, audiencias, campañas, destinatarios y
   * métricas — lista nombre y correo de cientos de contactos, por eso no es de
   * soporte ni de administración. `.enviar`: crear y editar audiencias y
   * campañas, subir imágenes, la prueba, enviar y cancelar (P-02: sin
   * aprobación previa). `.configurar`: el buzón, el remitente y el pie, y
   * revertir una baja (deshace una oposición expresa): solo dirección.
   */
  "marketing.ver",
  "marketing.enviar",
  "marketing.configurar",
  /**
   * 046 US6 — Importar el historial de cursadas (planilla 2020–2024) desde
   * Ajustes: crea contactos y empresas y deja cursadas históricas en bloque.
   * Solo Dirección (FR-022); el dueño la reparte si quiere.
   */
  "historial.importar",
  /**
   * 046 US8 (FR-026) — La sección Reportes del inicio: cursos, alumnos,
   * empresas, embudo, recompra y ventas por año y vendedor. Dirección y
   * Coordinación. Los ingresos piden además `cobranza.ver`.
   */
  "reportes.ver",
  /**
   * 2026-12-03 — «Nuestras empresas» (`/settings/empresas-emisoras`): ver y
   * editar las razones sociales PROPIAS que emiten facturas. Capacidad propia
   * y no `configuracion.editar` para que el dueño pueda dársela a un rol (p. ej.
   * Coordinación) sin abrirle toda la Configuración. De fábrica solo Dirección.
   */
  "emisoras.editar",
  /**
   * 2026-12-03 — Objetivo de facturación anual (`/settings/objetivos`): cargar y
   * cambiar el objetivo en USD de cada año y actualizar las cotizaciones. Ver el
   * gráfico en el inicio pide `cobranza.ver` (muestra plata), no esta. De
   * fábrica solo Dirección; el dueño la reparte desde /settings/roles.
   */
  "objetivos.editar",
  /**
   * 2026-12-03 — Recibir en «Para resolver» el aviso de los PAGOS PRÓXIMOS A
   * VENCER (cuotas de un plan que vencen esta semana: quién debería pagar y hasta
   * qué día). Es de Administración, que es quien cobra. Ver la cobranza
   * (`cobranza.ver`) no alcanza: Coordinación la ve y no recibe el aviso.
   * Dirección la tiene porque tiene todas; el dueño la reparte desde /settings/roles.
   */
  "cobranza.avisos",
  /**
   * 2026-12-03 — COSTOS de un grupo (pestaña «Costos»): lo que cuesta dictarlo —el
   * profesor y la factura que nos emitió, el material, la plataforma, el
   * alquiler— frente a lo cobrado. Es lo que la academia le PAGA a otros: no se
   * reparte de fábrica a quien coordina. `.ver` lee los costos y el resultado del
   * grupo; `.editar` los carga, corrige y borra. De fábrica Dirección (que tiene
   * todas) y Administración, que carga las facturas de los proveedores.
   */
  "costos.ver",
  "costos.editar",
  /**
   * 2026-12-15 — DISCIPLINAS (bifurcación de una especialización): asignar a cada
   * alumno a UNA de las ramas paralelas de una etapa, o sacarlo de ella. Decide
   * qué cursa cada persona, así que es de quien coordina la cursada: Dirección
   * (que tiene todas) y Coordinación. El dueño la reparte desde /settings/roles.
   */
  "disciplinas.asignar",
  /**
   * 2026-12-22 — NOTAS DE COBRANZA de una venta (Facturación y Cobros): dejar
   * escrito lo acordado con quien paga («pagará en 2 facturas, una en marzo»),
   * con una fecha de promesa opcional que avisa por correo el día que vence.
   * Leerlas pide `cobranza.ver`; escribir, resolver y borrar, esta. De fábrica
   * Dirección (que tiene todas) y Administración, que es quien cobra; el dueño
   * la reparte desde /settings/roles.
   */
  "facturacion.notas",
  /**
   * 2026-12-30 — AVISO DE INSCRIPCIÓN DE COMERCIAL. `.avisar_alta`: las
   * inscripciones que carga esta persona le avisan por correo a Coordinación
   * (de fábrica, Ventas). `.avisos`: recibir ese correo (Coordinación y
   * Dirección). Quien tiene `.avisos` nunca lo dispara.
   */
  "inscripciones.avisar_alta",
  "inscripciones.avisos",
  /**
   * 2026-12-22 — CORREGIR CÓMO SE PAGÓ un cobro ya registrado (medio y banco:
   * «puse OCA y era Mercado Pago»). Solo esos dos datos: monto, fecha, cuota y
   * moneda NO se tocan (eso es anular y volver a cargar, `cobranza.editar`).
   * De fábrica Dirección (que tiene todas) y Administración; el dueño la
   * reparte desde /settings/roles.
   */
  "cobranza.medio",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/**
 * Capacidades que hoy están vedadas a `soporte`.
 *
 * Es EXACTAMENTE la superficie financiera: las 9 rutas de inscripciones,
 * cuotas, pagos, estado de cuenta, finanzas y morosidad. Ni una más — agregar
 * alguna acá le quitaría a soporte algo que hoy hace.
 *
 * Se exporta porque el 403 de esas rutas dice "Sin acceso a datos
 * financieros" y no el genérico (ver `requireCapability` en `lib/api.ts`):
 * ese texto es el que el usuario venía leyendo y la fase 2 no lo cambia.
 */
export const FINANCIAL_CAPABILITIES: readonly Capability[] = [
  "inscripciones.editar",
  "cobranza.ver",
  "cobranza.editar",
  "cobranza.registrar",
];

/**
 * 2026-10-07 — `alumnos.auditoria` solo se otorga a quien dirige.
 *
 * Muestra desde qué IP y qué dispositivo entra cada alumno. No hace falta
 * para dar clases ni para cobrar, así que entra solo en `direccion` (y en
 * `owner`/`member` del respaldo, que hoy pueden todo). Quien la necesite en
 * otro rol se la otorga el dueño desde `/settings/roles`.
 */
const sinAuditoria = (c: Capability) => c !== "alumnos.auditoria";

/**
 * 029 (DV-003) — `areas.configurar` también es solo de quien dirige: decide a
 * qué casilla van las consultas comerciales y quién va en copia. Coordinación,
 * soporte y administración no la reciben; el dueño la reparte si quiere.
 */
const sinAreas = (c: Capability) => c !== "areas.configurar";

/**
 * 030 (DV-009) — Soporte VE las grabaciones (le pasa el enlace a un alumno)
 * pero no las sincroniza ni las adjudica: mover una grabación de clase cambia
 * lo que ven los alumnos de una cohorte entera, y eso es de coordinación.
 */
const sinGestionarGrabaciones = (c: Capability) => c !== "grabaciones.gestionar";

/**
 * 031 (DV-006) — Soporte no aprueba correcciones: publicar una nota es de
 * quien coordina la cursada, igual que adjudicar grabaciones.
 */
const sinAprobarCorrecciones = (c: Capability) => c !== "correcciones.aprobar";

/**
 * 039 — Soporte no confirma cohortes: confirmar es decidir que la cohorte
 * sale, y el aviso de esa decisión le llega justamente a soporte.
 */
const sinConfirmarCohortes = (c: Capability) => c !== "cohortes.confirmar";

/**
 * 040 (DV-003) — Soporte no edita empresas: los datos de facturación los
 * cargan quien vende, quien coordina y quien factura.
 */
const sinEmpresas = (c: Capability) => c !== "empresas.editar";

/**
 * 042 — Soporte no registra facturas ni recibos: no ve la cobranza, y un
 * número de factura sin la venta que documenta no se puede verificar.
 */
const sinFacturacion = (c: Capability) => c !== "facturacion.editar";

/**
 * 045 (DV-014) — Coordinación ve y envía campañas pero no configura el buzón
 * ni revierte bajas: eso es de quien dirige.
 */
const sinConfigurarMarketing = (c: Capability) => c !== "marketing.configurar";

/**
 * 045 (DV-014) — Soporte no recibe nada de marketing: `marketing.ver` lista
 * nombre y correo de cientos de contactos. El dueño la reparte si quiere.
 */
const sinMarketing = (c: Capability) => !c.startsWith("marketing.");

/**
 * 046 US6 (FR-022) — Importar el historial crea y completa contactos en
 * bloque: es decisión de quien dirige.
 */
const sinImportarHistorial = (c: Capability) => c !== "historial.importar";

/**
 * 046 US8 (FR-026) — Los reportes del inicio son de quien dirige y quien
 * coordina; soporte no los recibe (el dueño la reparte si quiere).
 */
const sinReportes = (c: Capability) => c !== "reportes.ver";

/**
 * 2026-12-03 — «Nuestras empresas» es decisión de quien dirige; el dueño se la
 * reparte a un rol con un tilde en /settings/roles.
 */
const sinEmisoras = (c: Capability) => c !== "emisoras.editar";

/** 2026-12-03 — El objetivo de facturación lo fija quien dirige; el dueño lo reparte por rol. */
const sinObjetivos = (c: Capability) => c !== "objetivos.editar";

/** 2026-12-03 — El aviso de pagos por vencer es de Administración (y de Dirección, que las tiene todas). */
const sinAvisosDeCobro = (c: Capability) => c !== "cobranza.avisos";

/** 2026-12-03 — Los costos de un grupo son de Administración y de Dirección (que tiene todas). */
const sinCostos = (c: Capability) => c !== "costos.ver" && c !== "costos.editar";

/** 2026-12-15 — Asignar disciplinas es de Dirección y Coordinación; Soporte no la recibe. */
const sinDisciplinas = (c: Capability) => c !== "disciplinas.asignar";

/** 2026-12-30 — Sus altas avisan a Coordinación: de fábrica solo Ventas. */
const sinAvisarAlta = (c: Capability) => c !== "inscripciones.avisar_alta";

/** 2026-12-30 — El aviso de inscripciones de comercial es de Coordinación y Dirección. */
const sinAvisosDeAlta = (c: Capability) => c !== "inscripciones.avisos";

/** 2026-12-22 — Las notas de cobranza son de Administración y de Dirección (que tiene todas). */
const sinNotasDeCobro = (c: Capability) => c !== "facturacion.notas";

/** 2026-12-22 — Corregir el medio de un cobro es de Administración y de Dirección. */
const sinMedioDeCobro = (c: Capability) => c !== "cobranza.medio";

/**
 * 2026-10-26 (decisión del dueño) — Coordinación no asigna ni quita
 * licencias: es tarea de soporte. Las sigue viendo en el roster.
 */
const sinGestionarLicencias = (c: Capability) => c !== "licencias.gestionar";

/**
 * Mapeo rol → capacidades, FIEL al comportamiento actual.
 *
 * Cuidado con `member`: el data-model de la fase lo proyectaba como
 * "coordinación, todas menos configuración". Pero en el código de hoy la
 * ÚNICA comparación de rol es `role === "soporte"` — es decir, `owner` y
 * `member` son indistinguibles y los dos pueden todo. Aplicar la proyección
 * acá le quitaría configuración a un usuario existente sin que nadie lo
 * pidiera, y esta fase no puede cambiar comportamiento (plan.md).
 *
 * La distinción entre dirección y coordinación llega en la fase 4, cuando los
 * roles se editen desde la pantalla y sea el dueño quien decida.
 */
export const ROLE_CAPABILITIES: Record<string, readonly Capability[]> = {
  owner: CAPABILITIES,
  member: CAPABILITIES,
  soporte: CAPABILITIES.filter(
    (c) =>
      !FINANCIAL_CAPABILITIES.includes(c) &&
      sinAuditoria(c) &&
      sinAreas(c) &&
      sinGestionarGrabaciones(c) &&
      sinAprobarCorrecciones(c) &&
      sinConfirmarCohortes(c) &&
      sinEmpresas(c) &&
      sinFacturacion(c) &&
      sinMarketing(c) &&
      sinImportarHistorial(c) &&
      sinReportes(c) &&
      sinEmisoras(c) &&
      sinObjetivos(c) &&
      sinAvisosDeCobro(c) &&
      sinCostos(c) &&
      sinDisciplinas(c) &&
      sinNotasDeCobro(c) &&
      sinAvisarAlta(c) &&
        sinAvisosDeAlta(c) &&
        sinMedioDeCobro(c)
    ),
};

/**
 * Un rol desconocido no recibe NADA (FR-008: fallar cerrado).
 *
 * Es deliberado: si mañana alguien agrega un rol en la base y se olvida de
 * mapearlo, la consecuencia es que no puede hacer nada —visible y molesta al
 * instante— en vez de poder todo, que no se nota hasta que es tarde.
 */
export function capabilitiesFor(role: string): readonly Capability[] {
  return ROLE_CAPABILITIES[role] ?? [];
}

/**
 * 012 (T018, DV-006) — Los roles de sistema que se siembran en la base.
 *
 * Estos son el punto de PARTIDA, no la verdad permanente: desde la fase 4 la
 * base manda y la pantalla de configuración los edita. El código queda como
 * respaldo para una organización sin sembrar.
 *
 * `soporte` es "todas menos las tres financieras" —lo mismo que hace hoy— y
 * no la proyección más restrictiva que traía el data-model. Ver la corrección
 * registrada ahí: la resolución de DV-006 dice "sin capacidades financieras,
 * como hoy", y aplicar la otra le sacaba siete capacidades a dos cuentas
 * reales sin que nadie lo pidiera.
 */
export const SYSTEM_ROLES: readonly {
  key: string;
  name: string;
  capabilities: readonly Capability[];
}[] = [
  { key: "direccion", name: "Dirección", capabilities: CAPABILITIES },
  {
    key: "coordinacion",
    name: "Coordinación",
    capabilities: CAPABILITIES.filter(
      (c) =>
        c !== "configuracion.editar" &&
        sinAuditoria(c) &&
        sinAreas(c) &&
        sinConfigurarMarketing(c) &&
        sinImportarHistorial(c) &&
        sinGestionarLicencias(c) &&
        sinEmisoras(c) &&
        sinObjetivos(c) &&
        sinAvisosDeCobro(c) &&
        sinCostos(c) &&
        sinNotasDeCobro(c) &&
      sinAvisarAlta(c) &&
        sinMedioDeCobro(c)
      ),
  },
  {
    key: "soporte",
    name: "Soporte",
    capabilities: CAPABILITIES.filter(
      (c) =>
        !FINANCIAL_CAPABILITIES.includes(c) &&
        sinAuditoria(c) &&
        sinAreas(c) &&
        sinGestionarGrabaciones(c) &&
        sinAprobarCorrecciones(c) &&
        sinConfirmarCohortes(c) &&
        sinEmpresas(c) &&
        sinFacturacion(c) &&
        sinMarketing(c) &&
        sinImportarHistorial(c) &&
        sinReportes(c) &&
        sinEmisoras(c) &&
        sinObjetivos(c) &&
        sinAvisosDeCobro(c) &&
        sinCostos(c) &&
        sinDisciplinas(c) &&
        sinNotasDeCobro(c) &&
      sinAvisarAlta(c) &&
        sinAvisosDeAlta(c) &&
        sinMedioDeCobro(c)
      ),
  },
  /**
   * 026 (FR-001) — Administración: 4 de las 17, y cada exclusión tiene motivo.
   *
   * La regla que las eligió es concreta: **entra la capacidad sin la cual la
   * fila no se puede leer, y ninguna más.**
   *
   * - `cobranza.ver` es el dato; sin ella no hay pantalla.
   * - `inscripciones.ver`: una cuota no significa nada sin la inscripción que
   *   la originó —monto pactado, moneda, plan—.
   * - `academico.ver` y `contactos.ver`: sin ellas la fila dice `ct_…` y un
   *   id de cohorte, que no se transcribe a ningún lado.
   *
   * Lo que queda AFUERA y por qué, porque es la parte que importa:
   * `cobranza.editar` —administración transcribe, no cobra: un rol que puede
   * editar la plata "por las dudas" es el que anula un pago para que un total
   * cuadre—; `inscripciones.editar` —cambiar el monto de una inscripción
   * reescribe el devengado del período que se está copiando—; `inbox.*` —las
   * conversaciones de 340 alumnos no aportan a ningún asiento—;
   * `accesos.gestionar` —le permitiría concederse a sí misma cualquier otra
   * capacidad, y un rol que reescribe su propio permiso no tiene un permiso:
   * los tiene todos—.
   *
   * 2026-11-04 — Quedan afuera además `licencias.ver`, `cursosoffline.ver` y
   * `talleres.ver`: Licencias, Cursos offline y Talleres no son pantallas de
   * quien transcribe facturas, y colgaban de `academico.ver` sin motivo.
   *
   * El costo asumido de `academico.ver` y `contactos.ver` es que también
   * abren `/academico`, `/calendar`, `/contacts` y `/empresas` en lectura. La
   * alternativa —un DTO de finanzas que lleve los nombres sin exigir la
   * capacidad— ya se rechazó dos veces (014/FR-008, 015): un dato que se
   * muestra sin una capacidad que lo autorice es un dato que se filtró.
   */
  {
    key: "administracion",
    name: "Administración",
    capabilities: [
      "cobranza.ver",
      // 2026-11-06 — Carga el plan y los pagos desde Facturación; no anula ni
      // corrige (`cobranza.editar` sigue afuera).
      "cobranza.registrar",
      "inscripciones.ver",
      "academico.ver",
      "contactos.ver",
      // 040 (DV-003) — Completa los datos con los que factura a una empresa.
      "empresas.editar",
      // 040 (DV-001) — Lo que ya hacía con `inscripciones.ver`: nadie pierde nada.
      "inscripciones.seguimiento",
      // 042 — Registra el número de factura y de recibo; no toca montos ni pagos.
      "facturacion.editar",
      // 2026-12-03 — Recibe el aviso de los pagos próximos a vencer: es quien cobra.
      "cobranza.avisos",
      // 2026-12-03 — Carga las facturas de los proveedores: el profesor, el material…
      "costos.ver",
      "costos.editar",
      // 2026-12-22 — Deja notas de cobranza en una venta, con fecha de promesa opcional.
      "facturacion.notas",
      // 2026-12-22 — Corrige el medio y el banco de un cobro; no toca montos.
      "cobranza.medio",
    ],
  },
  /**
   * 040 (FR-001) — Ventas: ve TODO lo académico, en lectura, y nada de plata.
   *
   * - `academico.ver`, `asistencia.ver`, `evaluacion.ver`: la oferta, el
   *   cronograma, si una cohorte está confirmada y cómo va la cursada.
   * - `contactos.ver` e `inscripciones.ver`: quién está anotado en cada
   *   cohorte, el legajo y el Pipeline, en lectura. Ninguna de las dos arma
   *   montos: el roster, el legajo y los talleres preguntan por
   *   `cobranza.ver` antes de armar la plata (FR-016 de 005).
   * - `empresas.editar`: la única escritura — quien vende a una empresa es
   *   quien tiene sus datos.
   *
   * Lo que queda AFUERA es el requisito: toda capacidad financiera
   * (`cobranza.*`, `inscripciones.editar`), `inscripciones.seguimiento`
   * (correos y checklist), `cohortes.confirmar`, cualquier `.editar` de la
   * cursada, la Bandeja, la configuración y la auditoría.
   * `tests/unit/rol-ventas.test.ts` lo fija.
   */
  {
    key: "ventas",
    name: "Ventas",
    capabilities: [
      "academico.ver",
      "asistencia.ver",
      "evaluacion.ver",
      "contactos.ver",
      "inscripciones.ver",
      "empresas.editar",
      // 2026-11-04 — Las tres pantallas que se separaron de `academico.ver`:
      // Ventas las sigue viendo (la oferta, los talleres y las licencias).
      "licencias.ver",
      "cursosoffline.ver",
      "talleres.ver",
      // 045 (P-02) — arma audiencias y campañas y las envía; no configura.
      "marketing.ver",
      "marketing.enviar",
      // 2026-12-30 — Lo que inscribe le avisa por correo a Coordinación.
      "inscripciones.avisar_alta",
    ],
  },
];

/**
 * 012 (T019) — Qué puede una sesión: la BASE si tiene el rol sembrado, el
 * código si no.
 *
 * Vive acá y no en `auth/session.ts` porque es lógica pura de capacidades: no
 * resuelve sesiones, decide entre dos fuentes. Cuando estaba allá, los tests
 * que mockean el módulo de sesión entero la dejaban `undefined` y el gate de
 * permisos respondía 500 — la función que decide quién entra no puede
 * depender de un módulo que se mockea por otros motivos.
 *
 * El parámetro se tipa por FORMA y no como `SessionContext` a propósito:
 * `session.ts` ya importa este archivo, y pedirle el tipo de vuelta cerraría
 * el círculo.
 */
export function sessionCapabilities(session: {
  role: string;
  capabilities?: readonly Capability[];
}): readonly Capability[] {
  return session.capabilities ?? capabilitiesFor(session.role);
}

/** Descarta capacidades que ya no existen en el código (lista cerrada, DV-003). */
export function sanitizeCapabilities(raw: unknown): Capability[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(CAPABILITIES);
  return raw.filter((c): c is Capability => typeof c === "string" && valid.has(c));
}

export function hasCapability(role: string, capability: Capability): boolean {
  return capabilitiesFor(role).includes(capability);
}
