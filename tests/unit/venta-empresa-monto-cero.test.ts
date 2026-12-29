import { beforeEach, describe, expect, it, vi } from "vitest";
import { pendienteDeFacturar, montoDeLaVenta } from "@/lib/facturacion-regla";

/**
 * 2026-12-29 — Una venta de empresa por monto 0 (curso sin costo) es válida:
 * `pasarAVentaUnica` la acepta y la venta deja de ser pendiente de facturar.
 */
const selectQueue: unknown[][] = [];
const updates: Record<string, unknown>[] = [];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy"]) chain[m] = () => chain;
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        updates.push(v);
        return { where: async () => undefined };
      },
    }),
  }),
  schema: new Proxy({}, { get: (_t, tabla) => new Proxy({}, { get: (_t2, col) => `${String(tabla)}.${String(col)}` }) }),
}));

const miembro = (id: string) => ({
  id,
  companyId: "co_1",
  cohortId: "ch_1",
  parentEnrollmentId: null,
  billingEnrollmentId: null,
  enrolledAt: new Date("2026-01-01"),
  createdAt: new Date("2026-01-01"),
  amount: null,
  archivedAt: null,
});

const input = (total: number) => ({
  companyId: "co_1",
  cohortId: "ch_1",
  titularId: "e1",
  total,
  currency: "UYU" as const,
});

beforeEach(() => {
  selectQueue.length = 0;
  updates.length = 0;
});

describe("pasarAVentaUnica con monto 0", () => {
  it("acepta total 0: la titular queda en 0 y las demás cubiertas", async () => {
    selectQueue.push([miembro("e1"), miembro("e2")], [], []);
    const { pasarAVentaUnica } = await import("@/server/venta-empresa");
    const r = await pasarAVentaUnica("org_1", input(0));
    expect(r).toMatchObject({ ok: true, titularId: "e1", cubiertas: 1 });
    expect(updates[0]).toMatchObject({ amount: 0, billingEnrollmentId: null });
    expect(updates[1]).toMatchObject({ amount: null, billingEnrollmentId: "e1" });
  });

  it("rechaza un total negativo o con decimales", async () => {
    const { pasarAVentaUnica } = await import("@/server/venta-empresa");
    for (const total of [-1, 1.5]) {
      const r = await pasarAVentaUnica("org_1", input(total));
      expect(r).toMatchObject({ ok: false, status: 422, code: "invalid_amount" });
    }
    expect(updates).toHaveLength(0);
  });

  it("una venta de monto 0 no es pendiente de facturar, ni la titular ni las cubiertas", () => {
    const titular = { amount: 0, billingEnrollmentId: null };
    const cubierta = { amount: null, billingEnrollmentId: "e1" };
    for (const f of [titular, cubierta]) {
      expect(
        pendienteDeFacturar({ deBaja: false, esHija: false, invoiceNumber: null, montoDeLaVenta: montoDeLaVenta(f, 0) })
      ).toBe(false);
    }
  });
});
