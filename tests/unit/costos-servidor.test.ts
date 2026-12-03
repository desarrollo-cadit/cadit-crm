import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-03 — Costos de un grupo: lo que escribe el servidor, contra una base
 * simulada (mismo patrón que `billing-payments.test.ts`).
 */
const selectQueue: unknown[][] = [];
const inserts: { values: Record<string, unknown> }[] = [];
let updateRows: unknown[] = [{ id: "cc_1" }];
let deleteRows: unknown[] = [{ id: "cc_1" }];
const updateSets: Record<string, unknown>[] = [];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy"]) chain[m] = () => chain;
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getRootDb: () => ({ transaction: async (fn: (tx: unknown) => unknown) => fn({ execute: async () => [] }) }),
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    insert: () => ({ values: (values: Record<string, unknown>) => { inserts.push({ values }); return Promise.resolve([]); } }),
    update: () => ({ set: (v: Record<string, unknown>) => { updateSets.push(v); return { where: () => ({ returning: () => Promise.resolve(updateRows) }) }; } }),
    delete: () => ({ where: () => ({ returning: () => Promise.resolve(deleteRows) }) }),
  }),
  schema: new Proxy({}, { get: (_t, tabla) => new Proxy({}, { get: (_t2, col) => `${String(tabla)}.${String(col)}` }) }),
}));

const input = {
  category: "profesor" as const,
  teacherId: "tch_1",
  supplier: "Arq. Pérez",
  detail: null,
  amount: 80_000,
  currency: "UYU" as const,
  invoiceNumber: "A-1",
  invoiceDate: "2026-11-20",
  paidOn: null,
  notes: null,
};

beforeEach(() => {
  selectQueue.length = 0;
  inserts.length = 0;
  updateSets.length = 0;
  updateRows = [{ id: "cc_1" }];
  deleteRows = [{ id: "cc_1" }];
});

describe("crearCosto", () => {
  it("guarda el costo en el grupo, con quién lo cargó", async () => {
    selectQueue.push([{ id: "coh_1" }], [{ id: "tch_1" }]);
    const { crearCosto } = await import("@/server/cohort-costs");
    const r = await crearCosto("org_1", "coh_1", input, "usr_1");
    expect(r.ok).toBe(true);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.values).toMatchObject({
      organizationId: "org_1",
      cohortId: "coh_1",
      category: "profesor",
      teacherId: "tch_1",
      amount: 80_000,
      currency: "UYU",
      invoiceNumber: "A-1",
      createdBy: "usr_1",
    });
  });

  it("un grupo que no existe → 404 y no escribe", async () => {
    selectQueue.push([]);
    const { crearCosto } = await import("@/server/cohort-costs");
    expect(await crearCosto("org_1", "coh_x", input, "usr_1")).toMatchObject({ ok: false, status: 404 });
    expect(inserts).toHaveLength(0);
  });

  it("un profesor que no es de la organización → 422 y no escribe", async () => {
    selectQueue.push([{ id: "coh_1" }], []);
    const { crearCosto } = await import("@/server/cohort-costs");
    expect(await crearCosto("org_1", "coh_1", input, "usr_1")).toMatchObject({ ok: false, status: 422, code: "profesor_invalido" });
    expect(inserts).toHaveLength(0);
  });

  it("sin profesor (otra categoría) no consulta ni exige uno", async () => {
    selectQueue.push([{ id: "coh_1" }]);
    const { crearCosto } = await import("@/server/cohort-costs");
    const r = await crearCosto("org_1", "coh_1", { ...input, category: "material", teacherId: null }, "usr_1");
    expect(r.ok).toBe(true);
  });
});

describe("actualizarCosto / borrarCosto", () => {
  it("corrige un costo y toca su fecha de actualización", async () => {
    selectQueue.push([{ id: "tch_1" }]);
    const { actualizarCosto } = await import("@/server/cohort-costs");
    expect(await actualizarCosto("org_1", "cc_1", input)).toEqual({ ok: true });
    expect(updateSets[0]).toMatchObject({ amount: 80_000, category: "profesor" });
    expect(updateSets[0]!.updatedAt).toBeInstanceOf(Date);
  });

  it("un costo que no existe (o es de otra organización) → 404", async () => {
    updateRows = [];
    deleteRows = [];
    selectQueue.push([{ id: "tch_1" }]);
    const { actualizarCosto, borrarCosto } = await import("@/server/cohort-costs");
    expect(await actualizarCosto("org_1", "cc_x", input)).toMatchObject({ ok: false, status: 404 });
    expect(await borrarCosto("org_1", "cc_x")).toMatchObject({ ok: false, status: 404 });
  });

  it("borra un costo", async () => {
    const { borrarCosto } = await import("@/server/cohort-costs");
    expect(await borrarCosto("org_1", "cc_1")).toEqual({ ok: true });
  });
});
