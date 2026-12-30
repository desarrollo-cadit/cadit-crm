import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  capabilitiesFor,
  FINANCIAL_CAPABILITIES,
  hasCapability,
  ROLE_CAPABILITIES,
  sanitizeCapabilities,
  SYSTEM_ROLES,
  type Capability,
} from "@/lib/capabilities";

/**
 * 012 (T004) — La red de la fase 1.
 *
 * El objetivo de esta fase NO es cambiar quién puede qué: es dejar de
 * expresarlo con comparaciones sueltas (`role === "soporte"`) y pasarlo a
 * capacidades nombradas. Estos casos existen para probar que el mapeo
 * reproduce EXACTAMENTE el comportamiento anterior.
 *
 * Si alguno falla, alguien le cambió los permisos a un usuario real.
 */
describe("mapeo rol → capacidades (fiel al comportamiento previo)", () => {
  it("owner puede todo", () => {
    expect(capabilitiesFor("owner")).toEqual(CAPABILITIES);
  });

  /**
   * En el código anterior la ÚNICA comparación de rol era `role === "soporte"`:
   * `owner` y `member` eran indistinguibles. El data-model proyecta a `member`
   * como coordinación (sin configuración), pero aplicarlo acá le quitaría un
   * permiso a un usuario existente. Esa distinción llega en la fase 4.
   */
  it("member puede todo, igual que owner (owner y member eran indistinguibles)", () => {
    expect(capabilitiesFor("member")).toEqual(capabilitiesFor("owner"));
  });

  it("soporte NO tiene las capacidades financieras", () => {
    expect(hasCapability("soporte", "cobranza.ver")).toBe(false);
    expect(hasCapability("soporte", "cobranza.editar")).toBe(false);
    expect(hasCapability("soporte", "inscripciones.editar")).toBe(false);
  });

  /**
   * Lo que soporte SÍ hacía antes tiene que seguir haciéndolo. El checklist de
   * onboarding y la asistencia son tarea suya (FR-014 de 005).
   */
  it("soporte conserva todo lo NO financiero", () => {
    const conserva: Capability[] = [
      "academico.ver",
      "academico.editar",
      "asistencia.ver",
      "asistencia.editar",
      "evaluacion.ver",
      "evaluacion.editar",
      "certificados.emitir",
      "contactos.ver",
      "contactos.editar",
      "inscripciones.ver",
      // 040 (DV-001) — el checklist y los correos, que antes colgaban de `.ver`.
      "inscripciones.seguimiento",
      "inbox.ver",
      "inbox.responder",
      "configuracion.editar",
      "accesos.gestionar",
    ];
    for (const cap of conserva) {
      expect(hasCapability("soporte", cap), `soporte perdió ${cap}`).toBe(true);
    }
  });

  /**
   * FR-008 — fallar cerrado. Un rol que nadie mapeó no puede nada: se nota al
   * instante. Si pudiera todo, no se notaría hasta que fuera tarde.
   */
  it("un rol desconocido no tiene ninguna capacidad", () => {
    expect(capabilitiesFor("rol_inventado")).toEqual([]);
    expect(hasCapability("rol_inventado", "academico.ver")).toBe(false);
    expect(hasCapability("", "academico.ver")).toBe(false);
  });

  it("los tres roles reales están mapeados", () => {
    for (const role of ["owner", "member", "soporte"]) {
      expect(Object.keys(ROLE_CAPABILITIES)).toContain(role);
    }
  });

  it("no hay capacidades duplicadas en la lista", () => {
    expect(new Set(CAPABILITIES).size).toBe(CAPABILITIES.length);
  });
});

/**
 * El viejo `requireFullAccess` se reimplementó sobre `cobranza.ver` y después
 * se eliminó (T007). Este caso fija esa equivalencia: si alguien le da esa
 * capacidad a soporte, las 9 rutas financieras se le abren de golpe — que es
 * correcto, pero tiene que ser una decisión y no un descuido.
 */
describe("equivalencia con el viejo acceso completo", () => {
  it("`cobranza.ver` separa exactamente a quien tenía acceso completo", () => {
    expect(hasCapability("owner", "cobranza.ver")).toBe(true);
    expect(hasCapability("member", "cobranza.ver")).toBe(true);
    expect(hasCapability("soporte", "cobranza.ver")).toBe(false);
  });
});

/**
 * 012 (T021, DV-006) — Los roles de sistema que se siembran en la base.
 */
describe("SYSTEM_ROLES — la semilla de la fase 4", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k);

  /**
   * **El caso que justifica el bloque.** `direccion` tiene que tener TODAS las
   * capacidades, siempre. El día que alguien agregue una capacidad nueva a la
   * lista cerrada y se olvide de otorgarla, el síntoma sería que la dueña de
   * la academia no puede hacer algo en su propio sistema y nadie entiende por
   * qué. Este test convierte ese olvido en un fallo inmediato.
   */
  it("`direccion` tiene TODAS las capacidades, incluidas las que se agreguen", () => {
    const direccion = byKey("direccion");
    expect(direccion).toBeDefined();
    const faltantes = CAPABILITIES.filter((c) => !direccion!.capabilities.includes(c));
    expect(faltantes, `capacidades sin otorgar a dirección: ${faltantes.join(", ")}`)
      .toEqual([]);
  });

  /**
   * Coordinación gestiona la academia; configurar la instancia no es su
   * tarea. 2026-10-07 — tampoco la auditoría de alumnos (IPs y dispositivos
   * de ingreso): es de dirección, y el dueño la reparte si quiere.
   */
  it("`coordinacion` es todo menos configurar la instancia y la auditoría de alumnos", () => {
    const coord = byKey("coordinacion");
    expect(coord?.capabilities).not.toContain("configuracion.editar");
    expect(coord?.capabilities).not.toContain("alumnos.auditoria");
    // 029 — configurar las áreas de derivación del agente también es de dirección.
    expect(coord?.capabilities).not.toContain("areas.configurar");
    expect(coord?.capabilities).toContain("cobranza.ver");
    // 045 — ni configurar marketing (buzón, pie, revertir bajas).
    expect(coord?.capabilities).not.toContain("marketing.configurar");
    // 046 US6 — ni importar el historial (crea contactos en bloque).
    expect(coord?.capabilities).not.toContain("historial.importar");
    // 2026-10-26 — ni asignar licencias: es de soporte (`licencias.gestionar`).
    expect(coord?.capabilities).not.toContain("licencias.gestionar");
    // 2026-12-03 — ni configurar «Nuestras empresas» (`emisoras.editar`): el
    // dueño se la da a Coordinación con un tilde en /settings/roles si quiere.
    expect(coord?.capabilities).not.toContain("emisoras.editar");
    // 2026-12-03 — ni fijar el objetivo de facturación (`objetivos.editar`), igual.
    expect(coord?.capabilities).not.toContain("objetivos.editar");
    // 2026-12-03 — ni recibir el aviso de pagos por vencer (`cobranza.avisos`): es de Administración.
    expect(coord?.capabilities).not.toContain("cobranza.avisos");
    // 2026-12-03 — ni ver ni cargar los costos de un grupo (`costos.ver` / `costos.editar`).
    expect(coord?.capabilities).not.toContain("costos.ver");
    expect(coord?.capabilities).not.toContain("costos.editar");
    // 2026-12-22 — ni dejar notas de cobranza en una venta (`facturacion.notas`).
    expect(coord?.capabilities).not.toContain("facturacion.notas");
    // 2026-12-22 — ni corregir el medio de un cobro (`cobranza.medio`).
    expect(coord?.capabilities).not.toContain("cobranza.medio");
    // 2026-12-30 — sus altas no le avisan a Coordinación: es quien recibe el aviso.
    expect(coord?.capabilities).not.toContain("inscripciones.avisar_alta");
    expect(CAPABILITIES.length - coord!.capabilities.length).toBe(14);
  });

  /**
   * 012 (fase 4) — `soporte` se siembra IGUAL a como funciona hoy.
   *
   * El data-model proyectaba algo más restrictivo (solo las `.ver` no
   * financieras + `asistencia.editar`), pero la resolución de DV-006 dice "sin
   * capacidades financieras, **como hoy**" y manda la resolución. Aplicar la
   * proyección le habría sacado siete capacidades a dos cuentas reales.
   *
   * Este caso es la red: si la semilla se aparta de lo que soporte hace hoy,
   * falla antes de tocar la base.
   */
  it("`soporte` sembrado = `soporte` de hoy, sin sorpresas para dos cuentas reales", () => {
    const soporte = byKey("soporte");
    expect(soporte?.capabilities).toEqual(capabilitiesFor("soporte"));
    for (const financiera of FINANCIAL_CAPABILITIES) {
      expect(soporte?.capabilities).not.toContain(financiera);
    }
    expect(soporte?.capabilities).toContain("academico.editar");
    expect(soporte?.capabilities).toContain("asistencia.editar");
    expect(soporte?.capabilities).not.toContain("areas.configurar");
  });

  it("029 — `areas.configurar` solo la siembra `direccion`", () => {
    const con = SYSTEM_ROLES.filter((r) => r.capabilities.includes("areas.configurar"));
    expect(con.map((r) => r.key)).toEqual(["direccion"]);
  });

  /**
   * 026 (FR-001) — Se suma un CUARTO rol: `administracion`.
   *
   * Los tres primeros siguen siendo los de DV-006 y en el mismo orden. El
   * cuarto va al final y no en el medio a propósito: el orden de esta lista es
   * el que usa `seed-roles.test.ts` para emparejar cada rol con la lista que
   * siembra su migración, y reordenarla haría fallar esa comparación por un
   * motivo que no tiene nada que ver con los permisos.
   */
  // 040 (FR-001) — `ventas`, quinto y al final por el mismo motivo.
  it("las llaves son las de DV-006 más `administracion` y `ventas`, y no se repiten", () => {
    const keys = SYSTEM_ROLES.map((r) => r.key);
    expect(keys).toEqual(["direccion", "coordinacion", "soporte", "administracion", "ventas"]);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

/**
 * Desde la fase 4 las capacidades vienen de `jsonb` en la base, que es texto
 * sin tipo. Si alguien borra una capacidad del código y queda huérfana en una
 * fila, no puede colarse de vuelta por la puerta de atrás (DV-003).
 */
describe("sanitizeCapabilities — la base no puede inventar capacidades", () => {
  it("descarta lo que no está en la lista cerrada", () => {
    expect(sanitizeCapabilities(["academico.ver", "borrar.todo", 42, null])).toEqual([
      "academico.ver",
    ]);
  });

  it("un jsonb corrupto o no-lista no otorga nada", () => {
    expect(sanitizeCapabilities(null)).toEqual([]);
    expect(sanitizeCapabilities("academico.ver")).toEqual([]);
    expect(sanitizeCapabilities({ academico: true })).toEqual([]);
  });

  it("conserva la lista completa cuando es válida", () => {
    expect(sanitizeCapabilities([...CAPABILITIES])).toEqual([...CAPABILITIES]);
  });
});

/**
 * 030 (DV-009) — Grabaciones de Zoom: ver y gestionar, separadas.
 *
 * Soporte pasa un enlace a un alumno (`.ver`) pero no mueve adjudicaciones en
 * lote (`.gestionar`): eso es de quien coordina la cursada.
 */
describe("030 — grabaciones.ver / grabaciones.gestionar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;

  it("las dos están en la lista cerrada", () => {
    expect(CAPABILITIES).toContain("grabaciones.ver");
    expect(CAPABILITIES).toContain("grabaciones.gestionar");
  });

  it("owner y member (respaldo) tienen ambas", () => {
    for (const role of ["owner", "member"]) {
      expect(hasCapability(role, "grabaciones.ver")).toBe(true);
      expect(hasCapability(role, "grabaciones.gestionar")).toBe(true);
    }
  });

  it("soporte ve pero no gestiona (código y semilla)", () => {
    expect(hasCapability("soporte", "grabaciones.ver")).toBe(true);
    expect(hasCapability("soporte", "grabaciones.gestionar")).toBe(false);
    expect(byKey("soporte").capabilities).toContain("grabaciones.ver");
    expect(byKey("soporte").capabilities).not.toContain("grabaciones.gestionar");
  });

  it("dirección y coordinación tienen ambas; administración ninguna", () => {
    for (const key of ["direccion", "coordinacion"]) {
      expect(byKey(key).capabilities).toContain("grabaciones.ver");
      expect(byKey(key).capabilities).toContain("grabaciones.gestionar");
    }
    expect(byKey("administracion").capabilities).not.toContain("grabaciones.ver");
  });
});

/**
 * 031 (DV-006) — `correcciones.aprobar`: publicar la corrección que mandó un
 * profesor en una evaluación que requiere aprobación.
 *
 * Soporte no la tiene: aprobar una nota es decidir sobre la cursada de un
 * alumno, y eso es de quien la coordina. Administración tampoco (026: entra
 * solo lo que hace falta para leer una fila de cobranza).
 */
describe("031 — correcciones.aprobar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;

  it("está en la lista cerrada", () => {
    expect(CAPABILITIES).toContain("correcciones.aprobar");
  });

  it("dirección y coordinación la tienen; soporte y administración no", () => {
    for (const key of ["direccion", "coordinacion"]) {
      expect(byKey(key).capabilities).toContain("correcciones.aprobar");
    }
    for (const key of ["soporte", "administracion"]) {
      expect(byKey(key).capabilities).not.toContain("correcciones.aprobar");
    }
  });

  it("en el respaldo por código, soporte tampoco", () => {
    expect(hasCapability("owner", "correcciones.aprobar")).toBe(true);
    expect(hasCapability("soporte", "correcciones.aprobar")).toBe(false);
  });
});

/**
 * 039 — `cohortes.confirmar`: confirmar una cohorte dispara el aviso a Soporte
 * y, más cerca del inicio, los de facturación a Administración. Es decisión de
 * quien dirige o coordina la cursada: soporte y administración no la reciben.
 */
describe("039 — cohortes.confirmar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;

  it("está en la lista cerrada", () => {
    expect(CAPABILITIES).toContain("cohortes.confirmar");
  });

  it("dirección y coordinación la tienen; soporte y administración no", () => {
    for (const key of ["direccion", "coordinacion"]) {
      expect(byKey(key).capabilities).toContain("cohortes.confirmar");
    }
    for (const key of ["soporte", "administracion"]) {
      expect(byKey(key).capabilities).not.toContain("cohortes.confirmar");
    }
  });

  it("en el respaldo por código: owner y member sí, soporte no", () => {
    expect(hasCapability("owner", "cohortes.confirmar")).toBe(true);
    expect(hasCapability("member", "cohortes.confirmar")).toBe(true);
    expect(hasCapability("soporte", "cohortes.confirmar")).toBe(false);
  });
});

/**
 * 045 (FR-025, DV-014) — Marketing: ver y enviar campañas, y configurar el
 * buzón (que además revierte bajas). Ver y enviar: dirección, coordinación y
 * ventas. Configurar: solo dirección. Soporte y administración, ninguna:
 * `marketing.ver` lista nombre y correo de cientos de contactos.
 */
describe("045 — marketing.ver / marketing.enviar / marketing.configurar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;
  const MARKETING: Capability[] = ["marketing.ver", "marketing.enviar", "marketing.configurar"];

  it("las tres están en la lista cerrada", () => {
    for (const c of MARKETING) expect(CAPABILITIES).toContain(c);
  });

  it("dirección tiene las tres", () => {
    for (const c of MARKETING) expect(byKey("direccion").capabilities).toContain(c);
  });

  it("coordinación ve y envía, pero no configura", () => {
    expect(byKey("coordinacion").capabilities).toContain("marketing.ver");
    expect(byKey("coordinacion").capabilities).toContain("marketing.enviar");
    expect(byKey("coordinacion").capabilities).not.toContain("marketing.configurar");
  });

  it("soporte y administración no tienen ninguna", () => {
    for (const key of ["soporte", "administracion"]) {
      for (const c of MARKETING) expect(byKey(key).capabilities, `${key} tiene ${c}`).not.toContain(c);
    }
  });

  it("respaldo por código: owner y member todo; soporte nada de marketing", () => {
    for (const c of MARKETING) {
      expect(hasCapability("owner", c)).toBe(true);
      expect(hasCapability("member", c)).toBe(true);
      expect(hasCapability("soporte", c)).toBe(false);
    }
  });
});

/**
 * 2026-12-03 — `emisoras.editar` (Nuestras empresas): capacidad PROPIA para poder
 * dársela o quitársela a un rol sin abrir toda la Configuración. De fábrica solo
 * Dirección; el dueño la reparte desde /settings/roles.
 */
describe("2026-12-03 — emisoras.editar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;
  it("solo Dirección la trae de fábrica", () => {
    expect(byKey("direccion").capabilities).toContain("emisoras.editar");
    for (const key of ["coordinacion", "soporte", "administracion", "ventas"]) {
      expect(byKey(key).capabilities, key).not.toContain("emisoras.editar");
    }
  });
  it("es independiente de `configuracion.editar`", () => {
    expect(CAPABILITIES).toContain("emisoras.editar");
    expect(CAPABILITIES).toContain("configuracion.editar");
  });
});

/**
 * 2026-12-03 — `objetivos.editar` (objetivo de facturación anual): capacidad PROPIA
 * para repartirla por rol. De fábrica solo Dirección.
 */
describe("2026-12-03 — objetivos.editar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;
  it("solo Dirección la trae de fábrica", () => {
    expect(byKey("direccion").capabilities).toContain("objetivos.editar");
    for (const key of ["coordinacion", "soporte", "administracion", "ventas"]) {
      expect(byKey(key).capabilities, key).not.toContain("objetivos.editar");
    }
  });
  it("no se le abre a Soporte por la vía de respaldo del código", () => {
    expect(capabilitiesFor("soporte")).not.toContain("objetivos.editar");
  });
});

/**
 * 2026-12-03 — `cobranza.avisos` (los pagos próximos a vencer en «Para resolver»):
 * de Administración, que es quien cobra. Dirección la tiene porque tiene todas
 * las capacidades; Coordinación, Soporte y Ventas no.
 */
describe("2026-12-03 — cobranza.avisos", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;
  it("Administración y Dirección la tienen; los demás no", () => {
    expect(byKey("administracion").capabilities).toContain("cobranza.avisos");
    expect(byKey("direccion").capabilities).toContain("cobranza.avisos");
    for (const key of ["coordinacion", "soporte", "ventas"]) {
      expect(byKey(key).capabilities, key).not.toContain("cobranza.avisos");
    }
  });
  it("no se le abre a Soporte por la vía de respaldo del código", () => {
    expect(capabilitiesFor("soporte")).not.toContain("cobranza.avisos");
  });
});

/**
 * 2026-12-03 — `costos.ver` / `costos.editar` (costos de un grupo: el profesor y su
 * factura, el material…): es lo que la academia le PAGA a otros, así que no se
 * reparte de fábrica a quien coordina. Dirección (que tiene todas) y Administración,
 * que carga las facturas de los proveedores.
 */
describe("2026-12-03 — costos.ver / costos.editar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;
  it("Dirección y Administración las tienen; Coordinación, Soporte y Ventas no", () => {
    for (const cap of ["costos.ver", "costos.editar"] as const) {
      expect(byKey("direccion").capabilities).toContain(cap);
      expect(byKey("administracion").capabilities).toContain(cap);
      for (const key of ["coordinacion", "soporte", "ventas"]) {
        expect(byKey(key).capabilities, `${key} ${cap}`).not.toContain(cap);
      }
    }
  });
  it("no se le abren a Soporte por la vía de respaldo del código", () => {
    expect(capabilitiesFor("soporte")).not.toContain("costos.ver");
    expect(capabilitiesFor("soporte")).not.toContain("costos.editar");
  });
});

/**
 * 2026-12-15 — `disciplinas.asignar` (bifurcación de una especialización): Dirección y
 * Coordinación; Soporte, Administración y Ventas no.
 */
describe("2026-12-15 — disciplinas.asignar", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;
  it("Dirección y Coordinación la tienen; los demás no", () => {
    expect(byKey("direccion").capabilities).toContain("disciplinas.asignar");
    expect(byKey("coordinacion").capabilities).toContain("disciplinas.asignar");
    for (const key of ["soporte", "administracion", "ventas"]) {
      expect(byKey(key).capabilities, key).not.toContain("disciplinas.asignar");
    }
  });
  it("no se le abre a Soporte por la vía de respaldo del código", () => {
    expect(capabilitiesFor("soporte")).not.toContain("disciplinas.asignar");
  });
});

/** 046 US8 (FR-026) — `reportes.ver`: Dirección y Coordinación, nadie más. */
describe("046 — reportes.ver", () => {
  const byKey = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!;
  it("Dirección y Coordinación la tienen", () => {
    expect(byKey("direccion").capabilities).toContain("reportes.ver");
    expect(byKey("coordinacion").capabilities).toContain("reportes.ver");
  });
  it("Soporte, Administración y Ventas no", () => {
    for (const key of ["soporte", "administracion", "ventas"]) {
      expect(byKey(key).capabilities, key).not.toContain("reportes.ver");
    }
  });
});
