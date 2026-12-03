import { describe, expect, it } from "vitest";
import { FX_MONEDAS, FUENTE_DE_MONEDA, aUsd, tasaParaDia, tasaVerosimil, type Tasa } from "@/lib/fx-tasas";

/**
 * 2026-12-03 — Cotizaciones para el objetivo de facturación: cuántas unidades de
 * moneda local vale 1 USD (BCU para UYU, BCP para PYG, vía Frankfurter). Estas
 * reglas son puras: ni red ni base.
 */
const t = (fecha: string, rate: number): Tasa => ({ fecha, rate, source: "bcu" });

describe("aUsd", () => {
  it("USD queda igual, sin cotización", () => {
    expect(aUsd(869000, "USD", null)).toBe(869000);
  });

  it("UYU/PYG se dividen por la cotización (ambos en centésimos)", () => {
    // UYU 40.914,00 a 40,914 UYU por USD = USD 1.000,00
    expect(aUsd(4_091_400, "UYU", 40.914)).toBe(100_000);
    // PYG 6.352.210,00 a 6352,21 PYG por USD = USD 1.000,00
    expect(aUsd(635_221_000, "PYG", 6352.21)).toBe(100_000);
  });

  it("redondea al centésimo", () => {
    expect(aUsd(100, "UYU", 40.914)).toBe(2);
    expect(aUsd(1, "UYU", 40.914)).toBe(0);
  });

  it("sin cotización válida no inventa un número", () => {
    expect(aUsd(100, "UYU", null)).toBeNull();
    expect(aUsd(100, "UYU", 0)).toBeNull();
    expect(aUsd(100, "UYU", -3)).toBeNull();
    expect(aUsd(100, "UYU", Number.NaN)).toBeNull();
  });
});

describe("tasaParaDia", () => {
  const tasas = [t("2026-11-27", 40.613), t("2026-11-30", 40.784), t("2026-12-01", 40.914)];

  it("usa la del mismo día si existe", () => {
    expect(tasaParaDia(tasas, "2026-11-30")?.rate).toBe(40.784);
  });

  it("un fin de semana usa la del día hábil anterior", () => {
    expect(tasaParaDia(tasas, "2026-11-29")?.fecha).toBe("2026-11-27");
  });

  it("un día posterior a la última usa la última conocida", () => {
    expect(tasaParaDia(tasas, "2026-12-10")?.fecha).toBe("2026-12-01");
  });

  it("un día anterior a todas usa la primera conocida (mejor que descartar la factura)", () => {
    expect(tasaParaDia(tasas, "2026-01-02")?.fecha).toBe("2026-11-27");
  });

  it("sin cotizaciones devuelve null", () => {
    expect(tasaParaDia([], "2026-12-01")).toBeNull();
  });

  it("no depende del orden en que vengan", () => {
    expect(tasaParaDia([...tasas].reverse(), "2026-11-30")?.rate).toBe(40.784);
  });
});

describe("tasaVerosimil — una cotización absurda no entra", () => {
  it("acepta los valores de hoy", () => {
    expect(tasaVerosimil("UYU", 40.914)).toBe(true);
    expect(tasaVerosimil("PYG", 6352.21)).toBe(true);
  });

  it("rechaza cero, negativos, no finitos y fuera de rango", () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.04, 40_000]) {
      expect(tasaVerosimil("UYU", bad), String(bad)).toBe(false);
    }
    expect(tasaVerosimil("PYG", 6.35)).toBe(false);
    expect(tasaVerosimil("PYG", 6_352_210)).toBe(false);
  });
});

describe("fuentes", () => {
  it("UYU sale del BCU y PYG del BCP", () => {
    expect(FX_MONEDAS).toEqual(["UYU", "PYG"]);
    expect(FUENTE_DE_MONEDA.UYU).toMatchObject({ codigo: "bcu", banco: "BCU" });
    expect(FUENTE_DE_MONEDA.PYG).toMatchObject({ codigo: "bcp", banco: "BCP" });
  });
});

describe("rangosAPedir", () => {
  it("sin nada guardado, desde mediados de diciembre del año anterior hasta hoy", async () => {
    const { rangosAPedir } = await import("@/lib/fx-tasas");
    expect(rangosAPedir({ hoy: "2026-12-03", primera: null, ultima: null })).toEqual([
      { desde: "2025-12-15", hasta: "2026-12-03" },
    ]);
  });

  it("con cotizaciones guardadas, refresca desde una semana antes de la última", async () => {
    const { rangosAPedir } = await import("@/lib/fx-tasas");
    expect(rangosAPedir({ hoy: "2026-12-03", primera: "2026-01-02", ultima: "2026-12-01" })).toEqual([
      { desde: "2026-11-24", hasta: "2026-12-03" },
    ]);
  });

  it("pide un año pasado entero si lo guardado no llega a enero de ese año", async () => {
    const { rangosAPedir } = await import("@/lib/fx-tasas");
    expect(rangosAPedir({ hoy: "2026-12-03", primera: "2026-01-02", ultima: "2026-12-01", anio: 2025 })).toEqual([
      { desde: "2026-11-24", hasta: "2026-12-03" },
      { desde: "2024-12-15", hasta: "2025-12-31" },
    ]);
  });

  it("no repite un año que ya está cubierto", async () => {
    const { rangosAPedir } = await import("@/lib/fx-tasas");
    expect(rangosAPedir({ hoy: "2026-12-03", primera: "2026-01-02", ultima: "2026-12-01", anio: 2026 })).toHaveLength(1);
  });

  it("el año en curso sin cobertura llega hasta hoy, no hasta fin de año", async () => {
    const { rangosAPedir } = await import("@/lib/fx-tasas");
    expect(rangosAPedir({ hoy: "2026-12-03", primera: "2026-06-01", ultima: "2026-12-01", anio: 2026 })[1]).toEqual({
      desde: "2025-12-15",
      hasta: "2026-12-03",
    });
  });

  it("un año futuro no pide nada extra", async () => {
    const { rangosAPedir } = await import("@/lib/fx-tasas");
    expect(rangosAPedir({ hoy: "2026-12-03", primera: null, ultima: null, anio: 2027 })).toHaveLength(1);
  });
});
