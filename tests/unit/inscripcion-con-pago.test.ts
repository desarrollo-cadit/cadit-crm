import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Enrollment with a payment already made: `createEnrollment` records it through
 * `recordPayment` (the only way a payment is written) inside the same request,
 * and the route asks for `cobranza.registrar` before accepting it.
 */

const inserts: unknown[] = [];
const selectQueue: unknown[][] = [];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit"]) {
    chain[m] = () => chain;
  }
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getRootDb: () => ({
    transaction: async (fn: (tx: unknown) => unknown) => fn({ execute: async () => [] }),
  }),
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        inserts.push(values);
        return {
          returning: () => Promise.resolve([{ createdAt: new Date("2026-12-11"), ...values }]),
        };
      },
    }),
    update: () => ({
      set: () => ({ where: () => ({ returning: () => Promise.resolve([]) }) }),
    }),
  }),
  schema: new Proxy(
    {},
    {
      get: (_t, tableName) =>
        new Proxy({}, { get: (_t2, col) => `${String(tableName)}.${String(col)}` }),
    }
  ),
}));

vi.mock("@/server/billing-notices-queue", () => ({ avisarAAdministracion: vi.fn(async () => {}) }));
vi.mock("@/lib/meta/client", () => ({ normalizeMx: (phone: string) => phone }));
vi.mock("@/server/contact-duplicates", () => ({ buscarContactoDuplicado: vi.fn(async () => null) }));
vi.mock("@/server/promotion-pricing", () => ({
  precioDeInscripcion: vi.fn(async () => null),
  promocionCoincideConMonto: vi.fn(async () => false),
}));
const titularParaSumar = vi.fn();
vi.mock("@/server/venta-empresa", () => ({ titularParaSumar }));

const recordPayment = vi.fn();
vi.mock("@/server/billing", () => ({ recordPayment }));

const PAYMENT = {
  amount: 500000,
  paidAt: new Date("2026-12-10"),
  method: "transferencia" as const,
  bank: "Itaú",
};

function queueEnrollment() {
  selectQueue.push(
    [{ id: "coh_1" }],
    [{ id: "sel_1", archivedAt: null }],
    [{ id: "ct_1", nationalId: null }],
    [{ id: "stg_lead" }]
  );
}

async function enroll(extra: Record<string, unknown> = {}) {
  const { createEnrollment } = await import("@/server/enrollments");
  return createEnrollment("org_1", {
    cohortId: "coh_1",
    contactId: "ct_1",
    sellerId: "sel_1",
    amount: 500000,
    ...extra,
  });
}

beforeEach(() => {
  inserts.length = 0;
  selectQueue.length = 0;
  recordPayment.mockReset();
  recordPayment.mockResolvedValue({ ok: true, data: {} });
  titularParaSumar.mockReset();
});

describe("createEnrollment with a payment", () => {
  it("records the payment against the new enrollment", async () => {
    queueEnrollment();
    const result = await enroll({ payment: { ...PAYMENT, recordedBy: "usr_1" } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(recordPayment).toHaveBeenCalledWith("org_1", result.enrollment.id, {
      ...PAYMENT,
      recordedBy: "usr_1",
      avisoInterno: undefined,
    });
  });

  it("records nothing without a payment", async () => {
    queueEnrollment();
    await enroll();
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it("throws when the payment fails, so the request rolls the enrollment back", async () => {
    queueEnrollment();
    recordPayment.mockResolvedValue({ ok: false, status: 422, code: "invalid_amount", message: "nope" });
    await expect(enroll({ payment: PAYMENT })).rejects.toThrow("nope");
  });

  it("rejects, before writing anything, a payment for a student covered by a company sale", async () => {
    selectQueue.push([{ id: "coh_1" }], [{ id: "sel_1", archivedAt: null }], [{ id: "cmp_1" }]);
    titularParaSumar.mockResolvedValue("enr_titular");
    const result = await enroll({ companyId: "cmp_1", sumarAVentaDeEmpresa: true, payment: PAYMENT });
    expect(result).toMatchObject({ ok: false, status: 422, code: "cubierta_por_empresa" });
    expect(inserts).toHaveLength(0);
    expect(recordPayment).not.toHaveBeenCalled();
  });
});
