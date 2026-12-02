import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Nuestras empresas (emisoras de facturas): alta, edición y archivo. Nunca se
 * borran, y la razón social no se repite ni distinguiendo mayúsculas/espacios.
 */

const inserts: Record<string, unknown>[] = [];
const updates: Record<string, unknown>[] = [];
const selectQueue: unknown[][] = [];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit"]) chain[m] = () => chain;
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

const fila = {
  id: "emi_1",
  organizationId: "org_1",
  legalName: "Flusor SA",
  country: "uruguay",
  taxId: null,
  archivedAt: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date("2026-12-01T00:00:00Z"),
};

vi.mock("@/lib/db", () => ({
  getRootDb: () => ({}),
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        inserts.push(v);
        return { returning: () => Promise.resolve([{ ...fila, ...v }]) };
      },
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        updates.push(v);
        return { where: () => ({ returning: () => Promise.resolve([{ ...fila, ...v }]) }) };
      },
    }),
  }),
  schema: new Proxy(
    {},
    { get: (_t, tableName) => new Proxy({}, { get: (_t2, col) => `${String(tableName)}.${String(col)}` }) }
  ),
}));

beforeEach(() => {
  inserts.length = 0;
  updates.length = 0;
  selectQueue.length = 0;
});

describe("createIssuingCompany", () => {
  it("guarda la razón social normalizada, con su país, sin sembrar nada", async () => {
    selectQueue.push([]);
    const { createIssuingCompany } = await import("@/server/issuing-companies");
    const r = await createIssuingCompany("org_1", { legalName: "  Flusor   SA ", country: "uruguay", taxId: null });
    expect(r.ok).toBe(true);
    expect(inserts[0]).toMatchObject({ organizationId: "org_1", legalName: "Flusor SA", country: "uruguay" });
    expect(String(inserts[0]!.id)).toMatch(/^emi_/);
  });

  it("una razón social repetida (otra capitalización, otros espacios) → 409", async () => {
    selectQueue.push([{ id: "emi_9" }]);
    const { createIssuingCompany } = await import("@/server/issuing-companies");
    const r = await createIssuingCompany("org_1", { legalName: "flusor sa", country: "uruguay" });
    expect(r).toMatchObject({ ok: false, status: 409, code: "razon_social_duplicada" });
    expect(inserts).toHaveLength(0);
  });
});

describe("updateIssuingCompany", () => {
  it("archivar marca la fecha y reactivar la borra; no hay borrado", async () => {
    selectQueue.push([fila], [fila]);
    const { updateIssuingCompany } = await import("@/server/issuing-companies");
    const a = await updateIssuingCompany("org_1", "emi_1", { archived: true });
    expect(a.ok && a.emisora.archived).toBe(true);
    expect(updates[0]!.archivedAt).toBeInstanceOf(Date);
    const b = await updateIssuingCompany("org_1", "emi_1", { archived: false });
    expect(b.ok).toBe(true);
    expect(updates[1]!.archivedAt).toBeNull();
  });

  it("renombrar a una razón social que ya usa OTRA → 409; conservar la propia no choca", async () => {
    selectQueue.push([fila], [{ id: "emi_2" }]);
    const { updateIssuingCompany } = await import("@/server/issuing-companies");
    expect(await updateIssuingCompany("org_1", "emi_1", { legalName: "Leravo" })).toMatchObject({
      ok: false,
      status: 409,
    });
    selectQueue.push([fila]);
    const mismo = await updateIssuingCompany("org_1", "emi_1", { legalName: "  FLUSOR sa " });
    expect(mismo.ok).toBe(true);
  });

  it("inexistente (u otra organización) → 404", async () => {
    selectQueue.push([]);
    const { updateIssuingCompany } = await import("@/server/issuing-companies");
    expect(await updateIssuingCompany("org_1", "emi_x", { archived: true })).toMatchObject({ ok: false, status: 404 });
  });

  it("el módulo no tiene ningún borrado", () => {
    const src = readFileSync(path.join(process.cwd(), "src/server/issuing-companies.ts"), "utf8");
    expect(src).not.toMatch(/\.delete\(/);
  });
});

describe("verificarEmisoraParaFactura", () => {
  it("activa → null; archivada o ajena → 422", async () => {
    const { verificarEmisoraParaFactura } = await import("@/server/issuing-companies");
    selectQueue.push([{ id: "emi_1", archivedAt: null }]);
    expect(await verificarEmisoraParaFactura("org_1", "emi_1")).toBeNull();
    selectQueue.push([{ id: "emi_1", archivedAt: new Date() }]);
    expect(await verificarEmisoraParaFactura("org_1", "emi_1")).toMatchObject({ status: 422, code: "emisora_archivada" });
    selectQueue.push([]);
    expect(await verificarEmisoraParaFactura("org_1", "emi_x")).toMatchObject({ status: 422, code: "emisora_invalida" });
  });
});
