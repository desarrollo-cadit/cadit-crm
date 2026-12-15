import { describe, expect, it } from "vitest";
import { programApprovalState } from "@/lib/approval";
import { programaConfirmado } from "@/lib/resultado-final";
import {
  etapasSinCursar,
  planDeAsignacion,
  razonDeEtapasSinCursar,
  type HechosDeAsignacion,
} from "@/lib/disciplinas";

/**
 * 2026-12-15 — Disciplinas (fase 2): asignar a cada alumno UNA rama de una
 * bifurcación, y tratar la etapa sin rama como PENDIENTE (nunca aprobada por omisión).
 */

const mod = (id: string, position: number | null, courseId = `c-${id}`, day = 1) => ({
  id,
  position,
  courseId,
  startDate: new Date(2026, 0, day),
});

describe("etapasSinCursar", () => {
  const programa = [mod("m1", 10), mod("a", 20), mod("b", 20), mod("m3", 30)];

  it("una etapa con ramas y sin ninguna cursada queda sin cursar", () => {
    const r = etapasSinCursar(programa, [{ cohortId: "m1" }]);
    expect(r).toEqual([{ etapa: 2, position: 20, cohortIds: ["a", "b"] }]);
  });

  it("con una rama cursada ya no falta", () => {
    expect(etapasSinCursar(programa, [{ cohortId: "m1" }, { cohortId: "b" }])).toEqual([]);
  });

  it("una rama cursada con OTRA camada (mismo curso) cuenta como cursada", () => {
    expect(etapasSinCursar(programa, [{ cohortId: "x-otra", courseId: "c-a" }])).toEqual([]);
  });

  it("un programa sin posiciones compartidas no cambia: nada sin cursar", () => {
    expect(etapasSinCursar([mod("m1", 10), mod("m2", 20)], [])).toEqual([]);
    expect(etapasSinCursar([mod("x", null), mod("y", null)], [])).toEqual([]);
  });

  it("la razón nombra cuántas etapas faltan", () => {
    expect(razonDeEtapasSinCursar(0)).toBeNull();
    expect(razonDeEtapasSinCursar(1)).toBe("Falta elegir la disciplina de una etapa");
    expect(razonDeEtapasSinCursar(2)).toBe("Faltan elegir la disciplina de 2 etapas");
  });
});

describe("una etapa sin cursar deja el programa PENDIENTE", () => {
  it("programApprovalState: todo aprobado pero falta la disciplina → pendiente", () => {
    const r = programApprovalState(["aprobado", "aprobado"], 1);
    expect(r.state).toBe("pendiente");
    expect(r.reasons).toContain("Falta elegir la disciplina de una etapa");
  });

  it("sin etapas sin cursar el resultado no cambia", () => {
    expect(programApprovalState(["aprobado", "aprobado"]).state).toBe("aprobado");
    expect(programApprovalState(["aprobado", "aprobado"], 0).state).toBe("aprobado");
  });

  it("un reprobado sigue mandando sobre la etapa sin cursar", () => {
    expect(programApprovalState(["reprobado"], 1).state).toBe("reprobado");
  });

  it("programaConfirmado: todo confirmado aprobado pero sin disciplina → pendiente", () => {
    const r = programaConfirmado(["aprobado", "aprobado"], 1);
    expect(r.state).toBe("pendiente");
    expect(programaConfirmado(["aprobado", "aprobado"]).state).toBe("aprobado");
  });
});

describe("planDeAsignacion", () => {
  const hechos = (extra: Partial<HechosDeAsignacion> = {}): HechosDeAsignacion => ({
    madres: [
      { enrollmentId: "em1", contactId: "p1", cohortId: "spec", enBaja: false },
      { enrollmentId: "em2", contactId: "p2", cohortId: "spec", enBaja: false },
    ],
    bifurcaciones: [{ etapa: 2, position: 20, cohortIds: ["a", "b"] }],
    hijas: [],
    inscripcionesEnRamas: [],
    historias: {},
    ...extra,
  });

  it("asigna a quien no tiene rama: crea la hija", () => {
    const r = planDeAsignacion(hechos(), [{ enrollmentId: "em1", branchCohortId: "a" }]);
    expect(r).toEqual({
      ok: true,
      acciones: [{ tipo: "crear", parentEnrollmentId: "em1", contactId: "p1", cohortId: "a" }],
    });
  });

  it("también resuelve por contactId", () => {
    const r = planDeAsignacion(hechos(), [{ contactId: "p2", branchCohortId: "b" }]);
    expect(r.ok && r.acciones[0]).toMatchObject({ tipo: "crear", parentEnrollmentId: "em2", cohortId: "b" });
  });

  it("la misma rama otra vez no hace nada", () => {
    const r = planDeAsignacion(
      hechos({ hijas: [{ id: "h1", parentEnrollmentId: "em1", cohortId: "a" }] }),
      [{ enrollmentId: "em1", branchCohortId: "a" }]
    );
    expect(r.ok && r.acciones[0]?.tipo).toBe("sin_cambios");
  });

  it("mover: saca la hija de la otra rama y crea la nueva", () => {
    const r = planDeAsignacion(
      hechos({
        hijas: [{ id: "h1", parentEnrollmentId: "em1", cohortId: "a" }],
        historias: {
          h1: { esHija: true, asistencias: 0, resultados: 0, entregas: 0, certificados: 0, cuotas: 0, licencias: 2 },
        },
      }),
      [{ enrollmentId: "em1", branchCohortId: "b" }]
    );
    expect(r).toEqual({
      ok: true,
      acciones: [
        {
          tipo: "mover",
          parentEnrollmentId: "em1",
          contactId: "p1",
          cohortId: "b",
          sacarEnrollmentIds: ["h1"],
          licenciasLiberadas: 2,
        },
      ],
    });
  });

  it("mover con asistencia en la rama vieja → 409 modulo_con_historia", () => {
    const r = planDeAsignacion(
      hechos({
        hijas: [{ id: "h1", parentEnrollmentId: "em1", cohortId: "a" }],
        historias: {
          h1: { esHija: true, asistencias: 3, resultados: 0, entregas: 0, certificados: 0, cuotas: 0, licencias: 0 },
        },
      }),
      [{ enrollmentId: "em1", branchCohortId: "b" }]
    );
    expect(r).toMatchObject({ ok: false, error: { status: 409, code: "modulo_con_historia" } });
  });

  it("una cohorte que no es rama de la bifurcación → 422 rama_invalida", () => {
    const r = planDeAsignacion(hechos(), [{ enrollmentId: "em1", branchCohortId: "m1" }]);
    expect(r).toMatchObject({ ok: false, error: { status: 422, code: "rama_invalida" } });
  });

  it("inscripción inexistente → 404", () => {
    const r = planDeAsignacion(hechos(), [{ enrollmentId: "nada", branchCohortId: "a" }]);
    expect(r).toMatchObject({ ok: false, error: { status: 404, code: "not_found" } });
  });

  it("alumno dado de baja → 409 alumno_de_baja", () => {
    const r = planDeAsignacion(
      hechos({ madres: [{ enrollmentId: "em1", contactId: "p1", cohortId: "spec", enBaja: true }] }),
      [{ enrollmentId: "em1", branchCohortId: "a" }]
    );
    expect(r).toMatchObject({ ok: false, error: { status: 409, code: "alumno_de_baja" } });
  });

  it("ya inscripto en esa rama por fuera de la madre → 409 ya_inscripto_en_el_grupo", () => {
    const r = planDeAsignacion(
      hechos({ inscripcionesEnRamas: [{ enrollmentId: "suelta", contactId: "p1", cohortId: "a" }] }),
      [{ enrollmentId: "em1", branchCohortId: "a" }]
    );
    expect(r).toMatchObject({ ok: false, error: { status: 409, code: "ya_inscripto_en_el_grupo" } });
  });

  it("lote: todo o nada, el error dice qué fila", () => {
    const r = planDeAsignacion(hechos(), [
      { enrollmentId: "em1", branchCohortId: "a" },
      { enrollmentId: "em2", branchCohortId: "zzz" },
    ]);
    expect(r).toMatchObject({ ok: false, error: { code: "rama_invalida", indice: 1 } });
  });

  it("lote: la misma persona dos veces → 422 asignacion_repetida", () => {
    const r = planDeAsignacion(hechos(), [
      { enrollmentId: "em1", branchCohortId: "a" },
      { contactId: "p1", branchCohortId: "b" },
    ]);
    expect(r).toMatchObject({ ok: false, error: { status: 422, code: "asignacion_repetida", indice: 1 } });
  });
});
