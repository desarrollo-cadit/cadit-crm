import { describe, expect, it } from "vitest";
import {
  DIAS_DE_COBRO,
  armarBandeja,
  reglasPermitidas,
  tareasDeCobros,
  type CuotaParaCobrar,
} from "@/lib/tareas-del-dia";
import { SYSTEM_ROLES } from "@/lib/capabilities";

/**
 * 2026-12-03 — «Pagos próximos a vencer» en Para resolver: cuando alguien genera un
 * plan de cuotas, la cuota que está por vencer aparece en la bandeja con el día
 * máximo en que esa empresa o ese alumno debería pagar. Es derivada (nada se
 * guarda): desaparece sola cuando se registra el pago.
 */
const TZ = "America/Montevideo";
/** Jueves 3/12/2026, 10:00 en Montevideo. */
const AHORA = new Date("2026-12-03T13:00:00Z");
const reloj = { timeZone: TZ, now: AHORA };
const dia = (iso: string) => new Date(`${iso}T00:00:00Z`);

const cuota = (over: Partial<CuotaParaCobrar> = {}): CuotaParaCobrar => ({
  enrollmentId: "enr_1",
  cohortId: "coh_1",
  quien: "Ana Pérez",
  esEmpresa: false,
  facturada: false,
  courseKind: "curso",
  numero: 2,
  cuotasDelPlan: 3,
  dueDate: dia("2026-12-07"),
  conSaldo: true,
  deBaja: false,
  ...over,
});

describe("quién ve «Pagos próximos a vencer»", () => {
  const de = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!.capabilities;

  it("Administración la ve (es su tarea); Dirección también, que tiene todas las capacidades", () => {
    expect(reglasPermitidas(de("administracion"))).toContain("cobros");
    expect(reglasPermitidas(de("direccion"))).toContain("cobros");
  });

  it("Coordinación, Soporte y Ventas NO: ver cobranza no alcanza, hace falta cobranza.avisos", () => {
    for (const key of ["coordinacion", "soporte", "ventas"]) {
      expect(reglasPermitidas(de(key)), key).not.toContain("cobros");
    }
    // Coordinación sí ve la cobranza (la pantalla de Facturación y Finanzas): lo que no recibe es el aviso.
    expect(de("coordinacion")).toContain("cobranza.ver");
  });

  it("la regla pide las dos capacidades: ver la cobranza (para resolverla) y recibir el aviso", () => {
    expect(reglasPermitidas(["cobranza.ver"])).not.toContain("cobros");
    expect(reglasPermitidas(["cobranza.avisos"])).not.toContain("cobros");
    expect(reglasPermitidas(["cobranza.ver", "cobranza.avisos"])).toContain("cobros");
  });
});

describe("tareasDeCobros", () => {
  it("dice quién debería pagar y hasta qué día como máximo, con la cuota", () => {
    const [t] = tareasDeCobros([cuota({ dueDate: dia("2026-12-07") })], reloj);
    expect(t).toMatchObject({ ruleId: "cobros", titulo: "Ana Pérez", fecha: "2026-12-07" });
    expect(t?.detalle).toBe("Debería pagar como máximo el lun 07/12 (en 4 días) · cuota 2 de 3");
  });

  it("una empresa figura por su razón social", () => {
    const [t] = tareasDeCobros([cuota({ quien: "Aladinos srl", esEmpresa: true })], reloj);
    expect(t?.titulo).toBe("Aladinos srl");
  });

  it("vence hoy y mañana se dicen con esas palabras, y son urgentes", () => {
    const hoy = tareasDeCobros([cuota({ dueDate: dia("2026-12-03") })], reloj)[0]!;
    const manana = tareasDeCobros([cuota({ dueDate: dia("2026-12-04") })], reloj)[0]!;
    expect(hoy.detalle).toContain("(hoy)");
    expect(manana.detalle).toContain("(mañana)");
    expect(hoy.urgencia).toBe("alta");
    expect(manana.urgencia).toBe("alta");
  });

  it("alta hasta 2 días; después, media", () => {
    expect(tareasDeCobros([cuota({ dueDate: dia("2026-12-05") })], reloj)[0]!.urgencia).toBe("alta");
    expect(tareasDeCobros([cuota({ dueDate: dia("2026-12-06") })], reloj)[0]!.urgencia).toBe("media");
  });

  it(`solo mira los próximos ${DIAS_DE_COBRO} días: lo más lejano todavía no es tarea`, () => {
    expect(tareasDeCobros([cuota({ dueDate: dia("2026-12-10") })], reloj)).toHaveLength(1);
    expect(tareasDeCobros([cuota({ dueDate: dia("2026-12-11") })], reloj)).toEqual([]);
  });

  it("lo ya vencido NO está acá (es de Morosidad)", () => {
    expect(tareasDeCobros([cuota({ dueDate: dia("2026-12-02") })], reloj)).toEqual([]);
  });

  it("una cuota ya cubierta, de una baja o de un taller no es tarea", () => {
    expect(tareasDeCobros([cuota({ conSaldo: false })], reloj)).toEqual([]);
    expect(tareasDeCobros([cuota({ deBaja: true })], reloj)).toEqual([]);
    expect(tareasDeCobros([cuota({ courseKind: "taller" })], reloj)).toEqual([]);
  });

  it("un solo item por venta: el de la cuota más próxima, avisando si hay más en la ventana", () => {
    const t = tareasDeCobros(
      [
        cuota({ numero: 3, dueDate: dia("2026-12-09") }),
        cuota({ numero: 2, dueDate: dia("2026-12-05") }),
      ],
      reloj
    );
    expect(t).toHaveLength(1);
    expect(t[0]?.detalle).toContain("cuota 2 de 3");
    expect(t[0]?.detalle).toContain("y 1 cuota más en los próximos 7 días");
  });

  it("dos ventas distintas son dos items, ordenados por el día", () => {
    const t = tareasDeCobros(
      [
        cuota({ enrollmentId: "enr_a", quien: "A", dueDate: dia("2026-12-09") }),
        cuota({ enrollmentId: "enr_b", quien: "B", dueDate: dia("2026-12-04") }),
      ],
      reloj
    );
    expect(t.map((x) => x.titulo)).toEqual(["B", "A"]);
  });

  it("el enlace lleva a donde se registra el pago: la pestaña según tenga o no factura, y el grupo", () => {
    expect(tareasDeCobros([cuota({ facturada: false })], reloj)[0]?.href).toBe("/facturacion?tab=pendientes&grupo=coh_1");
    expect(tareasDeCobros([cuota({ facturada: true })], reloj)[0]?.href).toBe("/facturacion?tab=facturadas&grupo=coh_1");
  });

  it("SIN montos: el item solo trae texto, enlace, urgencia y fecha", () => {
    const [t] = tareasDeCobros([cuota()], reloj);
    expect(Object.keys(t ?? {}).sort()).toEqual(["detalle", "fecha", "href", "ruleId", "titulo", "urgencia"]);
    expect(JSON.stringify(t)).not.toMatch(/\$|USD|UYU|PYG/);
  });
});

describe("en la bandeja", () => {
  it("se agrupa con su título y cuenta las ventas", () => {
    const tareas = tareasDeCobros(
      [cuota({ enrollmentId: "a" }), cuota({ enrollmentId: "b", quien: "Otra", dueDate: dia("2026-12-04") })],
      reloj
    );
    const g = armarBandeja(tareas).find((x) => x.ruleId === "cobros");
    expect(g).toMatchObject({ titulo: "Pagos próximos a vencer", cantidad: 2, resumen: "2 pagos próximos a vencer" });
  });
});
