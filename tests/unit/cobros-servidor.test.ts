import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-03 — `registrarCobroTotal`: el cobro del saldo completo de una venta,
 * contra una base simulada (mismo patrón que `billing-payments.test.ts`). Lo que
 * importa: que reparta bien entre las cuotas, que no cobre dos veces lo ya
 * cobrado y que, si una parte falla, LANCE (para revertir el pedido entero).
 */
const selectQueue: unknown[][] = [];
const recordPayment = vi.fn();
const listInstallments = vi.fn();
const listPayments = vi.fn();

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy"]) chain[m] = () => chain;
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getRootDb: () => ({ transaction: async (fn: (tx: unknown) => unknown) => fn({ execute: async () => [] }) }),
  getDb: () => ({ select: () => thenableChain(selectQueue.shift() ?? []) }),
  schema: new Proxy({}, { get: (_t, tabla) => new Proxy({}, { get: (_t2, col) => `${String(tabla)}.${String(col)}` }) }),
}));
vi.mock("@/server/billing", () => ({
  recordPayment: (...a: unknown[]) => recordPayment(...a),
  listInstallments: (...a: unknown[]) => listInstallments(...a),
  listPayments: (...a: unknown[]) => listPayments(...a),
}));
vi.mock("@/server/facturacion", () => ({ listarFacturacion: vi.fn() }));

const INPUT = { paidAt: new Date("2026-12-03T00:00:00Z"), method: "transferencia" as const, bank: "Itaú", recordedBy: "usr_1" };
const cuota = (number: number, balance: number, canceledAt: string | null = null) => ({ id: `i${number}`, number, balance, canceledAt });

/** La venta (1er select) y los pagos ya hechos (2do). */
const venta = (over: Record<string, unknown> = {}, pagos: number[] = []) => {
  selectQueue.push([{ amount: 90_000, billingEnrollmentId: null, ...over }], pagos.map((amount) => ({ amount })));
};

beforeEach(() => {
  selectQueue.length = 0;
  recordPayment.mockReset();
  listInstallments.mockReset();
  listPayments.mockReset();
  recordPayment.mockImplementation(async (_o: string, _e: string, i: { amount: number }) => ({
    ok: true,
    data: { id: `pay_${i.amount}`, amount: i.amount },
  }));
});

describe("registrarCobroTotal", () => {
  it("sin plan: un pago a cuenta por todo el saldo, sin aviso por parte", async () => {
    venta();
    listInstallments.mockResolvedValue([]);
    const { registrarCobroTotal } = await import("@/server/cobros");
    const r = await registrarCobroTotal("org_1", "enr_1", INPUT);
    expect(r.ok).toBe(true);
    expect(recordPayment).toHaveBeenCalledTimes(1);
    expect(recordPayment.mock.calls[0]![2]).toMatchObject({ installmentId: null, amount: 90_000, avisoInterno: false, bank: "Itaú" });
    expect(r.ok && r.data.cobrado).toBe(90_000);
  });

  it("con plan: un pago por cada cuota que falta, de la más próxima a la última", async () => {
    venta();
    listInstallments.mockResolvedValue([cuota(3, 30_000), cuota(1, 30_000), cuota(2, 30_000)]);
    const { registrarCobroTotal } = await import("@/server/cobros");
    const r = await registrarCobroTotal("org_1", "enr_1", INPUT);
    expect(recordPayment.mock.calls.map((c) => [c[2].installmentId, c[2].amount])).toEqual([
      ["i1", 30_000],
      ["i2", 30_000],
      ["i3", 30_000],
    ]);
    expect(r.ok && r.data.cobrado).toBe(90_000);
  });

  it("descuenta lo ya pagado y no toca las cuotas anuladas", async () => {
    venta({}, [30_000]);
    listInstallments.mockResolvedValue([cuota(1, 0), cuota(2, 30_000), cuota(3, 30_000), cuota(4, 99_999, "2026-11-01")]);
    const { registrarCobroTotal } = await import("@/server/cobros");
    await registrarCobroTotal("org_1", "enr_1", INPUT);
    expect(recordPayment.mock.calls.map((c) => [c[2].installmentId, c[2].amount])).toEqual([
      ["i2", 30_000],
      ["i3", 30_000],
    ]);
  });

  it("cada parte lleva una clave derivada de la del intento (el doble clic no cobra dos veces)", async () => {
    venta();
    selectQueue.splice(1, 0, []); // sin pagos previos con esa clave
    listInstallments.mockResolvedValue([cuota(1, 45_000), cuota(2, 45_000)]);
    const { registrarCobroTotal } = await import("@/server/cobros");
    await registrarCobroTotal("org_1", "enr_1", { ...INPUT, idempotencyKey: "clave" });
    expect(recordPayment.mock.calls.map((c) => c[2].idempotencyKey)).toEqual(["clave:0", "clave:1"]);
  });

  it("una venta ya cobrada por completo → 409 y no registra nada", async () => {
    venta({}, [90_000]);
    const { registrarCobroTotal } = await import("@/server/cobros");
    const r = await registrarCobroTotal("org_1", "enr_1", INPUT);
    expect(r).toMatchObject({ ok: false, status: 409, code: "ya_cobrada" });
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it("una inscripción cubierta por la venta de una empresa → 422", async () => {
    venta({ billingEnrollmentId: "enr_titular" });
    const { registrarCobroTotal } = await import("@/server/cobros");
    expect(await registrarCobroTotal("org_1", "enr_1", INPUT)).toMatchObject({ ok: false, status: 422, code: "cubierta_por_empresa" });
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it("sin monto cargado → 422", async () => {
    venta({ amount: null });
    const { registrarCobroTotal } = await import("@/server/cobros");
    expect(await registrarCobroTotal("org_1", "enr_1", INPUT)).toMatchObject({ ok: false, status: 422, code: "no_amount" });
  });

  it("una venta que no existe → 404", async () => {
    selectQueue.push([]);
    const { registrarCobroTotal } = await import("@/server/cobros");
    expect(await registrarCobroTotal("org_1", "enr_x", INPUT)).toMatchObject({ ok: false, status: 404 });
  });

  it("si una parte falla, LANZA: así se revierte el pedido y no quedan cuotas cobradas a medias", async () => {
    venta();
    listInstallments.mockResolvedValue([cuota(1, 45_000), cuota(2, 45_000)]);
    recordPayment
      .mockResolvedValueOnce({ ok: true, data: { id: "p1", amount: 45_000 } })
      .mockResolvedValueOnce({ ok: false, status: 422, code: "invalid_installment", message: "x" });
    const { registrarCobroTotal } = await import("@/server/cobros");
    await expect(registrarCobroTotal("org_1", "enr_1", INPUT)).rejects.toThrow(/cobro total/);
  });

  describe("cobro PARCIAL (monto menor al saldo)", () => {
    it("aplica el monto a las cuotas pendientes desde la más próxima; la última tocada queda parcial", async () => {
      venta();
      listInstallments.mockResolvedValue([cuota(1, 30_000), cuota(2, 30_000), cuota(3, 30_000)]);
      const { registrarCobroTotal } = await import("@/server/cobros");
      const r = await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount: 45_000 });
      expect(recordPayment.mock.calls.map((c) => [c[2].installmentId, c[2].amount])).toEqual([
        ["i1", 30_000],
        ["i2", 15_000],
      ]);
      expect(r.ok && r.data.cobrado).toBe(45_000);
    });

    it("sin plan de cuotas es un pago a cuenta por el monto", async () => {
      venta();
      listInstallments.mockResolvedValue([]);
      const { registrarCobroTotal } = await import("@/server/cobros");
      await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount: 12_345 });
      expect(recordPayment.mock.calls.map((c) => [c[2].installmentId, c[2].amount])).toEqual([[null, 12_345]]);
    });

    it("un monto igual al saldo se comporta como el cobro total de siempre", async () => {
      venta({}, [30_000]);
      listInstallments.mockResolvedValue([cuota(1, 0), cuota(2, 30_000), cuota(3, 30_000)]);
      const { registrarCobroTotal } = await import("@/server/cobros");
      await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount: 60_000 });
      expect(recordPayment.mock.calls.map((c) => [c[2].installmentId, c[2].amount])).toEqual([
        ["i2", 30_000],
        ["i3", 30_000],
      ]);
    });

    it("rechaza más que el saldo, cero y no finitos, sin registrar nada", async () => {
      const { registrarCobroTotal } = await import("@/server/cobros");
      for (const [amount, code] of [
        [90_001, "monto_mayor_al_saldo"],
        [0, "invalid_amount"],
        [-5, "invalid_amount"],
        [Number.NaN, "invalid_amount"],
        [Number.POSITIVE_INFINITY, "invalid_amount"],
      ] as const) {
        venta();
        listInstallments.mockResolvedValue([]);
        expect(await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount })).toMatchObject({ ok: false, status: 422, code });
      }
      expect(recordPayment).not.toHaveBeenCalled();
    });

    it("el saldo cuenta lo ya pagado: tras un parcial, un monto mayor al saldo nuevo se rechaza", async () => {
      venta({}, [60_000]);
      const { registrarCobroTotal } = await import("@/server/cobros");
      expect(await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount: 30_001 })).toMatchObject({
        ok: false,
        code: "monto_mayor_al_saldo",
      });
    });

    it("en otra moneda: lo recibido se reparte en proporción a lo acreditado (suma exacta) y se valida contra el monto, no el saldo", async () => {
      venta();
      listInstallments.mockResolvedValue([cuota(1, 30_000), cuota(2, 30_000), cuota(3, 30_000)]);
      const foreign = { receivedCurrency: "USD" as const, receivedAmount: 1_600_000, fxRate: 40, fxRateDate: "2026-12-03", fxSource: "bcu" };
      const { registrarCobroTotal } = await import("@/server/cobros");
      const r = await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount: 40_000, foreign });
      expect(r.ok).toBe(true);
      const partes = recordPayment.mock.calls.map((c) => c[2]);
      expect(partes.map((p) => p.amount)).toEqual([30_000, 10_000]);
      expect(partes.reduce((s, p) => s + (p.foreign?.receivedAmount ?? 0), 0)).toBe(1_600_000);
    });

    it("en otra moneda, si lo acreditado no sale de lo recibido (sin saldar) → 422 y no registra", async () => {
      venta();
      listInstallments.mockResolvedValue([]);
      const foreign = { receivedCurrency: "USD" as const, receivedAmount: 1_000, fxRate: 40, fxRateDate: null, fxSource: "bcu" };
      const { registrarCobroTotal } = await import("@/server/cobros");
      const r = await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount: 50_000, foreign });
      expect(r).toMatchObject({ ok: false, status: 422, code: "cotizacion_no_coincide" });
      expect(recordPayment).not.toHaveBeenCalled();
    });
  });

  describe("reintento con la misma clave", () => {
    it("devuelve lo ya registrado y no recalcula el reparto (no cobra de más)", async () => {
      venta();
      selectQueue.splice(1, 0, [{ id: "pay_a" }, { id: "pay_b" }]);
      listPayments.mockResolvedValue([
        { id: "pay_a", amount: 30_000 },
        { id: "pay_x", amount: 1 },
        { id: "pay_b", amount: 10_000 },
      ]);
      const { registrarCobroTotal } = await import("@/server/cobros");
      const r = await registrarCobroTotal("org_1", "enr_1", { ...INPUT, amount: 40_000, idempotencyKey: "k" });
      expect(recordPayment).not.toHaveBeenCalled();
      expect(r.ok && r.data.cobrado).toBe(40_000);
      expect(r.ok && r.data.pagos.map((x) => x.id)).toEqual(["pay_a", "pay_b"]);
    });
  });
});
