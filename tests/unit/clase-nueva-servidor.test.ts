import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-18 — `crearClaseNueva`: agregar una clase a un grupo que lleva más
 * clases de las planeadas, contra una base simulada (mismo patrón que
 * `cobros-servidor.test.ts`). Lo que importa: el número va al final, hereda
 * horario y profesor del grupo, un día de receso pide confirmación y, si pasa el
 * fin del grupo, el fin y la entrega final se mueven en la misma escritura.
 */
const selectQueue: unknown[][] = [];
const inserted: Record<string, unknown>[] = [];
const updated: Record<string, unknown>[] = [];
let recesos: { cohortId: string | null; name: string; fromDate: string; toDate: string; recurring: boolean }[] = [];
let updateReturns: { id: string }[] = [{ id: "coh_1" }];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy"]) chain[m] = () => chain;
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getRootDb: () => ({}),
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    insert: () => ({
      values: async (v: Record<string, unknown>) => {
        inserted.push(v);
      },
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        updated.push(v);
        return { where: () => ({ returning: async () => updateReturns }) };
      },
    }),
  }),
  schema: new Proxy({}, { get: (_t, tabla) => new Proxy({}, { get: (_t2, col) => `${String(tabla)}.${String(col)}` }) }),
}));
vi.mock("@/server/recesses", () => ({
  leerRecesos: async () => recesos,
  borrarClasesSinHistoria: vi.fn(),
}));
vi.mock("@/server/attendance", () => ({
  hoursFromTimes: (a: string | null, b: string | null) => (a && b ? 2 : null),
}));

const dia = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const GRUPO = {
  endDate: dia("2026-12-20"),
  deliveryDeadline: dia("2026-12-30"),
  startTime: "18:30",
  endTime: "20:30",
  teacherId: "tch_1",
};
const INPUT = { date: "2026-12-15", startTime: null, endTime: null, topic: null, confirmRecess: false, puedeMoverFechas: true };

/** El grupo (1er select) y la última clase (2do). */
const grupo = (over: Record<string, unknown> = {}, ultimo: number | null = 12) => {
  selectQueue.push([{ ...GRUPO, ...over }], [{ n: ultimo }]);
};

beforeEach(() => {
  selectQueue.length = 0;
  inserted.length = 0;
  updated.length = 0;
  recesos = [];
  updateReturns = [{ id: "coh_1" }];
});

describe("crearClaseNueva", () => {
  it("dentro de las fechas: va al final, hereda horario y profesor, y no toca el grupo", async () => {
    grupo();
    const { crearClaseNueva } = await import("@/server/class-changes");
    const r = await crearClaseNueva("org_1", "coh_1", INPUT);
    expect(r.ok).toBe(true);
    expect(inserted[0]).toMatchObject({
      cohortId: "coh_1",
      number: 13,
      startTime: "18:30",
      endTime: "20:30",
      teacherId: "tch_1",
    });
    expect(updated).toEqual([]);
    expect(r.ok && r.data).toMatchObject({ number: 13, endDate: null, deliveryDeadline: null, aviso: null });
  });

  it("después del fin: estira el fin y corre la entrega los mismos días, y lo dice", async () => {
    grupo();
    const { crearClaseNueva } = await import("@/server/class-changes");
    const r = await crearClaseNueva("org_1", "coh_1", { ...INPUT, date: "2026-12-27" });
    expect(r.ok && r.data).toMatchObject({
      endDate: "2026-12-27",
      deliveryDeadline: "2027-01-06",
      aviso: "El fin del curso pasa a ser 27/12 y la entrega final a 06/01.",
    });
    expect(updated[0]).toMatchObject({ endDate: dia("2026-12-27"), deliveryDeadline: dia("2027-01-06") });
  });

  it("sin entrega final: solo se mueve el fin", async () => {
    grupo({ deliveryDeadline: null });
    const { crearClaseNueva } = await import("@/server/class-changes");
    const r = await crearClaseNueva("org_1", "coh_1", { ...INPUT, date: "2026-12-27" });
    expect(r.ok && r.data).toMatchObject({ endDate: "2026-12-27", deliveryDeadline: null });
  });

  it("sin permiso para editar el grupo no estira el fin: 403 y no escribe la clase", async () => {
    grupo();
    const { crearClaseNueva } = await import("@/server/class-changes");
    const r = await crearClaseNueva("org_1", "coh_1", { ...INPUT, date: "2026-12-27", puedeMoverFechas: false });
    expect(r).toMatchObject({ ok: false, status: 403, code: "fin_del_grupo_sin_permiso" });
    expect(inserted).toEqual([]);
  });

  it("un día de receso pide confirmación; confirmado, se crea", async () => {
    recesos = [{ cohortId: null, name: "Navidad", fromDate: "2026-12-24", toDate: "2026-12-26", recurring: false }];
    grupo();
    const { crearClaseNueva } = await import("@/server/class-changes");
    const sin = await crearClaseNueva("org_1", "coh_1", { ...INPUT, date: "2026-12-25" });
    expect(sin).toMatchObject({ ok: false, status: 409, code: "en_receso", receso: "Navidad" });
    expect(inserted).toEqual([]);

    grupo();
    const con = await crearClaseNueva("org_1", "coh_1", { ...INPUT, date: "2026-12-25", confirmRecess: true });
    expect(con.ok).toBe(true);
    expect(inserted).toHaveLength(1);
  });

  it("una fecha inválida es 422 y un grupo inexistente es 404", async () => {
    const { crearClaseNueva } = await import("@/server/class-changes");
    selectQueue.push([]);
    expect(await crearClaseNueva("org_1", "coh_x", INPUT)).toMatchObject({ ok: false, status: 404 });

    selectQueue.length = 0;
    grupo();
    expect(await crearClaseNueva("org_1", "coh_1", { ...INPUT, date: "2026-02-30" })).toMatchObject({
      ok: false,
      status: 422,
      code: "invalid_body",
    });
  });

  it("si el grupo no se pudo actualizar, LANZA para revertir la clase", async () => {
    grupo();
    updateReturns = [];
    const { crearClaseNueva } = await import("@/server/class-changes");
    await expect(crearClaseNueva("org_1", "coh_1", { ...INPUT, date: "2026-12-27" })).rejects.toThrow(
      /extender el fin del grupo/
    );
  });
});
