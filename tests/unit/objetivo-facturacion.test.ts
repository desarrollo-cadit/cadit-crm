import { describe, expect, it } from "vitest";
import {
  calcularProgreso,
  diaDelAnio,
  type FacturaParaObjetivo,
} from "@/lib/objetivo-facturacion";
import type { Tasa } from "@/lib/fx-tasas";

/**
 * 2026-12-03 — Objetivo de facturación anual: lo facturado acumulado mes a mes
 * (todo en USD) contra el ritmo esperado, que arranca lineal (objetivo ÷ 12 por
 * mes). Reglas puras: la lectura de facturas y cotizaciones vive en el servidor.
 */
const UYU: Tasa[] = [
  { fecha: "2026-01-02", rate: 40, source: "bcu" },
  { fecha: "2026-06-01", rate: 41, source: "bcu" },
  { fecha: "2026-11-30", rate: 40.784, source: "bcu" },
];
const PYG: Tasa[] = [{ fecha: "2026-01-02", rate: 6000, source: "bcp" }];
const TASAS = { UYU, PYG };

const f = (dia: string | null, amount: number, currency: FacturaParaObjetivo["currency"]): FacturaParaObjetivo => ({
  dia,
  amount,
  currency,
});

describe("diaDelAnio", () => {
  it("cuenta desde 1", () => {
    expect(diaDelAnio("2026-01-01")).toEqual({ dia: 1, total: 365 });
    expect(diaDelAnio("2026-12-31")).toEqual({ dia: 365, total: 365 });
    expect(diaDelAnio("2028-12-31")).toEqual({ dia: 366, total: 366 });
  });
});

describe("calcularProgreso", () => {
  const base = { year: 2026, objetivo: 1_200_000, tasas: TASAS, hoy: "2026-06-15" };

  it("suma todo en USD y acumula por mes, cada factura con la cotización de SU día", () => {
    const p = calcularProgreso({
      ...base,
      facturas: [
        f("2026-01-15", 100_000, "USD"),
        // 4.000.000 centésimos de UYU a 40 = USD 1.000,00
        f("2026-02-10", 4_000_000, "UYU"),
        // a 41 (cotización del 1/6): 4.100.000 / 41 = 100.000
        f("2026-06-10", 4_100_000, "UYU"),
        // 600.000.000 de PYG a 6000 = 100.000
        f("2026-03-05", 600_000_000, "PYG"),
      ],
    });
    expect(p.facturado).toBe(400_000);
    expect(p.meses.map((m) => m.facturado)).toEqual([
      100_000, 200_000, 300_000, 300_000, 300_000, 400_000, null, null, null, null, null, null,
    ]);
  });

  it("el objetivo acumulado es lineal: objetivo × mes / 12", () => {
    const p = calcularProgreso({ ...base, facturas: [] });
    expect(p.meses[0]!.objetivo).toBe(100_000);
    expect(p.meses[5]!.objetivo).toBe(600_000);
    expect(p.meses[11]!.objetivo).toBe(1_200_000);
  });

  it("porcentaje y ritmo esperado a hoy (por día del año)", () => {
    const p = calcularProgreso({ ...base, facturas: [f("2026-05-01", 300_000, "USD")] });
    expect(p.porcentaje).toBeCloseTo(25, 5);
    // 15/6 = día 166 de 365
    expect(p.esperadoHoy).toBe(Math.round((1_200_000 * 166) / 365));
    expect(p.diferencia).toBe(300_000 - p.esperadoHoy!);
    expect(p.estado).toBe("atrasado");
  });

  it("adelantado si ya supera el ritmo esperado", () => {
    const p = calcularProgreso({ ...base, facturas: [f("2026-05-01", 900_000, "USD")] });
    expect(p.estado).toBe("adelantado");
  });

  it("no cuenta facturas de otro año", () => {
    const p = calcularProgreso({
      ...base,
      facturas: [f("2025-12-31", 500_000, "USD"), f("2027-01-01", 500_000, "USD"), f("2026-02-02", 100_000, "USD")],
    });
    expect(p.facturado).toBe(100_000);
  });

  it("las facturas sin ninguna fecha no se cuentan, pero se informan", () => {
    const p = calcularProgreso({ ...base, facturas: [f(null, 999_999, "USD"), f("2026-02-02", 100_000, "USD")] });
    expect(p.facturado).toBe(100_000);
    expect(p.sinFecha).toBe(1);
  });

  it("sin cotización de la moneda no se inventa: se informa", () => {
    const p = calcularProgreso({
      ...base,
      tasas: { UYU: [], PYG },
      facturas: [f("2026-02-02", 4_000_000, "UYU"), f("2026-02-03", 100_000, "USD")],
    });
    expect(p.facturado).toBe(100_000);
    expect(p.sinCotizacion).toBe(1);
  });

  it("desglosa por moneda: original y su equivalente en USD", () => {
    const p = calcularProgreso({
      ...base,
      facturas: [f("2026-02-10", 4_000_000, "UYU"), f("2026-02-11", 8_000_000, "UYU"), f("2026-02-12", 50_000, "USD")],
    });
    const uyu = p.porMoneda.find((m) => m.currency === "UYU")!;
    expect(uyu).toMatchObject({ facturas: 2, original: 12_000_000, usd: 300_000 });
    expect(p.porMoneda.find((m) => m.currency === "USD")).toMatchObject({ facturas: 1, original: 50_000, usd: 50_000 });
  });

  it("informa la cotización vigente de cada moneda (la última hasta hoy)", () => {
    const p = calcularProgreso({ ...base, hoy: "2026-12-03", facturas: [] });
    expect(p.cotizaciones).toEqual([
      { currency: "UYU", rate: 40.784, fecha: "2026-11-30", fuente: "bcu" },
      { currency: "PYG", rate: 6000, fecha: "2026-01-02", fuente: "bcp" },
    ]);
  });

  it("sin objetivo igual muestra lo facturado, sin porcentaje ni ritmo", () => {
    const p = calcularProgreso({ ...base, objetivo: null, facturas: [f("2026-02-02", 100_000, "USD")] });
    expect(p.facturado).toBe(100_000);
    expect(p.porcentaje).toBeNull();
    expect(p.esperadoHoy).toBeNull();
    expect(p.estado).toBeNull();
    expect(p.meses[0]!.objetivo).toBeNull();
  });

  it("un año pasado muestra los 12 meses completos y el objetivo entero como esperado", () => {
    const p = calcularProgreso({
      year: 2025,
      objetivo: 1_000_000,
      tasas: TASAS,
      hoy: "2026-06-15",
      facturas: [f("2025-03-03", 250_000, "USD")],
    });
    expect(p.meses.every((m) => m.facturado !== null)).toBe(true);
    expect(p.meses[11]!.facturado).toBe(250_000);
    expect(p.esperadoHoy).toBe(1_000_000);
  });

  it("un año futuro no tiene avance", () => {
    const p = calcularProgreso({ year: 2027, objetivo: 1_000_000, tasas: TASAS, hoy: "2026-06-15", facturas: [] });
    expect(p.meses.every((m) => m.facturado === null)).toBe(true);
    expect(p.esperadoHoy).toBe(0);
  });
});

describe("validación de lo que se carga", () => {
  it("un año entre 2000 y 2100", async () => {
    const { esAnioValido } = await import("@/lib/objetivo-facturacion");
    expect(esAnioValido(2026)).toBe(true);
    expect(esAnioValido(1999)).toBe(false);
    expect(esAnioValido(2101)).toBe(false);
    expect(esAnioValido(2026.5)).toBe(false);
    expect(esAnioValido(Number.NaN)).toBe(false);
  });

  it("el objetivo es un entero positivo en centésimos", async () => {
    const { objetivoSchema } = await import("@/lib/objetivo-facturacion");
    expect(objetivoSchema.safeParse({ amount: 869_000 }).success).toBe(true);
    for (const amount of [0, -5, 1.5, "100", null]) {
      expect(objetivoSchema.safeParse({ amount }).success, String(amount)).toBe(false);
    }
  });
});

describe("formato", () => {
  it("el día se lee día/mes/año", async () => {
    const { formatearDiaCorto } = await import("@/lib/objetivo-facturacion");
    expect(formatearDiaCorto("2026-12-01")).toBe("01/12/2026");
  });

  it("la cotización lleva coma decimal y miles con punto, sin ceros de más", async () => {
    const { formatearTasa } = await import("@/lib/objetivo-facturacion");
    expect(formatearTasa(40.914)).toBe("40,914");
    expect(formatearTasa(6352.21)).toBe("6.352,21");
    expect(formatearTasa(40)).toBe("40");
    expect(formatearTasa(6000)).toBe("6.000");
    expect(formatearTasa(40.91234)).toBe("40,9123");
  });
});
