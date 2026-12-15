import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-15 — Disciplinas (fase 3): el servidor que divide un módulo en ramas.
 * Sin base de datos: un doble de `getDb` con una cola de filas por tabla.
 *
 * - `dryRun` NO escribe nada (ni cursos, ni cohortes, ni marcas).
 * - Lo rechazado por el plan sale sin escribir.
 * - La ejecución real crea los cursos por `createCourse` (kind módulo), inserta
 *   cohortes y clases copiadas, re-apunta inscripciones, mueve asistencia y
 *   copia evaluaciones por `copyAssessments`; y LANZA ante cualquier falla.
 */

type Tabla = string;
const colas = new Map<Tabla, unknown[][]>();
const escrituras: { op: "insert" | "update" | "delete"; tabla: Tabla; valores: unknown }[] = [];

const POR_DEFECTO: Record<Tabla, unknown[]> = {
  assessment: [{ n: 0 }],
  moduleExclusion: [{ n: 0 }],
  offlineCourseAccess: [{ n: 0 }],
  resource: [{ n: 0 }],
  announcement: [{ n: 0 }],
  cohortCost: [{ n: 0 }],
};

function filasDe(tabla: Tabla): unknown[] {
  const cola = colas.get(tabla);
  if (cola && cola.length > 0) return cola.length > 1 ? cola.shift()! : cola[0]!;
  return POR_DEFECTO[tabla] ?? [];
}

function consulta() {
  let tabla: Tabla = "";
  const chain: Record<string, unknown> = {};
  chain.from = (t: { __tabla: string }) => {
    tabla = t.__tabla;
    return chain;
  };
  for (const m of ["innerJoin", "leftJoin", "where", "orderBy", "limit", "groupBy"]) chain[m] = () => chain;
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) => Promise.resolve(filasDe(tabla)).then(resolve);
  return chain;
}

function escritura(op: "insert" | "update" | "delete", t: { __tabla: string }) {
  const hecha = (valores: unknown) => {
    escrituras.push({ op, tabla: t.__tabla, valores });
    return Promise.resolve([valores]);
  };
  return {
    values: (v: unknown) => hecha(v),
    set: (v: unknown) => ({ where: () => hecha(v) }),
    where: () => hecha(undefined),
  };
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => consulta(),
    insert: (t: { __tabla: string }) => escritura("insert", t),
    update: (t: { __tabla: string }) => escritura("update", t),
    delete: (t: { __tabla: string }) => escritura("delete", t),
  }),
  schema: new Proxy(
    {},
    {
      get: (_t, tabla) =>
        new Proxy(
          {},
          {
            get: (_t2, col) => (col === "__tabla" ? String(tabla) : `${String(tabla)}.${String(col)}`),
          }
        ),
    }
  ),
}));

const createCourse = vi.fn();
vi.mock("@/server/courses", () => ({ createCourse: (...a: unknown[]) => createCourse(...a) }));
const copyAssessments = vi.fn();
const listAssessments = vi.fn();
vi.mock("@/server/grading", () => ({
  copyAssessments: (...a: unknown[]) => copyAssessments(...a),
  listAssessments: (...a: unknown[]) => listAssessments(...a),
}));
const sincronizar = vi.fn();
vi.mock("@/server/group-licenses", () => ({
  sincronizarLicenciasDelGrupo: (...a: unknown[]) => sincronizar(...a),
}));

import { dividirModuloEnDisciplinas } from "@/server/dividir-modulo";

const ORG = "org1";
const fecha = (n: number) => new Date(`2026-03-${String(n).padStart(2, "0")}T21:30:00.000Z`);

function cohorteOriginal(over: Record<string, unknown> = {}) {
  return {
    id: "mod",
    organizationId: ORG,
    courseId: "crs_orig",
    parentCohortId: "esp",
    position: 20,
    name: "Arquitectura",
    teacherId: "tch_sergio",
    startDate: fecha(1),
    whatsappGroupLink: "https://wa.me/x",
    autodeskId: "ad1",
    ...over,
  };
}

const clases = [1, 2, 9].map((n) => ({
  id: `cl${n}`,
  organizationId: ORG,
  cohortId: "mod",
  number: n,
  date: fecha(n),
  canceledAt: null,
  recordingUrl: n === 1 ? "https://zoom.us/rec/x" : null,
  teacherId: null,
  rescheduledFromId: null,
}));

function inscripcion(id: string) {
  return { id, contactId: `ct_${id}`, firstName: id.toUpperCase(), lastName: null, archivedAt: null };
}

function prepararModulo(over: { hermanos?: unknown[]; assessments?: number } = {}) {
  colas.set("cohort", [[cohorteOriginal()], [{ isSpecialization: true }], over.hermanos ?? [{ id: "mod" }]]);
  colas.set("classSession", [clases]);
  colas.set("enrollment", [[inscripcion("a"), inscripcion("b"), inscripcion("c")]]);
  colas.set("contact", []);
  colas.set("attendance", [
    [
      { enrollmentId: "a", classSessionId: "cl1" },
      { enrollmentId: "b", classSessionId: "cl1" },
      { enrollmentId: "b", classSessionId: "cl2" },
      { enrollmentId: "c", classSessionId: "cl9" },
    ],
    [{ n: 0 }],
  ]);
  colas.set("assessment", [[{ n: over.assessments ?? 0 }]]);
  colas.set("course", [[{ id: "crs_arq", kind: "modulo" }], [{ id: "crs_orig", categoryId: null, published: true }]]);
  colas.set("teacher", [[{ id: "tch_est" }]]);
}

const spec = {
  branches: [
    { key: "arq", name: "Arquitectura", course: { id: "crs_arq" }, enrollmentIds: ["a"] },
    {
      key: "est",
      name: "Estructura",
      course: { newName: "Módulo 2 - Estructura" },
      teacherId: "tch_est",
      enrollmentIds: ["b"],
    },
    { key: "inf", name: "Infraestructura", course: { newName: "Módulo 2 - Infraestructura" }, enrollmentIds: ["c"] },
  ],
};

beforeEach(() => {
  colas.clear();
  escrituras.length = 0;
  createCourse.mockReset();
  let n = 0;
  createCourse.mockImplementation(async () => ({ ok: true, id: `crs_new_${++n}`, course: {} }));
  copyAssessments.mockReset();
  copyAssessments.mockResolvedValue({ ok: true, data: { copiadas: 1, omitidas: [], aviso: null, assessments: [] } });
  listAssessments.mockReset();
  listAssessments.mockResolvedValue([]);
  sincronizar.mockReset();
  sincronizar.mockResolvedValue({ sinStock: [] });
});

describe("dividirModuloEnDisciplinas — ensayo", () => {
  it("devuelve el plan y no escribe nada", async () => {
    prepararModulo();
    const r = await dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: true });
    expect(r?.ok).toBe(true);
    if (r?.ok) {
      expect(r.dryRun).toBe(true);
      expect(r.plan.totales).toMatchObject({ cohortesACrear: 2, cursosACrear: 2, clasesACrear: 6, marcasAMover: 3 });
      expect(r.aplicado).toBeUndefined();
    }
    expect(escrituras).toEqual([]);
    expect(createCourse).not.toHaveBeenCalled();
    expect(copyAssessments).not.toHaveBeenCalled();
  });

  it("módulo inexistente: null (404 de la ruta)", async () => {
    colas.set("cohort", [[]]);
    expect(await dividirModuloEnDisciplinas(ORG, "nope", spec, { dryRun: true })).toBeNull();
  });

  it("ya bifurcado: 409 sin escribir, aun con dryRun:false", async () => {
    prepararModulo({ hermanos: [{ id: "mod" }, { id: "otro" }] });
    const r = await dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false });
    expect(r).toMatchObject({ ok: false, status: 409, code: "ya_bifurcado" });
    expect(escrituras).toEqual([]);
    expect(createCourse).not.toHaveBeenCalled();
  });

  it("un curso que no es de tipo módulo se rechaza antes de escribir", async () => {
    prepararModulo();
    colas.set("course", [[{ id: "crs_arq", kind: "curso" }]]);
    const r = await dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false });
    expect(r).toMatchObject({ ok: false, code: "curso_no_es_modulo" });
    expect(escrituras).toEqual([]);
  });
});

describe("dividirModuloEnDisciplinas — ejecución", () => {
  it("crea los cursos módulo, cohortes y clases copiadas, y mueve inscripciones y asistencia", async () => {
    prepararModulo();
    const r = await dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false, actor: "u1" });
    expect(r?.ok).toBe(true);

    expect(createCourse).toHaveBeenCalledTimes(2);
    expect(createCourse.mock.calls[0]![1]).toMatchObject({ name: "Módulo 2 - Estructura", kind: "modulo" });

    const por = (op: string, tabla: string) => escrituras.filter((e) => e.op === op && e.tabla === tabla);
    // La original se renombra y cambia de curso (no se inserta de nuevo).
    expect(por("update", "cohort")[0]!.valores).toMatchObject({ name: "Arquitectura", courseId: "crs_arq" });
    const nuevas = por("insert", "cohort").map((e) => e.valores as Record<string, unknown>);
    expect(nuevas).toHaveLength(2);
    expect(nuevas[0]).toMatchObject({ name: "Estructura", courseId: "crs_new_1", teacherId: "tch_est", parentCohortId: "esp", position: 20 });
    expect(nuevas[1]).toMatchObject({ name: "Infraestructura", teacherId: null, whatsappGroupLink: null, autodeskId: null });
    expect(nuevas[0]!.id).not.toBe("mod");

    // 3 clases × 2 ramas nuevas. La grabación de la clase 1 viaja como enlace MANUAL (la
    // sincronización con Zoom nunca lo pisa); las demás no tenían; sin profesor suplente.
    const copias = por("insert", "classSession").map((e) => e.valores as Record<string, unknown>);
    expect(copias).toHaveLength(6);
    expect(copias.every((c) => c.teacherId === null)).toBe(true);
    for (const c of copias) {
      if (c.number === 1) {
        expect(c.recordingUrl).toBe("https://zoom.us/rec/x");
        expect(c.recordingSource).toBe("manual");
      } else {
        expect(c.recordingUrl).toBeNull();
        expect(c.recordingSource).toBeNull();
      }
    }
    expect(copias.map((c) => c.number)).toEqual([1, 2, 9, 1, 2, 9]);

    // Las inscripciones de las ramas nuevas se re-apuntan; la de la original no se toca.
    expect(por("update", "enrollment")).toHaveLength(2);
    // Asistencia: b mueve clases 1 y 2 (2 updates), c mueve la 9 (1 update).
    expect(por("update", "attendance")).toHaveLength(3);
    expect(por("insert", "attendance")).toHaveLength(0);
    expect(por("delete", "attendance")).toHaveLength(0);

    expect(sincronizar).toHaveBeenCalledWith(ORG, ["b", "c"]);
    if (r?.ok) {
      expect(r.aplicado?.ramas.map((x) => x.creada)).toEqual([false, true, true]);
      expect(r.aplicado?.auditoria).toMatchObject({ actor: "u1", moduloOriginalId: "mod" });
    }
  });

  it("copia las evaluaciones solo con copyAssessments y solo si la original tiene", async () => {
    prepararModulo({ assessments: 2 });
    await dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false });
    expect(copyAssessments).toHaveBeenCalledTimes(2);
    expect(copyAssessments.mock.calls.every((c) => c[1] === "mod" && c[2] !== "mod")).toBe(true);

    escrituras.length = 0;
    copyAssessments.mockClear();
    prepararModulo();
    await dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false });
    expect(copyAssessments).not.toHaveBeenCalled();
  });

  it("LANZA si falla algo (la transacción del pedido revierte)", async () => {
    prepararModulo();
    createCourse.mockResolvedValueOnce({ ok: false, status: 422, code: "invalid_body", message: "mal" });
    await expect(dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false })).rejects.toThrow(/no se pudo crear el curso/);

    prepararModulo({ assessments: 1 });
    copyAssessments.mockResolvedValueOnce({ ok: false, status: 422, code: "x", message: "no" });
    await expect(dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false })).rejects.toThrow(/evaluaciones/);
  });

  it("LANZA si quedaran marcas de personas mudadas en la original", async () => {
    prepararModulo();
    colas.set("attendance", [
      [{ enrollmentId: "b", classSessionId: "cl1" }],
      [{ n: 1 }],
    ]);
    await expect(dividirModuloEnDisciplinas(ORG, "mod", spec, { dryRun: false })).rejects.toThrow(/quedaron marcas/);
  });
});

describe("guardas estructurales", () => {
  const leer = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

  it("la ruta pide disciplinas.asignar y el ensayo es el default", () => {
    const ruta = leer("src/app/api/cohorts/[id]/split-disciplines/route.ts");
    expect(ruta).toMatch(/POST = requireCapability\(\s*"disciplinas\.asignar"/);
    expect(leer("src/lib/dividir-modulo.ts")).toMatch(/dryRun: z\.boolean\(\)\.default\(true\)/);
  });

  it("el servidor no compara roles, no responde 403 y no usa createCohort", () => {
    const s = leer("src/server/dividir-modulo.ts");
    expect(s).not.toMatch(/role\s*===|\.role\s*==/);
    expect(s).not.toMatch(/403/);
    expect(s).not.toMatch(/createCohort\(|import[^;]*createCohort/);
  });

  it("el CLI usa la misma función y es ensayo salvo --apply", () => {
    const c = leer("scripts/dividir-modulo.ts");
    expect(c).toContain("dividirModuloEnDisciplinas");
    expect(c).toContain("dryRun: !apply");
  });
});
