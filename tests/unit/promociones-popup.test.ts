import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * El popup de la web: la promoción VIGENTE con imagen que vence primero. Lo que
 * viaja es público, así que se mira también lo que NO tiene que salir.
 */

const selectQueue: unknown[][] = [];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy"]) {
    chain[m] = () => chain;
  }
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({ select: () => thenableChain(selectQueue.shift() ?? []) }),
  schema: new Proxy(
    {},
    {
      get: (_t, tableName) =>
        new Proxy({}, { get: (_t2, col) => `${String(tableName)}.${String(col)}` }),
    }
  ),
}));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ APP_BASE_URL: "https://crm.example.com/" }) }));

function fila(over: Record<string, unknown> = {}) {
  return {
    id: "promo_1",
    organizationId: "org_1",
    name: "Cyber",
    kind: "percent",
    discountPct: 30,
    discountAmount: null,
    currency: null,
    scope: "all",
    categoryId: null,
    startDate: "2026-12-01",
    endDate: "2026-12-14",
    active: true,
    popupTitle: "Cyber CadIT",
    ctaUrl: "https://cadit.com.uy/cyber",
    ctaLabel: "Ver cursos",
    imageVersion: 1735000000000,
    createdAt: new Date("2026-11-30"),
    updatedAt: new Date("2026-11-30"),
    ...over,
  };
}

beforeEach(() => {
  selectQueue.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T15:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("popupActivo", () => {
  it("devuelve la promoción con su imagen absoluta, el último día y el fin real (23:59 hora de la academia)", async () => {
    selectQueue.push([{ timezone: "America/Montevideo" }], [fila()]);
    const { popupActivo } = await import("@/server/promotions");
    const popup = await popupActivo("org_1");
    expect(popup).toEqual({
      id: "promo_1",
      name: "Cyber",
      title: "Cyber CadIT",
      imageUrl: "https://crm.example.com/api/public/promotions/promo_1/image?v=1735000000000",
      ctaUrl: "https://cadit.com.uy/cyber",
      ctaLabel: "Ver cursos",
      startsOn: "2026-12-01",
      endsOn: "2026-12-14",
      // 14/12 23:59 en Montevideo (UTC−3) = 15/12 02:59 UTC.
      endsAt: "2026-12-15T02:59:00.000Z",
      discount: { kind: "percent", pct: 30, amount: null, currency: null },
      scope: "all",
    });
  });

  it("sin imagen no hay popup", async () => {
    selectQueue.push([{ timezone: "America/Montevideo" }], [fila({ imageVersion: null })]);
    const { popupActivo } = await import("@/server/promotions");
    expect(await popupActivo("org_1")).toBeNull();
  });

  it("sin promociones vigentes no hay popup", async () => {
    selectQueue.push([{ timezone: "America/Montevideo" }], []);
    const { popupActivo } = await import("@/server/promotions");
    expect(await popupActivo("org_1")).toBeNull();
  });

  it("entre varias con imagen sale la primera de la lista (la que vence antes); sin título usa el nombre", async () => {
    selectQueue.push(
      [{ timezone: "America/Montevideo" }],
      [fila({ id: "promo_corta", name: "Flash", popupTitle: null, endDate: "2026-12-08" }), fila({ id: "promo_larga" })]
    );
    const { popupActivo } = await import("@/server/promotions");
    const popup = await popupActivo("org_1");
    expect(popup).toMatchObject({ id: "promo_corta", title: "Flash" });
  });

  it("un descuento fijo viaja en unidades MAYORES", async () => {
    selectQueue.push(
      [{ timezone: "America/Montevideo" }],
      [fila({ kind: "fixed", discountPct: null, discountAmount: 150050, currency: "UYU" })]
    );
    const { popupActivo } = await import("@/server/promotions");
    expect((await popupActivo("org_1"))?.discount).toEqual({ kind: "fixed", pct: null, amount: 1500.5, currency: "UYU" });
  });

  it("nada interno viaja: ni ventas, ni organización, ni quién la cargó", async () => {
    selectQueue.push([{ timezone: "America/Montevideo" }], [fila()]);
    const { popupActivo } = await import("@/server/promotions");
    const crudo = JSON.stringify(await popupActivo("org_1"));
    for (const prohibido of ["organizationId", "salesCount", "createdAt", "updatedAt", "active"]) {
      expect(crudo, `el popup público filtró ${prohibido}`).not.toContain(prohibido);
    }
  });
});
