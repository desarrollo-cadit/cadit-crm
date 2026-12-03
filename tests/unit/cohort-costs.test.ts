import { describe, expect, it } from "vitest";
import {
  CATEGORIAS_DE_COSTO,
  ETIQUETA_DE_CATEGORIA,
  costoSchema,
  resumenDeCostos,
  type CostoDelGrupo,
} from "@/lib/cohort-costs";

/**
 * 2026-12-03 — Costos de un GRUPO: lo que cuesta dictarlo (el profesor y su
 * factura, el material, la plataforma, el alquiler…), para compararlo con lo
 * cobrado. Las categorías son una lista CERRADA: con texto libre «Profesor»,
 * «profe» y «Prof.» serían tres cosas distintas y ningún gráfico las juntaría.
 */
const base = { category: "profesor", amount: 80_000, currency: "UYU" } as const;

describe("categorías", () => {
  it("la lista es cerrada y cada una tiene su etiqueta", () => {
    expect([...CATEGORIAS_DE_COSTO]).toEqual(["profesor", "material", "plataforma", "alquiler", "publicidad", "otro"]);
    for (const c of CATEGORIAS_DE_COSTO) expect(ETIQUETA_DE_CATEGORIA[c], c).toBeTruthy();
  });
});

describe("costoSchema", () => {
  it("el costo de un profesor con su factura", () => {
    const r = costoSchema.parse({
      ...base,
      teacherId: "tch_1",
      supplier: "  Arq. Pérez ",
      invoiceNumber: " A-123 ",
      invoiceDate: "2026-11-20",
      paidOn: "2026-12-01",
    });
    expect(r).toMatchObject({
      category: "profesor",
      teacherId: "tch_1",
      supplier: "Arq. Pérez",
      invoiceNumber: "A-123",
      invoiceDate: "2026-11-20",
      paidOn: "2026-12-01",
    });
  });

  it("«Otro» exige el detalle: sin él no se sabe qué es", () => {
    expect(costoSchema.safeParse({ ...base, category: "otro" }).success).toBe(false);
    expect(costoSchema.safeParse({ ...base, category: "otro", detail: "   " }).success).toBe(false);
    expect(costoSchema.safeParse({ ...base, category: "otro", detail: "Catering del cierre" }).success).toBe(true);
  });

  it("las demás categorías no lo exigen", () => {
    for (const category of CATEGORIAS_DE_COSTO.filter((c) => c !== "otro")) {
      expect(costoSchema.safeParse({ ...base, category }).success, category).toBe(true);
    }
  });

  it("lo vacío queda en null, no en un texto en blanco", () => {
    const r = costoSchema.parse({ ...base, supplier: "", invoiceNumber: "  ", notes: "", invoiceDate: null, paidOn: null });
    expect(r).toMatchObject({ supplier: null, invoiceNumber: null, notes: null, invoiceDate: null, paidOn: null });
  });

  it("el profesor solo cuenta en la categoría Profesor: en otra se descarta", () => {
    expect(costoSchema.parse({ ...base, category: "material", teacherId: "tch_1" }).teacherId).toBeNull();
  });

  it("el monto es un entero positivo en centésimos", () => {
    for (const amount of [0, -1, 1.5, "100", null]) {
      expect(costoSchema.safeParse({ ...base, amount }).success, String(amount)).toBe(false);
    }
  });

  it("la moneda es una de la lista", () => {
    expect(costoSchema.safeParse({ ...base, currency: "EUR" }).success).toBe(false);
    expect(costoSchema.safeParse({ ...base, currency: "USD" }).success).toBe(true);
  });

  it("una fecha tiene que ser un día real", () => {
    expect(costoSchema.safeParse({ ...base, invoiceDate: "2026-02-30" }).success).toBe(false);
    expect(costoSchema.safeParse({ ...base, invoiceDate: "ayer" }).success).toBe(false);
    expect(costoSchema.safeParse({ ...base, paidOn: "2026-13-01" }).success).toBe(false);
  });

  it("la categoría tiene que existir", () => {
    expect(costoSchema.safeParse({ ...base, category: "varios" }).success).toBe(false);
  });
});

const c = (over: Partial<CostoDelGrupo> = {}): CostoDelGrupo => ({
  id: "cc_1",
  category: "profesor",
  amount: 80_000,
  currency: "UYU",
  paidOn: null,
  ...over,
});

describe("resumenDeCostos — cobrado contra costos, por moneda", () => {
  it("el resultado es lo cobrado menos los costos, y el margen sobre lo cobrado", () => {
    const [r] = resumenDeCostos([c({ amount: 80_000 }), c({ id: "2", category: "material", amount: 20_000 })], [{ currency: "UYU", amount: 400_000 }]);
    expect(r).toMatchObject({ currency: "UYU", cobrado: 400_000, costos: 100_000, resultado: 300_000 });
    expect(r!.margen).toBeCloseTo(75, 5);
  });

  it("separa lo ya pagado de lo que falta pagar a proveedores", () => {
    const [r] = resumenDeCostos([c({ amount: 80_000, paidOn: "2026-12-01" }), c({ id: "2", amount: 20_000 })], []);
    expect(r).toMatchObject({ costos: 100_000, costosPagados: 80_000, costosPorPagar: 20_000 });
  });

  it("agrupa por categoría, de mayor a menor", () => {
    const [r] = resumenDeCostos(
      [c({ amount: 80_000 }), c({ id: "2", category: "material", amount: 20_000 }), c({ id: "3", amount: 10_000 })],
      []
    );
    expect(r!.porCategoria).toEqual([
      { category: "profesor", total: 90_000 },
      { category: "material", total: 20_000 },
    ]);
  });

  it("nunca mezcla monedas: una fila por cada una", () => {
    const r = resumenDeCostos([c({ amount: 80_000 }), c({ id: "2", currency: "USD", amount: 500 })], [{ currency: "UYU", amount: 100_000 }, { currency: "USD", amount: 2_000 }]);
    expect(r.map((x) => x.currency).sort()).toEqual(["USD", "UYU"]);
    expect(r.find((x) => x.currency === "USD")).toMatchObject({ cobrado: 2_000, costos: 500, resultado: 1_500 });
  });

  it("una moneda con cobros y sin costos (o al revés) también aparece", () => {
    const r = resumenDeCostos([c({ currency: "USD", amount: 500 })], [{ currency: "UYU", amount: 100_000 }]);
    expect(r.find((x) => x.currency === "UYU")).toMatchObject({ cobrado: 100_000, costos: 0, resultado: 100_000 });
    expect(r.find((x) => x.currency === "USD")).toMatchObject({ cobrado: 0, costos: 500, resultado: -500 });
  });

  it("sin nada cobrado el margen no se inventa (null), y el resultado es negativo", () => {
    const [r] = resumenDeCostos([c({ amount: 80_000 })], []);
    expect(r).toMatchObject({ cobrado: 0, resultado: -80_000, margen: null });
  });

  it("sin costos ni cobros no hay nada que resumir", () => {
    expect(resumenDeCostos([], [])).toEqual([]);
  });
});
