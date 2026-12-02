import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { montoDeLaVenta, pendienteDeFacturar } from "@/lib/facturacion-regla";
import { enLaVista } from "@/lib/facturacion";
import { sinFacturar, type InscripcionParaFacturar } from "@/lib/staff-notices";
import { tareasDeFacturacion, type VentaParaFacturar } from "@/lib/tareas-del-dia";

/**
 * Una venta de monto 0 no se factura nunca: no es "pendiente de facturar".
 * Se corrige en LA regla (`pendienteDeFacturar`) y los consumidores la reciben
 * de ahí: la pantalla, el aviso de T-7/T-2 y la bandeja de Tareas de Hoy.
 * Un monto NULL (todavía sin pactar) sigue siendo pendiente, como siempre.
 */

const leer = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const base = { deBaja: false, esHija: false, invoiceNumber: null };

describe("pendienteDeFacturar — el monto de la venta", () => {
  it("monto 0 → NO es pendiente", () => {
    expect(pendienteDeFacturar({ ...base, montoDeLaVenta: 0 })).toBe(false);
  });

  it("monto positivo → pendiente", () => {
    expect(pendienteDeFacturar({ ...base, montoDeLaVenta: 500000 })).toBe(true);
  });

  it("monto NULL (sin pactar) → sigue pendiente, como hoy", () => {
    expect(pendienteDeFacturar({ ...base, montoDeLaVenta: null })).toBe(true);
  });

  it("sin dato de monto (llamadores que no lo traen) → pendiente, como hoy", () => {
    expect(pendienteDeFacturar(base)).toBe(true);
  });

  it("lo demás no cambia: con factura, de baja o hija no es pendiente", () => {
    expect(pendienteDeFacturar({ ...base, invoiceNumber: "F-1", montoDeLaVenta: 100 })).toBe(false);
    expect(pendienteDeFacturar({ ...base, deBaja: true, montoDeLaVenta: 100 })).toBe(false);
    expect(pendienteDeFacturar({ ...base, esHija: true, montoDeLaVenta: 100 })).toBe(false);
  });
});

describe("montoDeLaVenta — una cubierta sigue al titular de su venta", () => {
  it("una venta propia usa su monto", () => {
    expect(montoDeLaVenta({ amount: 0, billingEnrollmentId: null }, undefined)).toBe(0);
    expect(montoDeLaVenta({ amount: 900, billingEnrollmentId: null }, 0)).toBe(900);
    expect(montoDeLaVenta({ amount: null, billingEnrollmentId: null }, undefined)).toBeNull();
  });

  it("una cubierta (sin monto propio) usa el del titular", () => {
    expect(montoDeLaVenta({ amount: null, billingEnrollmentId: "en_t" }, 0)).toBe(0);
    expect(montoDeLaVenta({ amount: null, billingEnrollmentId: "en_t" }, 700)).toBe(700);
  });

  it("una cubierta cuyo titular no se encuentra queda como «sin pactar» (pendiente), no se descarta", () => {
    expect(montoDeLaVenta({ amount: null, billingEnrollmentId: "en_t" }, undefined)).toBeNull();
  });
});

describe("enLaVista — Pendientes y Facturadas", () => {
  const f = { cohortId: "coh_1", parentEnrollmentId: null, courseKind: "curso" as const, deBaja: false };

  it("monto 0 sin factura no aparece en Pendientes ni en Facturadas", () => {
    const v = { ...f, invoiceNumber: null, montoDeLaVenta: 0 };
    expect(enLaVista(v, "pendientes")).toBe(false);
    expect(enLaVista(v, "facturadas")).toBe(false);
  });

  it("monto 0 que YA tiene factura sigue figurando como facturada (no se esconde lo cargado)", () => {
    const v = { ...f, invoiceNumber: "F-1", montoDeLaVenta: 0 };
    expect(enLaVista(v, "facturadas")).toBe(true);
    expect(enLaVista(v, "pendientes")).toBe(false);
  });

  it("monto positivo o NULL sin factura → Pendientes", () => {
    expect(enLaVista({ ...f, invoiceNumber: null, montoDeLaVenta: 100 }, "pendientes")).toBe(true);
    expect(enLaVista({ ...f, invoiceNumber: null, montoDeLaVenta: null }, "pendientes")).toBe(true);
  });

  it("venta de empresa: el titular en 0 saca a TODA la venta; con monto la deja entera", () => {
    const venta = (monto: number | null) => [
      { ...f, invoiceNumber: null, montoDeLaVenta: montoDeLaVenta({ amount: monto, billingEnrollmentId: null }, undefined) },
      { ...f, invoiceNumber: null, montoDeLaVenta: montoDeLaVenta({ amount: null, billingEnrollmentId: "en_t" }, monto) },
      { ...f, invoiceNumber: null, montoDeLaVenta: montoDeLaVenta({ amount: null, billingEnrollmentId: "en_t" }, monto) },
    ];
    expect(venta(0).map((v) => enLaVista(v, "pendientes"))).toEqual([false, false, false]);
    expect(venta(1200).map((v) => enLaVista(v, "pendientes"))).toEqual([true, true, true]);
  });
});

describe("el aviso de T-7/T-2 (sinFacturar)", () => {
  const insc = (over: Partial<InscripcionParaFacturar>): InscripcionParaFacturar => ({
    enrollmentId: "en_1",
    nombre: "Ana",
    email: null,
    nationalId: null,
    invoiceNumber: null,
    amount: 1000,
    currency: "UYU",
    empresa: null,
    deBaja: false,
    esHija: false,
    ...over,
  });

  it("no incluye las ventas de monto 0, ni las cubiertas por un titular en 0", () => {
    const r = sinFacturar([
      insc({ enrollmentId: "a", amount: 0, montoDeLaVenta: 0 }),
      insc({ enrollmentId: "b", amount: null, montoDeLaVenta: 0 }),
      insc({ enrollmentId: "c", amount: 1000, montoDeLaVenta: 1000 }),
      insc({ enrollmentId: "d", amount: null, montoDeLaVenta: null }),
    ]);
    expect(r.map((x) => x.enrollmentId)).toEqual(["c", "d"]);
  });
});

describe("Tareas de Hoy — «pendientes de facturar»", () => {
  const TZ = "America/Montevideo";
  const reloj = { timeZone: TZ, now: new Date("2026-10-26T13:00:00Z") };
  const venta = (over: Partial<VentaParaFacturar> = {}): VentaParaFacturar => ({
    cohortId: "coh_3",
    cohortName: "Revit 13",
    courseName: "Revit",
    courseKind: "curso",
    parentEnrollmentId: null,
    deBaja: false,
    invoiceNumber: null,
    startDate: new Date("2026-10-29T00:00:00Z"),
    ...over,
  });

  it("las ventas de monto 0 no cuentan; el item muestra solo las que sí", () => {
    const tareas = tareasDeFacturacion(
      [venta({ montoDeLaVenta: 0 }), venta({ montoDeLaVenta: 0 }), venta({ montoDeLaVenta: 900 })],
      reloj
    );
    expect(tareas).toHaveLength(1);
    expect(tareas[0]!.detalle).toMatch(/^1 inscripción sin factura/);
  });

  it("un grupo con TODAS en 0 no genera item", () => {
    expect(tareasDeFacturacion([venta({ montoDeLaVenta: 0 })], reloj)).toEqual([]);
  });
});

describe("cada consumidor le pasa a la regla el monto de la venta", () => {
  it("la pantalla, el aviso y la bandeja leen el monto y el titular", () => {
    for (const f of ["src/server/facturacion.ts", "src/server/staff-notices.ts", "src/server/tareas-del-dia.ts"]) {
      const src = leer(f);
      expect(src).toMatch(/montoDeLaVenta\(/);
      expect(src).toMatch(/billingEnrollmentId/);
    }
  });
});
