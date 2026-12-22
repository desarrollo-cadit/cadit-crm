import { describe, expect, it } from "vitest";
import { aplicarSenaSchema, estadoDeSena, fechaDeSenaValida, reglaDeAplicarSena, senaSchema } from "@/lib/senas";

/** 2026-12-22 — Señas: plata que entra antes de la venta; al aplicarla es un pago de la venta. */
const base = {
  estado: "disponible" as const,
  senaAmount: 50_000,
  senaCurrency: "UYU" as const,
  senaContactId: "ct_1",
  senaCompanyId: null,
  venta: { amount: 200_000, currency: "UYU" as const, saldo: 200_000, contactId: "ct_1", companyId: null },
};

describe("estadoDeSena", () => {
  it("disponible, aplicada o devuelta", () => {
    expect(estadoDeSena({ appliedAt: null, refundedAt: null })).toBe("disponible");
    expect(estadoDeSena({ appliedAt: new Date(), refundedAt: null })).toBe("aplicada");
    expect(estadoDeSena({ appliedAt: null, refundedAt: new Date() })).toBe("devuelta");
  });
});

describe("reglaDeAplicarSena", () => {
  it("se aplica a una venta de la misma persona, moneda y con saldo", () => {
    expect(reglaDeAplicarSena(base)).toEqual({ ok: true });
  });
  it("una seña ya usada o devuelta no se aplica de nuevo", () => {
    expect(reglaDeAplicarSena({ ...base, estado: "aplicada" })).toMatchObject({ code: "sena_no_disponible" });
    expect(reglaDeAplicarSena({ ...base, estado: "devuelta" })).toMatchObject({ code: "sena_no_disponible" });
  });
  it("tiene que ser la misma moneda: la conversión se hace al cobrar, no acá", () => {
    expect(reglaDeAplicarSena({ ...base, venta: { ...base.venta, currency: "USD" } })).toMatchObject({ code: "moneda_distinta" });
  });
  it("no puede dejar el saldo en negativo", () => {
    expect(reglaDeAplicarSena({ ...base, venta: { ...base.venta, saldo: 49_999 } })).toMatchObject({
      code: "monto_mayor_al_saldo",
    });
    expect(reglaDeAplicarSena({ ...base, venta: { ...base.venta, saldo: 50_000 } })).toEqual({ ok: true });
  });
  it("una venta sin monto no recibe la seña", () => {
    expect(reglaDeAplicarSena({ ...base, venta: { ...base.venta, amount: null } })).toMatchObject({ code: "venta_sin_monto" });
  });
  it("es de la misma persona, o de alguien de la empresa que paga", () => {
    const otra = { ...base.venta, contactId: "ct_2" };
    expect(reglaDeAplicarSena({ ...base, venta: otra })).toMatchObject({ code: "sena_de_otra_persona" });
    expect(reglaDeAplicarSena({ ...base, senaCompanyId: "co_1", venta: { ...otra, companyId: "co_1" } })).toEqual({ ok: true });
    expect(reglaDeAplicarSena({ ...base, senaCompanyId: "co_1", venta: { ...otra, companyId: "co_2" } })).toMatchObject({
      code: "sena_de_otra_persona",
    });
  });
});

describe("validación de entrada", () => {
  const ok = { contactId: "ct_1", amount: 1000, currency: "UYU", paidOn: "2026-12-01", method: "efectivo" };
  it("acepta una seña bien formada y rechaza monto, medio o claves inválidos", () => {
    expect(senaSchema.safeParse(ok).success).toBe(true);
    expect(senaSchema.safeParse({ ...ok, amount: 0 }).success).toBe(false);
    expect(senaSchema.safeParse({ ...ok, amount: 10.5 }).success).toBe(false);
    expect(senaSchema.safeParse({ ...ok, method: "bitcoin" }).success).toBe(false);
    expect(senaSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(aplicarSenaSchema.safeParse({ enrollmentId: "enr_1" }).success).toBe(true);
  });
  it("la fecha es un día real y no futuro", () => {
    expect(fechaDeSenaValida("2026-12-01", "2026-12-22")).toBe(true);
    expect(fechaDeSenaValida("2026-12-23", "2026-12-22")).toBe(false);
    expect(fechaDeSenaValida("2026-02-30", "2026-12-22")).toBe(false);
  });
});
