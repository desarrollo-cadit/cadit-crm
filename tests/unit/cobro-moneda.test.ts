import { describe, expect, it } from "vitest";
import {
  acreditadoCoincide,
  acreditadoPor,
  cotizacionImplicita,
  cotizacionOficial,
  leyendaDeCotizacion,
  recibidoPara,
  validarCobroEnOtraMoneda,
  type TasasPorMoneda,
} from "@/lib/cobro-moneda";

const tasas: TasasPorMoneda = {
  UYU: [
    { fecha: "2026-12-16", rate: 40, source: "bcu" },
    { fecha: "2026-12-17", rate: 40.1, source: "bcu" },
  ],
  PYG: [{ fecha: "2026-12-17", rate: 7_000, source: "bcp" }],
};

describe("cotizacionOficial", () => {
  it("USD acreditado, UYU recibido: la de USD→UYU del día", () => {
    expect(cotizacionOficial({ recibida: "UYU", acreditada: "USD", tasas, dia: "2026-12-17" })).toEqual({
      rate: 40.1,
      fecha: "2026-12-17",
      fuente: "bcu",
    });
  });

  it("UYU acreditado, USD recibido: la inversa", () => {
    const c = cotizacionOficial({ recibida: "USD", acreditada: "UYU", tasas, dia: "2026-12-17" });
    expect(c?.rate).toBeCloseTo(1 / 40.1, 6);
    expect(c?.fuente).toBe("bcu");
  });

  it("un sábado usa el día hábil anterior y lo dice", () => {
    const c = cotizacionOficial({ recibida: "UYU", acreditada: "USD", tasas, dia: "2026-12-19" });
    expect(c?.fecha).toBe("2026-12-17");
  });

  it("UYU ↔ PYG se cruza por USD y nombra los dos bancos", () => {
    const c = cotizacionOficial({ recibida: "PYG", acreditada: "UYU", tasas, dia: "2026-12-17" });
    expect(c?.rate).toBeCloseTo(7_000 / 40.1, 4);
    expect(c?.fuente).toBe("bcp+bcu");
  });

  it("la misma moneda no tiene cotización, y sin tasas no se inventa una", () => {
    expect(cotizacionOficial({ recibida: "USD", acreditada: "USD", tasas, dia: "2026-12-17" })).toBeNull();
    expect(
      cotizacionOficial({ recibida: "UYU", acreditada: "USD", tasas: { UYU: [], PYG: [] }, dia: "2026-12-17" })
    ).toBeNull();
  });
});

describe("conversión", () => {
  it("convertir de ida y vuelta puede dejar un redondeo: por eso existe «saldar»", () => {
    expect(acreditadoPor(400_000, 40.1)).toBe(9_975);
    expect(recibidoPara(9_975, 40.1)).toBe(399_998);
  });

  it("la cotización implícita de saldar con una cifra redonda", () => {
    expect(cotizacionImplicita(400_000, 9_975)).toBeCloseTo(40.1003, 3);
    expect(cotizacionImplicita(0, 100)).toBeNull();
  });

  it("tolera un centésimo de redondeo, no más", () => {
    expect(acreditadoCoincide(9_975, 400_000, 40.1)).toBe(true);
    expect(acreditadoCoincide(9_900, 400_000, 40.1)).toBe(false);
  });
});

describe("validarCobroEnOtraMoneda", () => {
  const base = { receivedCurrency: "UYU" as const, receivedAmount: 400_000, fxRate: 40.1, fxRateDate: "2026-12-17", fxSource: "bcu" };

  it("acepta un cobro coherente", () => {
    expect(validarCobroEnOtraMoneda({ amount: 9_975, currency: "USD" }, base)).toBeNull();
  });

  it("rechaza la misma moneda, montos o cotizaciones inválidos", () => {
    expect(validarCobroEnOtraMoneda({ amount: 100, currency: "UYU" }, base)?.code).toBe("misma_moneda");
    expect(validarCobroEnOtraMoneda({ amount: 9_975, currency: "USD" }, { ...base, receivedAmount: 0 })?.code).toBe(
      "monto_recibido_invalido"
    );
    expect(validarCobroEnOtraMoneda({ amount: 9_975, currency: "USD" }, { ...base, fxRate: 0 })?.code).toBe(
      "cotizacion_invalida"
    );
  });

  it("rechaza lo acreditado que no sale de lo recibido, salvo al saldar", () => {
    expect(validarCobroEnOtraMoneda({ amount: 5_000, currency: "USD" }, base)?.code).toBe("cotizacion_no_coincide");
    expect(validarCobroEnOtraMoneda({ amount: 5_000, currency: "USD" }, base, { saldar: true })).toBeNull();
  });
});

describe("leyendaDeCotizacion", () => {
  it("dice banco y día, con la moneda fuerte como unidad", () => {
    expect(
      leyendaDeCotizacion({ acreditada: "USD", recibida: "UYU", rate: 40.1, fecha: "2026-12-17", fuente: "bcu" })
    ).toBe("1 USD = 40,10 UYU · BCU del 17/12");
    expect(
      leyendaDeCotizacion({ acreditada: "UYU", recibida: "USD", rate: 1 / 40.1, fecha: "2026-12-17", fuente: "bcu" })
    ).toContain("1 USD = 40,10 UYU");
  });

  it("una cotización manual no inventa banco ni día", () => {
    expect(
      leyendaDeCotizacion({ acreditada: "USD", recibida: "UYU", rate: 39.5, fecha: null, fuente: "manual" })
    ).toBe("1 USD = 39,50 UYU · cotización manual");
  });
});
