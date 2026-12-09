import { beforeEach, describe, expect, it, vi } from "vitest";
import { vencimientoDeVentaSinPlan } from "@/lib/venta-empresa";

/**
 * 2026-12-09 — A company sale with an invoice, no installment plan and a balance is
 * a debt too: its due day is the invoice day plus the company's payment term.
 * Without this, a company that never paid never showed up in Morosidad.
 */

describe("vencimientoDeVentaSinPlan", () => {
  it("cash terms (or none): due on the invoice day", () => {
    const d = vencimientoDeVentaSinPlan({ invoiceDate: "2026-02-10", invoiceRecordedAt: null, terms: "contado", days: null });
    expect(d?.toISOString()).toBe("2026-02-10T00:00:00.000Z");
    const sin = vencimientoDeVentaSinPlan({ invoiceDate: "2026-02-10", invoiceRecordedAt: null, terms: null, days: null });
    expect(sin?.toISOString()).toBe("2026-02-10T00:00:00.000Z");
  });

  it("credit terms: the invoice day plus the days", () => {
    const d = vencimientoDeVentaSinPlan({ invoiceDate: "2026-02-10", invoiceRecordedAt: null, terms: "credito", days: 30 });
    expect(d?.toISOString()).toBe("2026-03-12T00:00:00.000Z");
  });

  it("an old invoice without a date falls back to the day it was recorded", () => {
    const d = vencimientoDeVentaSinPlan({
      invoiceDate: null,
      invoiceRecordedAt: new Date("2026-12-01T15:30:00Z"),
      terms: "credito",
      days: 15,
    });
    expect(d?.toISOString()).toBe("2026-12-16T00:00:00.000Z");
  });

  it("no date at all: nothing to compare, no debt is invented", () => {
    expect(vencimientoDeVentaSinPlan({ invoiceDate: null, invoiceRecordedAt: null, terms: "contado", days: null })).toBeNull();
  });
});

/* ------------------------------------------------------------ listOverdue */

const selectQueue: unknown[][] = [];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy"]) {
    chain[m] = () => chain;
  }
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({ select: () => thenableChain(selectQueue.shift() ?? []) }),
  schema: new Proxy({}, { get: (_t, tableName) => new Proxy({}, { get: (_t2, col) => `${String(tableName)}.${String(col)}` }) }),
}));

describe("listOverdue with company sales without a plan", () => {
  beforeEach(() => {
    selectQueue.length = 0;
    vi.resetModules();
  });

  const venta = (over: Record<string, unknown> = {}) => ({
    enrollmentId: "enr_1",
    amount: 3_600_000,
    currency: "UYU",
    invoiceDate: "2026-02-10",
    invoiceRecordedAt: null,
    contactId: "ct_1",
    firstName: "Joaquin",
    lastName: "Báez",
    cohortId: "coh_1",
    cohortName: "Revit Electrical",
    courseName: "Revit Electrical",
    companyId: "cia_1",
    companyName: "RHJF",
    terms: "contado",
    termDays: null,
    ...over,
  });

  it("lists the company, not the person, with the unpaid balance", async () => {
    // 1) installments (none), 2) company sales without a plan, 3) their payments
    selectQueue.push([], [venta()], [{ enrollmentId: "enr_1", total: "600000" }]);
    const { listOverdue } = await import("@/server/billing");
    const r = await listOverdue("org_1", {}, new Date("2026-03-01T12:00:00Z"));
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      enrollmentId: "enr_1",
      company: { id: "cia_1", name: "RHJF" },
      contact: { name: "Joaquin Báez" },
      overdueAmount: 3_000_000,
      currency: "UYU",
      daysOverdue: 19,
    });
    expect(r.byCurrency.find((c) => c.currency === "UYU")?.overdueTotal).toBe(3_000_000);
  });

  it("a sale that is fully paid, or not yet due, is not a debt", async () => {
    selectQueue.push([], [venta()], [{ enrollmentId: "enr_1", total: "3600000" }]);
    const { listOverdue } = await import("@/server/billing");
    expect((await listOverdue("org_1", {}, new Date("2026-03-01T12:00:00Z"))).rows).toHaveLength(0);

    selectQueue.length = 0;
    vi.resetModules();
    selectQueue.push([], [venta({ terms: "credito", termDays: 60 })], []);
    const again = await import("@/server/billing");
    expect((await again.listOverdue("org_1", {}, new Date("2026-03-01T12:00:00Z"))).rows).toHaveLength(0);
  });
});
