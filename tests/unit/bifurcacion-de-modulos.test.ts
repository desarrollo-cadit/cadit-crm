import { describe, expect, it } from "vitest";
import {
  bifurcacionesDelPrograma,
  etapasDelPrograma,
  modulosConOrdinal,
  planDeReorden,
} from "@/lib/program-order";
import { planDeInscripcionAModulos, type HechosDeInscripcionAModulos } from "@/lib/module-auto-enroll";

/**
 * 2026-12-15 — Bifurcación (fase 1): el módulo 2 de una especialización se parte en
 * disciplinas paralelas. Una bifurcación = módulos hermanos con la MISMA `position`.
 * Cada alumno cursa UNA rama, que se asigna a mano (fase 2): nada se inscribe solo.
 */

const m = (id: string, position: number | null, day = 1) => ({
  id,
  position,
  startDate: new Date(2026, 0, day),
});

describe("etapasDelPrograma", () => {
  it("agrupa por position: una etapa por lugar, con su número de etapa", () => {
    const etapas = etapasDelPrograma([m("m1", 10), m("b", 20, 2), m("a", 20, 1), m("m3", 30)]);
    expect(etapas.map((e) => [e.ordinal, e.modulos.map((x) => x.id), e.bifurca])).toEqual([
      [1, ["m1"], false],
      [2, ["a", "b"], true],
      [3, ["m3"], false],
    ]);
  });

  it("un módulo sin position es su propia etapa, sin número y nunca bifurca", () => {
    const etapas = etapasDelPrograma([m("x", null), m("y", null), m("m1", 10)]);
    expect(etapas.map((e) => [e.ordinal, e.bifurca])).toEqual([
      [1, false],
      [null, false],
      [null, false],
    ]);
  });

  it("bifurcacionesDelPrograma lista solo las etapas con más de un módulo", () => {
    const bif = bifurcacionesDelPrograma([m("m1", 10), m("a", 20), m("b", 20), m("c", 20), m("m3", 30)]);
    expect(bif).toEqual([{ etapa: 2, position: 20, cohortIds: ["a", "b", "c"] }]);
    expect(bifurcacionesDelPrograma([m("m1", 10), m("m2", 20)])).toEqual([]);
  });
});

describe("modulosConOrdinal — el ordinal es el número de ETAPA", () => {
  it("las tres ramas de la etapa 2 son 'Módulo 2' y la siguiente etapa es 'Módulo 3'", () => {
    const r = modulosConOrdinal([m("m1", 10), m("a", 20, 1), m("b", 20, 2), m("c", 20, 3), m("m3", 30)]);
    expect(r.map((x) => [x.id, x.ordinal])).toEqual([
      ["m1", 1],
      ["a", 2],
      ["b", 2],
      ["c", 2],
      ["m3", 3],
    ]);
  });

  it("sin position compartida se comporta como siempre (lugar en la lista)", () => {
    const r = modulosConOrdinal([m("c", 30), m("a", 10), m("b", 20), m("z", null)]);
    expect(r.map((x) => [x.id, x.ordinal])).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
      ["z", null],
    ]);
  });
});

describe("planDeReorden — no aplana las bifurcaciones", () => {
  const posiciones = new Map<string, number | null>([
    ["m1", 10],
    ["a", 20],
    ["b", 20],
    ["c", 20],
    ["m3", 30],
  ]);
  const actuales = ["m1", "a", "b", "c", "m3"];

  it("mover una etapa entera conserva la misma position en sus ramas", () => {
    const plan = planDeReorden(actuales, ["m1", "m3", "a", "b", "c"], posiciones);
    expect(plan).toEqual({
      ok: true,
      positions: [
        { id: "m1", position: 10 },
        { id: "m3", position: 20 },
        { id: "a", position: 30 },
        { id: "b", position: 30 },
        { id: "c", position: 30 },
      ],
    });
  });

  it("el orden interno de las ramas es libre", () => {
    const plan = planDeReorden(actuales, ["c", "a", "b", "m1", "m3"], posiciones);
    expect(plan.ok && plan.positions.map((p) => p.position)).toEqual([10, 10, 10, 20, 30]);
  });

  it("rechaza separar las ramas de una etapa", () => {
    const plan = planDeReorden(actuales, ["a", "m1", "b", "c", "m3"], posiciones);
    expect(plan.ok).toBe(false);
  });

  it("sin posiciones declaradas renumera como siempre (compatibilidad)", () => {
    const plan = planDeReorden(["a", "b", "c"], ["c", "a", "b"]);
    expect(plan).toEqual({
      ok: true,
      positions: [
        { id: "c", position: 10 },
        { id: "a", position: 20 },
        { id: "b", position: 30 },
      ],
    });
  });

  it("módulos sin position siguen siendo una etapa cada uno", () => {
    const pos = new Map<string, number | null>([["x", null], ["y", null]]);
    const plan = planDeReorden(["x", "y"], ["y", "x"], pos);
    expect(plan).toEqual({
      ok: true,
      positions: [
        { id: "y", position: 10 },
        { id: "x", position: 20 },
      ],
    });
  });
});

/* ------------------------------------------------------------ */

const M1 = { cohortId: "co_m1", courseId: "cu_1", label: "Módulo 1" };
const RA = { cohortId: "co_a", courseId: "cu_a", label: "Módulo 2 — Disciplina A" };
const RB = { cohortId: "co_b", courseId: "cu_b", label: "Módulo 2 — Disciplina B" };
const RC = { cohortId: "co_c", courseId: "cu_c", label: "Módulo 2 — Disciplina C" };
const FORK = [{ etapa: 2, position: 20, cohortIds: ["co_a", "co_b", "co_c"] }];

const madre = (n: number, enBaja = false) => ({
  enrollmentId: `en_${n}`,
  contactId: `ct_${n}`,
  contactName: `Alumno ${n}`,
  enBaja,
});

const hechos = (over: Partial<HechosDeInscripcionAModulos> = {}): HechosDeInscripcionAModulos => ({
  madres: [],
  modulos: [],
  hijas: [],
  inscripcionesEnModulos: [],
  exclusiones: [],
  ...over,
});

describe("planDeInscripcionAModulos — las ramas no se inscriben solas", () => {
  it("el módulo de una etapa única sigue inscribiendo; las ramas no inscriben a nadie", () => {
    const plan = planDeInscripcionAModulos(
      hechos({ madres: [madre(1), madre(2)], modulos: [M1, RA, RB, RC], bifurcaciones: FORK })
    );
    expect(plan.aCrear.map((c) => [c.parentEnrollmentId, c.cohortId])).toEqual([
      ["en_1", "co_m1"],
      ["en_2", "co_m1"],
    ]);
    expect(plan.excluidas).toEqual([]);
  });

  it("lista, por bifurcación, a los alumnos sin disciplina (sin las bajas)", () => {
    const plan = planDeInscripcionAModulos(
      hechos({ madres: [madre(1), madre(2), madre(3, true)], modulos: [RA, RB, RC], bifurcaciones: FORK })
    );
    expect(plan.aCrear).toEqual([]);
    expect(plan.sinRama).toEqual([
      {
        etapa: 2,
        position: 20,
        cohortIds: ["co_a", "co_b", "co_c"],
        alumnos: [
          { parentEnrollmentId: "en_1", contactId: "ct_1", contactName: "Alumno 1" },
          { parentEnrollmentId: "en_2", contactId: "ct_2", contactName: "Alumno 2" },
        ],
      },
    ]);
  });

  it("quien ya tiene su rama no figura sin disciplina y su hija se reporta como existente", () => {
    const plan = planDeInscripcionAModulos(
      hechos({
        madres: [madre(1), madre(2)],
        modulos: [RA, RB, RC],
        bifurcaciones: FORK,
        hijas: [{ id: "en_h1", parentEnrollmentId: "en_1", cohortId: "co_b", courseId: "cu_b" }],
      })
    );
    expect(plan.existentes).toEqual([{ parentEnrollmentId: "en_1", cohortId: "co_b", enrollmentId: "en_h1" }]);
    expect(plan.sinRama[0]!.alumnos.map((a) => a.parentEnrollmentId)).toEqual(["en_2"]);
  });

  it("al crear UNA rama (filtro por módulo) no inscribe a nadie, aunque las demás ramas no vengan en `modulos`", () => {
    const plan = planDeInscripcionAModulos(
      hechos({ madres: [madre(1)], modulos: [RC], bifurcaciones: FORK })
    );
    expect(plan.aCrear).toEqual([]);
    expect(plan.sinRama[0]!.alumnos).toHaveLength(1);
  });

  it("una etapa que se vuelve bifurcación no toca lo ya inscripto en su único módulo", () => {
    const plan = planDeInscripcionAModulos(
      hechos({
        madres: [madre(1), madre(2)],
        modulos: [RA, RB],
        bifurcaciones: [{ etapa: 2, position: 20, cohortIds: ["co_a", "co_b"] }],
        hijas: [{ id: "en_h1", parentEnrollmentId: "en_1", cohortId: "co_a", courseId: "cu_a" }],
      })
    );
    expect(plan.aCrear).toEqual([]);
    expect(plan.existentes).toEqual([{ parentEnrollmentId: "en_1", cohortId: "co_a", enrollmentId: "en_h1" }]);
    expect(plan.sinRama[0]!.alumnos.map((a) => a.parentEnrollmentId)).toEqual(["en_2"]);
  });

  it("ramas distintas son cursos distintos: la rama de otro curso no dispara 'recursada'", () => {
    const plan = planDeInscripcionAModulos(
      hechos({
        madres: [madre(1)],
        modulos: [M1, RA],
        bifurcaciones: FORK,
        hijas: [{ id: "en_h1", parentEnrollmentId: "en_1", cohortId: "co_b", courseId: "cu_b" }],
      })
    );
    expect(plan.aCrear.map((c) => c.cohortId)).toEqual(["co_m1"]);
    expect(plan.excluidas).toEqual([]);
  });

  it("sin bifurcaciones el plan es el de siempre y `sinRama` queda vacío", () => {
    const plan = planDeInscripcionAModulos(hechos({ madres: [madre(1)], modulos: [M1] }));
    expect(plan.aCrear).toHaveLength(1);
    expect(plan.sinRama).toEqual([]);
  });
});
