import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Dar de baja" y reactivar, contra una base simulada (mismo patrón que
 * `cobros-servidor.test.ts`): una cola de resultados para los `select` y el
 * registro de cada `update`. Lo que importa: qué se escribe y qué NO (nunca un
 * `delete`, nunca un pago), los dos modos de las cuotas, y que repetir el
 * pedido no hace nada.
 */
const selectQueue: unknown[][] = [];
const updates: { table: string; set: Record<string, unknown> }[] = [];
const deletes: string[] = [];
const sincronizar = vi.fn(async () => ({ sinStock: [] }));
const liberarIndividuales = vi.fn(async (..._a: unknown[]) => undefined);
const reasignarTitular = vi.fn<(org: string, id: string) => Promise<string | null>>(async () => null);

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy", "for"]) chain[m] = () => chain;
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

const tabla = (t: unknown) => String((t as { __t?: string }).__t ?? t);

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    update: (t: unknown) => ({
      set: (set: Record<string, unknown>) => {
        updates.push({ table: tabla(t), set });
        return { where: async () => [] };
      },
    }),
    delete: (t: unknown) => {
      deletes.push(tabla(t));
      return { where: async () => [] };
    },
  }),
  schema: new Proxy(
    {},
    {
      get: (_t, name) =>
        new Proxy({ __t: String(name) }, { get: (o, col) => (col === "__t" ? o.__t : `${String(name)}.${String(col)}`) }),
    }
  ),
}));
vi.mock("@/server/group-licenses", () => ({ sincronizarLicenciasDelGrupo: (...a: unknown[]) => (sincronizar as (...x: unknown[]) => unknown)(...a) }));
vi.mock("@/server/licenses", () => ({ liberarIndividualesDe: (...a: unknown[]) => liberarIndividuales(...a) }));
vi.mock("@/server/venta-empresa", () => ({ reasignarTitular: (o: string, i: string) => reasignarTitular(o, i) }));

const BAJA = { reason: "Se mudó de ciudad", pendingInstallments: "cancel" as const };

type Fila = Record<string, unknown>;
const enrol = (over: Fila = {}): Fila => ({
  id: "enr_1",
  contactId: "ct_1",
  cohortId: "co_1",
  parentEnrollmentId: null,
  withdrawnAt: null,
  billingEnrollmentId: null,
  ...over,
});

/**
 * Orden de lecturas de `darDeBajaInscripcion`: la inscripción, sus módulos, la
 * persona, el grupo, si es taller, quién queda cubierto por su venta, las
 * cuotas y lo pagado por cuota.
 */
function escenario(o: {
  fila?: Fila | null;
  hijas?: string[];
  taller?: number;
  cubiertas?: string[];
  cuotas?: Fila[];
  pagos?: Fila[];
}) {
  selectQueue.push(
    o.fila === null ? [] : [o.fila ?? enrol()],
    (o.hijas ?? []).map((id) => ({ id })),
    [{ firstName: "Ana", lastName: "Pérez" }],
    [{ name: "2026-1", course: "Revit" }],
    [{ n: o.taller ?? 0 }],
    (o.cubiertas ?? []).map((id) => ({ id })),
    o.cuotas ?? [],
    o.pagos ?? []
  );
}

const cuota = (id: string, amount: number, canceledAt: Date | null = null, enrollmentId = "enr_1"): Fila => ({
  id,
  enrollmentId,
  amount,
  canceledAt,
});

beforeEach(() => {
  selectQueue.length = 0;
  updates.length = 0;
  deletes.length = 0;
  sincronizar.mockClear();
  reasignarTitular.mockReset();
  reasignarTitular.mockResolvedValue(null);
});

describe("darDeBajaInscripcion", () => {
  it("404 si la inscripción no es de la organización", async () => {
    escenario({ fila: null });
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await darDeBajaInscripcion("org_1", "enr_x", BAJA, "usr_1");
    expect(r).toMatchObject({ ok: false, status: 404, code: "not_found" });
    expect(updates).toEqual([]);
  });

  it("ya dada de baja: 409 y no escribe nada (doble envío / segunda baja)", async () => {
    escenario({ fila: enrol({ withdrawnAt: new Date("2026-03-01T00:00:00Z") }) });
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await darDeBajaInscripcion("org_1", "enr_1", BAJA, "usr_1");
    expect(r).toMatchObject({ ok: false, status: 409, code: "ya_de_baja" });
    expect(updates).toEqual([]);
    expect(sincronizar).not.toHaveBeenCalled();
  });

  it("un módulo suelto, un taller y un lead no se dan de baja", async () => {
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    escenario({ fila: enrol({ parentEnrollmentId: "enr_madre" }) });
    expect(await darDeBajaInscripcion("org_1", "enr_1", BAJA, "u")).toMatchObject({ code: "es_un_modulo" });
    selectQueue.length = 0; // una decisión negativa corta antes de leer cuotas y pagos
    escenario({ taller: 1 });
    expect(await darDeBajaInscripcion("org_1", "enr_1", BAJA, "u")).toMatchObject({ code: "es_un_taller" });
    selectQueue.length = 0;
    escenario({ fila: enrol({ cohortId: null }) });
    expect(await darDeBajaInscripcion("org_1", "enr_1", BAJA, "u")).toMatchObject({ code: "no_es_de_un_grupo" });
    expect(updates).toEqual([]);
  });

  it("modo cancel: anula las cuotas con saldo, no toca pagos ni borra nada, y guarda quién/por qué", async () => {
    escenario({
      cuotas: [cuota("i1", 10000), cuota("i2", 10000), cuota("i3", 10000)],
      // i1 pagada entera, i2 a medias, i3 sin pagar.
      pagos: [
        { installmentId: "i1", total: "10000" },
        { installmentId: "i2", total: "4000" },
      ],
    });
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await darDeBajaInscripcion("org_1", "enr_1", BAJA, "usr_1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.importeAnulado).toBe(16000);
    expect(r.data.importeQueda).toBe(0);

    const cuotas = updates.find((u) => u.table === "installment");
    expect(cuotas?.set).toMatchObject({ canceledAt: expect.any(Date) });
    const insc = updates.find((u) => u.table === "enrollment");
    expect(insc?.set).toMatchObject({
      withdrawnAt: expect.any(Date),
      withdrawnBy: "usr_1",
      withdrawnReason: "Se mudó de ciudad",
      withdrawnDebt: "cancelled",
    });
    // La misma marca de tiempo en la baja y en las cuotas: es lo que permite reactivar.
    expect((cuotas!.set.canceledAt as Date).getTime()).toBe((insc!.set.withdrawnAt as Date).getTime());
    expect(updates.some((u) => u.table === "payment")).toBe(false);
    expect(deletes).toEqual([]);
    expect(sincronizar).toHaveBeenCalledWith("org_1", ["enr_1"]);
    expect(liberarIndividuales).toHaveBeenCalledWith("org_1", ["enr_1"]);
  });

  it("modo keep: no anula ninguna cuota; la deuda queda cobrable y se marca 'kept'", async () => {
    escenario({ cuotas: [cuota("i1", 10000), cuota("i2", 10000)], pagos: [{ installmentId: "i1", total: "2500" }] });
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await darDeBajaInscripcion("org_1", "enr_1", { ...BAJA, pendingInstallments: "keep" }, "usr_1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.importeAnulado).toBe(0);
    expect(r.data.importeQueda).toBe(17500);
    expect(updates.some((u) => u.table === "installment")).toBe(false);
    expect(updates.find((u) => u.table === "enrollment")?.set).toMatchObject({ withdrawnDebt: "kept" });
    expect(updates.some((u) => u.table === "payment")).toBe(false);
  });

  it("especialización: la baja de la madre estampa a sus módulos y libera las licencias de todos", async () => {
    escenario({ hijas: ["enr_h1", "enr_h2"] });
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await darDeBajaInscripcion("org_1", "enr_1", BAJA, "usr_1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.modulos).toBe(2);
    expect(sincronizar).toHaveBeenCalledWith("org_1", ["enr_1", "enr_h1", "enr_h2"]);
  });

  it("titular de una venta de empresa: la venta pasa a otra cubierta ANTES de calcular las cuotas", async () => {
    reasignarTitular.mockResolvedValue("enr_otra");
    escenario({ cubiertas: ["enr_otra"], cuotas: [] });
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await darDeBajaInscripcion("org_1", "enr_1", BAJA, "usr_1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(reasignarTitular).toHaveBeenCalledWith("org_1", "enr_1");
    expect(r.data.nuevaTitularId).toBe("enr_otra");
  });

  it("una cubierta por la venta de su empresa no mueve ninguna venta", async () => {
    escenario({ fila: enrol({ billingEnrollmentId: "enr_titular" }), cubiertas: [] });
    const { darDeBajaInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await darDeBajaInscripcion("org_1", "enr_1", BAJA, "usr_1");
    expect(r.ok).toBe(true);
    expect(reasignarTitular).not.toHaveBeenCalled();
  });
});

describe("reactivarInscripcion", () => {
  /** La inscripción, sus módulos y las cuotas anuladas. */
  function escenarioReactivar(over: { fila?: Fila | null; hijas?: string[]; cuotas?: Fila[] } = {}) {
    selectQueue.push(
      over.fila === null ? [] : [over.fila ?? enrol({ withdrawnAt: AT, withdrawnDebt: "cancelled" })],
      (over.hijas ?? []).map((id) => ({ id })),
      over.cuotas ?? []
    );
  }
  const AT = new Date("2026-03-01T12:00:00Z");

  it("si no está de baja: 409", async () => {
    escenarioReactivar({ fila: enrol() });
    const { reactivarInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await reactivarInscripcion("org_1", "enr_1", "usr_1");
    expect(r).toMatchObject({ ok: false, status: 409, code: "no_esta_de_baja" });
    expect(updates).toEqual([]);
  });

  it("limpia la baja y repone SOLO las cuotas anuladas por ella (no las de una refinanciación)", async () => {
    escenarioReactivar({
      cuotas: [
        { id: "i1", canceledAt: AT },
        { id: "i2", canceledAt: new Date(AT.getTime() + 500) },
        { id: "i_vieja", canceledAt: new Date("2026-01-05T00:00:00Z") },
      ],
    });
    const { reactivarInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await reactivarInscripcion("org_1", "enr_1", "usr_1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.cuotasRepuestas).toBe(2);
    expect(updates.find((u) => u.table === "installment")?.set).toMatchObject({ canceledAt: null });
    expect(updates.find((u) => u.table === "enrollment")?.set).toMatchObject({
      withdrawnAt: null,
      withdrawnBy: null,
      withdrawnReason: null,
      withdrawnDebt: null,
    });
    expect(sincronizar).toHaveBeenCalled();
    expect(deletes).toEqual([]);
  });

  it("con las cuotas dejadas pendientes no repone nada", async () => {
    escenarioReactivar({ fila: enrol({ withdrawnAt: AT, withdrawnDebt: "kept" }), cuotas: [] });
    const { reactivarInscripcion } = await import("@/server/enrollment-withdraw");
    const r = await reactivarInscripcion("org_1", "enr_1", "usr_1");
    expect(r.ok).toBe(true);
    expect(updates.some((u) => u.table === "installment")).toBe(false);
  });
});
