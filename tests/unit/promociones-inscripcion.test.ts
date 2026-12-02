import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Promociones al inscribir: `createEnrollment` carga el monto con el descuento
 * SOLO cuando el pedido lo deja al servidor (`amount` omitido), y guarda
 * `promotion_id` cuando el formulario manda el monto con el que precargó la
 * promoción y sigue coincidiendo. Un monto cargado por una persona nunca se pisa.
 *
 * El precio en sí (regla, vigencia inclusiva, qué gana) se prueba en
 * `promociones.test.ts`; acá se doblan `precioDeInscripcion` y
 * `promocionCoincideConMonto` para mirar solo lo que hace el alta con ellos.
 */

const inserts: { table: unknown; values: unknown }[] = [];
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

vi.mock("@/server/billing-notices-queue", () => ({ avisarAAdministracion: vi.fn(async () => {}) }));

vi.mock("@/lib/db", () => ({
  getRootDb: () => ({
    transaction: async (fn: (tx: unknown) => unknown) => fn({ execute: async () => [] }),
  }),
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        inserts.push({ table, values });
        return {
          returning: () =>
            Promise.resolve([
              { id: (values as { id: string }).id, createdAt: new Date("2026-08-10"), ...(values as object) },
            ]),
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

vi.mock("@/lib/meta/client", () => ({ normalizeMx: (phone: string) => phone }));
vi.mock("@/server/contact-duplicates", () => ({ buscarContactoDuplicado: vi.fn(async () => null) }));

const precioDeInscripcion = vi.fn();
const promocionCoincideConMonto = vi.fn();
vi.mock("@/server/promotion-pricing", () => ({ precioDeInscripcion, promocionCoincideConMonto }));

const PRECIO_CON_PROMO = {
  list: 1000000,
  final: 700000,
  currency: "UYU",
  saved: 300000,
  discountPct: 30,
  promotion: { id: "promo_1", name: "Cyber", discountPct: 30, endsOn: "2026-12-14" },
};

function encolarAlta() {
  selectQueue.push([{ id: "coh_1" }], [{ id: "sel_1", archivedAt: null }], [{ id: "ct_1", nationalId: null }], [{ id: "stg_lead" }]);
}

async function inscribir(extra: Record<string, unknown> = {}) {
  const { createEnrollment } = await import("@/server/enrollments");
  const result = await createEnrollment("org_1", {
    cohortId: "coh_1",
    contactId: "ct_1",
    sellerId: "sel_1",
    ...extra,
  });
  expect(result.ok).toBe(true);
  return inserts.at(-1)!.values as { amount: number | null; currency: string; promotionId: string | null };
}

beforeEach(() => {
  inserts.length = 0;
  selectQueue.length = 0;
  precioDeInscripcion.mockReset();
  promocionCoincideConMonto.mockReset();
  precioDeInscripcion.mockResolvedValue(null);
  promocionCoincideConMonto.mockResolvedValue(false);
});

describe("createEnrollment — promociones", () => {
  it("sin monto en el pedido y con promoción vigente: carga el precio con descuento y la promoción", async () => {
    encolarAlta();
    precioDeInscripcion.mockResolvedValue(PRECIO_CON_PROMO);
    const fila = await inscribir();
    expect(fila).toMatchObject({ amount: 700000, currency: "UYU", promotionId: "promo_1" });
  });

  it("sin monto en el pedido y SIN promoción: queda sin monto, como siempre", async () => {
    encolarAlta();
    precioDeInscripcion.mockResolvedValue({ ...PRECIO_CON_PROMO, final: 1000000, saved: 0, discountPct: null, promotion: null });
    const fila = await inscribir();
    expect(fila).toMatchObject({ amount: null, promotionId: null });
  });

  it("un monto cargado a mano NUNCA se pisa, y ni siquiera se consulta el precio", async () => {
    encolarAlta();
    precioDeInscripcion.mockResolvedValue(PRECIO_CON_PROMO);
    const fila = await inscribir({ amount: 900000 });
    expect(fila).toMatchObject({ amount: 900000, promotionId: null });
    expect(precioDeInscripcion).not.toHaveBeenCalled();
  });

  it("monto vaciado a propósito (null): sigue sin monto", async () => {
    encolarAlta();
    precioDeInscripcion.mockResolvedValue(PRECIO_CON_PROMO);
    const fila = await inscribir({ amount: null });
    expect(fila).toMatchObject({ amount: null, promotionId: null });
  });

  it("el formulario manda el monto precargado y la promoción: si coincide, se guarda la promoción", async () => {
    encolarAlta();
    promocionCoincideConMonto.mockResolvedValue(true);
    const fila = await inscribir({ amount: 700000, promotionId: "promo_1" });
    expect(fila).toMatchObject({ amount: 700000, promotionId: "promo_1" });
    expect(promocionCoincideConMonto).toHaveBeenCalledWith("org_1", "coh_1", "promo_1", 700000, "UYU");
  });

  it("si la promoción venció o el monto ya no coincide, el monto queda y la promoción se ignora", async () => {
    encolarAlta();
    promocionCoincideConMonto.mockResolvedValue(false);
    const fila = await inscribir({ amount: 700000, promotionId: "promo_1" });
    expect(fila).toMatchObject({ amount: 700000, promotionId: null });
  });

  it("si el pedido fija otra moneda que la del precio, no se convierte ni se completa", async () => {
    encolarAlta();
    precioDeInscripcion.mockResolvedValue(PRECIO_CON_PROMO);
    const fila = await inscribir({ currency: "USD" });
    expect(fila).toMatchObject({ amount: null, currency: "USD", promotionId: null });
  });
});
