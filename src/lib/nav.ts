import {
  Award,
  BarChart3,
  BookOpen,
  Building2,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
  Inbox,
  Kanban,
  KeyRound,
  LayoutDashboard,
  Megaphone,
  Presentation,
  Library,
  HandCoins,
  Receipt,
  Settings,
  Users,
  Video,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * 027 (FR-004) — La navegación, declarada UNA vez y del lado del servidor.
 *
 * Estas listas vivían adentro de `app-nav.tsx` y `portal-nav.tsx`, que son
 * componentes `"use client"`. Mientras el único lector fuera el propio menú
 * daba igual; con la guía por rol dejó de darlo, porque la guía se renderiza
 * en el servidor y necesita leer los mismos destinos.
 *
 * La salida fácil habría sido copiarlas. **Lo que no se admite es una segunda
 * copia**: dos listas de navegación divergen, y la que diverge es siempre la
 * que nadie mira. Por eso la declaración se mudó acá —un módulo sin
 * `"use client"`, importable desde los dos lados— y los componentes la leen.
 *
 * Los íconos de `lucide-react` viajan con la declaración: son componentes SVG
 * sin estado ni hooks, así que un componente de servidor puede importarlos sin
 * cruzar ninguna frontera. Separarlos habría creado exactamente la segunda
 * lista que este archivo existe para impedir.
 */

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Coincidencia exacta: `/portal` no se enciende con `/portal/cuenta`. */
  exact?: boolean;
};

/**
 * 012 (T029) — Cada destino declara la capacidad que exige.
 *
 * El menú se arma con lo que la sesión PUEDE, no con lo que existe. Un ítem
 * que lleva a un 403 no es información: es una puerta cerrada con cartel de
 * bienvenida, y enseña a la gente a desconfiar de lo que ve.
 *
 * `capability: null` = visible para cualquier miembro del staff (el Dashboard
 * decide por dentro qué paneles mostrar según capacidades).
 */
export const NAV_GROUPS = [
  // 2026-10-23 — Agrupada por el EQUIPO que usa cada pantalla (los mismos de
  // los roles y las áreas). Un grupo sin nada visible para la sesión no se
  // dibuja (`app-nav.tsx`).
  {
    label: "Inicio",
    items: [
      { href: "/", label: "Dashboard", icon: Kanban, capability: null },
      /**
       * 2026-10-26 — Los reportes se mudaron del pie del inicio a su pantalla.
       * Mismo permiso que antes: `reportes.ver` (Dirección y Coordinación).
       */
      { href: "/reportes", label: "Reportes", icon: BarChart3, capability: "reportes.ver" },
    ],
  },
  {
    label: "Comercial",
    items: [
      { href: "/inbox", label: "Bandeja", icon: Inbox, badge: "unread", capability: "inbox.ver" },
      { href: "/pipeline", label: "Pipeline", icon: Kanban, capability: "inscripciones.ver" },
      {
        href: "/contacts",
        label: "Contactos",
        icon: Users,
        badge: "formArrivals",
        capability: "contactos.ver",
      },
      // 013 (T033) — Sustituye al portal corporativo descartado: el staff mira
      // y exporta el avance de los empleados de cada empresa.
      { href: "/empresas", label: "Empresas", icon: Building2, capability: "contactos.ver" },
    ],
  },
  {
    label: "Marketing",
    items: [
      /**
       * 045 (R9) — Audiencias y campañas por correo a los contactos propios.
       * Capacidad propia: lista nombre y correo de cientos de personas.
       */
      { href: "/marketing", label: "Marketing", icon: Megaphone, capability: "marketing.ver" },
      /**
       * 033 (FR-001) — Los talleres, con su propia sección. Hasta 2026-11-04
       * colgaban de `academico.ver` (un taller es un curso de tipo taller);
       * se separó `talleres.ver` porque Administración necesita `academico.ver`
       * para leer la cobranza y no tiene nada que hacer acá.
       */
      { href: "/talleres", label: "Talleres", icon: Presentation, capability: "talleres.ver" },
    ],
  },
  {
    label: "Académico",
    items: [
      { href: "/academico", label: "Académico", icon: GraduationCap, capability: "academico.ver" },
      { href: "/calendar", label: "Calendario", icon: CalendarDays, capability: "academico.ver" },
      /**
       * 031 (US4, DV-012) — Las correcciones que esperan aprobación. Solo con
       * `correcciones.aprobar`: quien no puede aprobar no tiene nada que hacer
       * en una bandeja de aprobación.
       */
      {
        href: "/correcciones",
        label: "Correcciones",
        icon: ClipboardCheck,
        capability: "correcciones.aprobar",
      },
      // cursos-offline — The imported LearnDash library. It used to hang from
      // `academico.ver`; since 2026-11-04 it has `cursosoffline.ver` of its own
      // so the Administración role (which needs `academico.ver` to read billing
      // rows) does not get the library.
      {
        href: "/cursos-offline",
        label: "Cursos offline",
        icon: Library,
        capability: "cursosoffline.ver",
      },
    ],
  },
  {
    label: "Soporte",
    items: [
      /**
       * 035 (US3, FR-013) — Quién tiene cada licencia, por programa. Colgaba
       * de `academico.ver` (FR-021); desde 2026-11-04 tiene `licencias.ver`
       * porque Administración necesita `academico.ver` para leer la cobranza y
       * no debe ver quién tiene cada licencia.
       */
      { href: "/licencias", label: "Licencias", icon: KeyRound, capability: "licencias.ver" },
      /**
       * 030 (US1) — Las grabaciones de Zoom de todas las aulas en una tabla.
       * Capacidad propia (DV-009): sin `grabaciones.ver` el ítem no aparece.
       */
      {
        href: "/grabaciones",
        label: "Grabaciones",
        icon: Video,
        capability: "grabaciones.ver",
      },
    ],
  },
  {
    label: "Administración",
    items: [
      /**
       * 026 (FR-008) — El cierre contable del mes.
       *
       * `cobranza.ver` y no una capacidad propia: es exactamente el dato que
       * esa capacidad ya gobierna. Un ítem que lleva a un 403 no es
       * información, así que quien no puede ver la cobranza tampoco ve el
       * ítem — y quien sí puede, lo encuentra sin que nadie se lo cuente.
       */
      { href: "/finanzas", label: "Finanzas", icon: Wallet, capability: "cobranza.ver" },
      /**
       * 042 — Las ventas que faltan facturar (y las ya facturadas, para
       * corregir). `cobranza.ver` y no `facturacion.editar`: la pantalla
       * muestra montos, que es el dato que gobierna `cobranza.ver`. Registrar
       * el número desde la fila pide además `facturacion.editar`.
       */
      { href: "/facturacion", label: "Facturación", icon: Receipt, capability: "cobranza.ver" },
      /**
       * 2026-12-03 — Cobros: quién pagó de verdad (facturar es el documento, cobrar
       * es que la plata entró). `cobranza.ver`: es el mismo dato que Facturación y
       * Finanzas; registrar el cobro pide además `cobranza.registrar`.
       */
      { href: "/cobros", label: "Cobros", icon: HandCoins, capability: "cobranza.ver" },
    ],
  },
  // {
  //   label: "Inteligencia artificial",
  //   items: [
  //     { href: "/agent", label: "Agente", icon: Sparkles },
  //     { href: "/lab", label: "Laboratorio", icon: FlaskConical },
  //   ],
  // },
] as const;

/**
 * 027 (FR-008/FR-012) — La guía, abajo de todo y sin permiso.
 *
 * Va junto a Ajustes y no en un grupo de trabajo porque es una utilidad: no se
 * entra a la guía a hacer algo, se entra a averiguar cómo hacerlo.
 *
 * `capability: null` es la parte que importa: **un manual que hay que tener
 * permiso para leer no es un manual**. Quien menos permisos tiene es
 * justamente quien más necesita saber qué puede y qué no.
 */
export const ITEM_GUIA = {
  href: "/guia",
  label: "Guía",
  icon: BookOpen,
  capability: null,
} as const;

/**
 * Ajustes no lleva `capability` porque su puerta es compuesta —entra quien
 * puede configurar **o** gestionar accesos— y eso no cabe en un solo nombre.
 * El gate real vive en `settings/layout.tsx`; acá sólo está el destino.
 */
export const ITEM_AJUSTES = {
  href: "/settings",
  label: "Ajustes",
  icon: Settings,
} as const;

/**
 * Los destinos del menú, aplanados, para quien necesita responder "¿dónde
 * está X?" sin volver a recorrer la estructura.
 *
 * `grupo: null` es la zona inferior (guía y ajustes), que en la barra no tiene
 * encabezado. Se DERIVA de `NAV_GROUPS`: agregar un ítem al menú lo hace
 * aparecer acá solo.
 */
export const DESTINOS_MENU: readonly {
  grupo: string | null;
  label: string;
  href: string;
  capability: string | null;
}[] = [
  ...NAV_GROUPS.flatMap((g) =>
    g.items.map((i) => ({
      grupo: g.label as string,
      label: i.label as string,
      href: i.href as string,
      capability: i.capability as string | null,
    }))
  ),
  { grupo: null, label: ITEM_GUIA.label, href: ITEM_GUIA.href, capability: null },
  { grupo: null, label: ITEM_AJUSTES.label, href: ITEM_AJUSTES.href, capability: null },
];

/** 014/021 — Las dos audiencias del portal, que pueden darse a la vez. */
export type PortalAudience = {
  isStudent: boolean;
  isTeacher: boolean;
};

/**
 * `as const satisfies` y no una anotación de tipo: el `as const` conserva los
 * `href` como literales —de ahí sale `HrefAlumno`, y con él la exhaustividad
 * de la guía del portal— y el `satisfies` sigue exigiendo que cada ítem tenga
 * la forma de un `NavItem`.
 */
export const ITEMS_ALUMNO = [
  { href: "/portal", label: "Inicio", icon: LayoutDashboard, exact: true },
  { href: "/portal/cuenta", label: "Estado de cuenta", icon: Wallet },
  { href: "/portal/certificados", label: "Certificados", icon: Award },
  { href: "/portal/cursos-offline", label: "Cursos offline", icon: Library },
] as const satisfies readonly NavItem[];

export const ITEMS_PROFESOR = [
  { href: "/portal/dictado", label: "Mis grupos", icon: Users },
  { href: "/portal/horas", label: "Horas dictadas", icon: CalendarClock },
] as const satisfies readonly NavItem[];

/**
 * 027 (FR-012) — La guía del portal vive en la zona COMÚN, fuera de los dos
 * grupos: quien es alumno y profesor a la vez tendría dos enlaces a la misma
 * pantalla, y quien es sólo una de las dos cosas la vería colgando de un
 * grupo al que no pertenece.
 */
export const ITEM_GUIA_PORTAL = {
  href: "/portal/guia",
  label: "Guía del portal",
  icon: BookOpen,
} as const satisfies NavItem;

export type HrefAlumno = (typeof ITEMS_ALUMNO)[number]["href"];
export type HrefProfesor = (typeof ITEMS_PROFESOR)[number]["href"];

/* ============================================================
 * Configuración — las pestañas y a dónde entra cada quien
 * ============================================================ */

/**
 * 012 (T029) — Cada pestaña de Configuración declara la capacidad que exige.
 *
 * `accesos.gestionar` y `configuracion.editar` son cosas DISTINTAS: alguien
 * puede dar de alta cuentas sin poder tocar la conexión de WhatsApp. Con los
 * roles reales de la academia eso no es teórico — Coordinación tiene la
 * primera y no la segunda.
 *
 * La lista vive acá, y no dentro del componente de la barra, porque hay tres
 * lugares que necesitan la MISMA respuesta: la barra que dibuja las pestañas,
 * el índice que decide a dónde entrar, y el test que exige que cada pantalla
 * declare su gate. Tres listas paralelas se separan en cuanto alguien agrega
 * una pestaña en una sola: así nació el bug que esto viene a cerrar.
 */
export const SETTINGS_TABS = [
  { href: "/settings/whatsapp", label: "WhatsApp", capability: "configuracion.editar" },
  { href: "/settings/branding", label: "Marca", capability: "configuracion.editar" },
  { href: "/settings/templates", label: "Plantillas", capability: "configuracion.editar" },
  { href: "/settings/forms", label: "Formularios", capability: "configuracion.editar" },
  { href: "/settings/team", label: "Equipo", capability: "accesos.gestionar" },
  // 012 (T020) — Va después de Equipo a propósito: primero se ve QUIÉN está,
  // y después qué puede hacer cada rol.
  { href: "/settings/roles", label: "Roles", capability: "configuracion.editar" },
  /**
   * 2026-10-06 — Vendedores, con la capacidad de quien carga las ventas y no
   * con `configuracion.editar`: Coordinación inscribe todos los días y no
   * configura la instancia. Al final de la lista a propósito: no cambia a
   * dónde entra nadie que ya entraba.
   */
  { href: "/settings/vendedores", label: "Vendedores", capability: "inscripciones.editar" },
  /**
   * 030 (US4) — Las conexiones de Zoom (credenciales cifradas) y qué usuario
   * de Zoom hospeda cada aula. `configuracion.editar`, como WhatsApp: es
   * configuración con secretos. Al final: no cambia a dónde entra nadie.
   */
  { href: "/settings/zoom", label: "Zoom", capability: "configuracion.editar" },
  /**
   * 034 (US2) — Los recesos de la academia. `academico.editar` y no
   * `configuracion.editar`: cargar un receso saca clases del cronograma, que
   * es lo que hace Coordinación. Al final: no cambia a dónde entra nadie.
   */
  { href: "/settings/recesos", label: "Recesos", capability: "academico.editar" },
  /**
   * 036 — Quién es Soporte técnico y Coordinación en el correo de bienvenida.
   * `configuracion.editar`, como la marca: se decide una vez para la academia.
   * Al final: no cambia a dónde entra nadie.
   */
  { href: "/settings/bienvenida", label: "Bienvenida", capability: "configuracion.editar" },
  /**
   * 029 (US4) + 039 — Casilla y copias de Ventas, Soporte y Administración, y
   * el interruptor de la derivación del agente. `areas.configurar`, que solo
   * tiene Dirección. Al final: no cambia a dónde entra nadie.
   */
  { href: "/settings/areas", label: "Áreas", capability: "areas.configurar" },
  /**
   * 045 (US5) — El buzón de marketing, el remitente y el pie de las campañas.
   * `marketing.configurar`, que solo tiene Dirección. Al final: no cambia a
   * dónde entra nadie.
   */
  { href: "/settings/marketing", label: "Marketing", capability: "marketing.configurar" },
  /**
   * 046 US6 — Importar la planilla histórica de cursadas. `historial.importar`,
   * que solo tiene Dirección. Al final: no cambia a dónde entra nadie.
   */
  { href: "/settings/historial", label: "Importar historial", capability: "historial.importar" },
  /**
   * 0092 — Los tokens con los que una persona conecta Claude a la instancia
   * (MCP remoto). `accesos.gestionar`, la misma que exigen las rutas: un token
   * es una forma de entrar. Al final: no cambia a dónde entra nadie.
   */
  { href: "/settings/mcp", label: "Conexión con Claude", capability: "accesos.gestionar" },
  /**
   * Nuestras empresas: las razones sociales PROPIAS que emiten facturas (otra
   * cosa que las empresas clientas de `/empresas`). `emisoras.editar`
   * (2026-12-03: capacidad propia para repartirla por rol; antes colgaba de
   * `configuracion.editar`). Al final: no cambia a dónde entra nadie.
   */
  { href: "/settings/empresas-emisoras", label: "Nuestras empresas", capability: "emisoras.editar" },
  /**
   * Promociones: descuentos con vigencia sobre el precio de lista y el popup de
   * la web. `academico.editar`, la misma que el precio de lista del curso y los
   * recesos: quien decide un precio decide su descuento. Al final: no cambia a
   * dónde entra nadie.
   */
  { href: "/settings/promociones", label: "Promociones", capability: "academico.editar" },
  /**
   * Objetivo de facturación anual (en USD) y las cotizaciones oficiales que lo
   * miden. `objetivos.editar`, capacidad propia para repartirla por rol. Al
   * final: no cambia a dónde entra nadie.
   */
  { href: "/settings/objetivos", label: "Objetivo de facturación", capability: "objetivos.editar" },
] as const;

/**
 * La primera pestaña de Configuración que esta sesión puede abrir de verdad.
 *
 * `null` = ninguna. Y `null` NO es "mandala a la primera igual": devolver una
 * pestaña que la persona no puede usar es mandarla a un 403 con cara de
 * pantalla rota. Quien llama decide qué hacer con el `null` — hoy, volver al
 * inicio.
 *
 * El orden lo manda ESTA lista y no el orden en que lleguen las capacidades:
 * quién entra primero a WhatsApp y quién a Equipo es una decisión de producto,
 * no un accidente del arreglo que devuelva la sesión.
 */
export function primerDestinoDeSettings(
  capabilities: readonly string[]
): string | null {
  return SETTINGS_TABS.find((t) => capabilities.includes(t.capability))?.href ?? null;
}
