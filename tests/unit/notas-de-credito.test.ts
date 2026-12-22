import { describe, expect, it } from "vitest";
import { notaDeCreditoSchema, reglaDeNotaDeCredito } from "@/lib/notas-de-credito";

/** 2026-12-22 — La nota de crédito anula una factura; sin factura no hay nada que anular. */
describe("reglaDeNotaDeCredito", () => {
  const base = { invoiceNumber: "A-100", invoiceDate: "2026-11-10", issuedOn: "2026-12-01", hoy: "2026-12-22" };

  it("anula una venta con factura", () => {
    expect(reglaDeNotaDeCredito(base)).toEqual({ ok: true });
  });
  it("sin factura no hay nada que anular", () => {
    expect(reglaDeNotaDeCredito({ ...base, invoiceNumber: null })).toMatchObject({ ok: false, code: "sin_factura" });
    expect(reglaDeNotaDeCredito({ ...base, invoiceNumber: "  " })).toMatchObject({ ok: false, code: "sin_factura" });
  });
  it("la fecha tiene que ser un día real y no futuro", () => {
    expect(reglaDeNotaDeCredito({ ...base, issuedOn: "2026-02-30" })).toMatchObject({ code: "fecha_nota_invalida" });
    expect(reglaDeNotaDeCredito({ ...base, issuedOn: "2026-12-23" })).toMatchObject({ code: "fecha_nota_invalida" });
  });
  it("no puede ser anterior a la factura que anula", () => {
    expect(reglaDeNotaDeCredito({ ...base, issuedOn: "2026-11-09" })).toMatchObject({
      code: "fecha_nota_anterior_a_la_factura",
    });
  });
  it("una factura vieja sin fecha no bloquea la nota", () => {
    expect(reglaDeNotaDeCredito({ ...base, invoiceDate: null })).toEqual({ ok: true });
  });
});

describe("notaDeCreditoSchema", () => {
  it("pide número y fecha, y rechaza claves de más", () => {
    expect(notaDeCreditoSchema.safeParse({ number: "NC-1", issuedOn: "2026-12-01" }).success).toBe(true);
    expect(notaDeCreditoSchema.safeParse({ number: " ", issuedOn: "2026-12-01" }).success).toBe(false);
    expect(notaDeCreditoSchema.safeParse({ number: "NC-1", issuedOn: "01/12/2026" }).success).toBe(false);
    expect(notaDeCreditoSchema.safeParse({ number: "NC-1", issuedOn: "2026-12-01", amount: 5 }).success).toBe(false);
  });
});
