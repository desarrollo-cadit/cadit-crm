import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coincideMedio, subtotalDelMedio } from "@/lib/finanzas-filters";
import { filtrarCobros, type FilaDeCobro } from "@/lib/cobros";
import {
  ETIQUETA_DE_MEDIO,
  MEDIOS_DE_PAGO,
  MEDIOS_DE_PAGO_ELEGIBLES,
  esMedioDePago,
} from "@/lib/medios-de-pago";

/**
 * 2026-12-09 — The payment methods are ONE list: Mercado Pago, OCA, Transferencia,
 * Efectivo and Otros. "tarjeta" stays readable (old payments have it) but is no
 * longer offered.
 */

const leer = (...p: string[]) => readFileSync(path.join(process.cwd(), ...p), "utf8");

describe("payment methods", () => {
  it("offers exactly the five the academy uses, in this order", () => {
    expect(MEDIOS_DE_PAGO_ELEGIBLES).toEqual(["mercadopago", "oca", "transferencia", "efectivo", "otro"]);
    expect(MEDIOS_DE_PAGO_ELEGIBLES.map((m) => ETIQUETA_DE_MEDIO[m])).toEqual([
      "Mercado Pago",
      "OCA",
      "Transferencia",
      "Efectivo",
      "Otros",
    ]);
  });

  it("still reads the old 'tarjeta' payments but does not offer them", () => {
    expect(MEDIOS_DE_PAGO).toContain("tarjeta");
    expect(MEDIOS_DE_PAGO_ELEGIBLES).not.toContain("tarjeta");
    expect(ETIQUETA_DE_MEDIO.tarjeta).toBe("Tarjeta");
    expect(esMedioDePago("tarjeta")).toBe(true);
    expect(esMedioDePago("bitcoin")).toBe(false);
  });

  it("the routes that record a payment accept only the offered methods", () => {
    for (const ruta of [
      ["src", "app", "api", "enrollments", "[id]", "payments", "route.ts"],
      ["src", "app", "api", "cohorts", "[id]", "billing", "bulk", "route.ts"],
      // El cobro total y el de la factura de contado comparten el cuerpo (2026-12-18).
      ["src", "lib", "cobro-moneda-schema.ts"],
    ]) {
      expect(leer(...ruta), ruta.join("/")).toContain("z.enum(MEDIOS_DE_PAGO_ELEGIBLES)");
    }
    expect(leer("src", "app", "api", "enrollments", "[id]", "invoice", "route.ts")).toContain("cobroContadoSchema");
    // El cobro de Cobros (total o parcial) extiende el cuerpo de contado: mismos medios.
    expect(leer("src", "app", "api", "enrollments", "[id]", "payments", "total", "route.ts")).toContain("cobroSchema");
    expect(leer("src", "lib", "cobro-moneda-schema.ts")).toContain("cobroContadoSchema.extend(");
  });

  it("filters the cash book and the collections by method", () => {
    const caja = [
      { metodo: "oca", importe: 100 },
      { metodo: "mercadopago", importe: 250 },
      { metodo: "oca", importe: 50 },
    ];
    expect(subtotalDelMedio(caja, "oca")).toBe(150);
    expect(caja.filter((f) => coincideMedio(f, "mercadopago"))).toHaveLength(1);
    expect(caja.filter((f) => coincideMedio(f, ""))).toHaveLength(3);
    const base = {
      cohortId: "c", quien: "Ana", empresa: null, curso: "Revit", cohorte: null, estado: "pagada",
      currency: "UYU", pactado: 1, pagado: 1, saldo: 0,
    };
    const filas = [
      { ...base, ultimoCobro: { fecha: "2026-12-01", medio: "oca", banco: null } },
      { ...base, quien: "Beto", ultimoCobro: { fecha: "2026-12-02", medio: "efectivo", banco: null } },
      { ...base, quien: "Cami", ultimoCobro: null },
    ] as unknown as FilaDeCobro[];
    const f = { busqueda: "", estado: "todos" as const, cohortId: "" };
    expect(filtrarCobros(filas, { ...f, medio: "oca" }).map((x) => x.quien)).toEqual(["Ana"]);
    expect(filtrarCobros(filas, f)).toHaveLength(3);
  });

  it("no file repeats the list by hand", () => {
    for (const archivo of [
      ["src", "lib", "db", "schema.ts"],
      ["src", "server", "billing.ts"],
      ["src", "server", "billing-bulk.ts"],
      ["src", "server", "cobros.ts"],
      ["src", "server", "finanzas-periodo.ts"],
      ["src", "server", "student-portal.ts"],
      ["src", "lib", "billing-notices.ts"],
      ["src", "components", "finanzas", "finanzas-client.tsx"],
      ["src", "components", "cobros", "cobros-client.tsx"],
      ["src", "components", "cohorts", "billing-panel.tsx"],
      ["src", "components", "cohorts", "billing-bulk-panel.tsx"],
    ]) {
      expect(leer(...archivo), archivo.join("/")).not.toMatch(/"efectivo"\s*\|\s*"transferencia"|"efectivo",\s*"transferencia"/);
    }
  });
});
