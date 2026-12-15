import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planDeInscripcionAModulos, type HechosDeInscripcionAModulos } from "@/lib/module-auto-enroll";

/**
 * 2026-12-15 — Disciplinas (fase 2): guardas estructurales. Las capacidades de las
 * rutas, que las pantallas del alumno no cuenten sobre su propia lista y que el
 * estado del programa se componga con las etapas sin cursar en cada superficie.
 */
const leer = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

describe("rutas de disciplinas", () => {
  it("asignar y mover piden disciplinas.asignar", () => {
    expect(leer("src/app/api/enrollments/[id]/discipline/route.ts")).toMatch(
      /PUT = requireCapability\(\s*"disciplinas\.asignar"/
    );
    const lote = leer("src/app/api/cohorts/[id]/disciplinas/route.ts");
    expect(lote).toMatch(/POST = requireCapability\(\s*"disciplinas\.asignar"/);
    expect(lote).toMatch(/GET = requireCapability\(\s*"academico\.ver"/);
  });

  it("el servidor nunca compara nombres de rol", () => {
    for (const f of ["src/server/disciplinas.ts", "src/server/avisos-disciplinas.ts"]) {
      expect(leer(f), f).not.toMatch(/role\s*===|\.role\s*==/);
    }
  });

  it("no hay 403 en el servidor de disciplinas (ausencia = 404)", () => {
    expect(leer("src/server/disciplinas.ts")).not.toMatch(/403/);
  });
});

describe("el portal del alumno numera por etapa del programa", () => {
  it("el módulo muestra su ordinal, no su lugar en la lista del alumno", () => {
    const c = leer("src/components/portal/student-course-client.tsx");
    expect(c).toContain("m.ordinal");
    expect(c).not.toMatch(/\{m\.position === null \? "·" : i \+ 1\}/);
  });
});

describe("toda superficie que compone el programa cuenta las etapas sin cursar", () => {
  it.each([
    ["src/server/grading.ts", "etapasSinCursar("],
    ["src/server/program-staff.ts", "etapasSinCursar("],
    ["src/server/student-record.ts", "etapasSinCursar("],
    ["src/server/student-portal.ts", "etapasSinCursar"],
    ["src/server/recorrido-comercial.ts", "etapasSinCursarPorMadre"],
    ["src/server/resultados-confirmados.ts", "etapasSinCursarPorMadre"],
    ["src/server/certificates.ts", "etapasSinCursarDeMadre"],
    ["src/server/transcript.ts", "etapasSinCursarPorMadre"],
  ])("%s", (archivo, marca) => {
    expect(leer(archivo)).toContain(marca);
  });
});

describe("el aviso de inscripción faltante no cuenta a quien está sin disciplina", () => {
  const hechos: HechosDeInscripcionAModulos = {
    madres: [{ enrollmentId: "em1", contactId: "p1", contactName: "Ana", enBaja: false }],
    modulos: [
      { cohortId: "m1", courseId: "c1", label: "Módulo 1" },
      { cohortId: "a", courseId: "ca", label: "Módulo 2" },
      { cohortId: "b", courseId: "cb", label: "Módulo 2" },
    ],
    hijas: [],
    inscripcionesEnModulos: [],
    exclusiones: [],
    bifurcaciones: [{ etapa: 2, position: 20, cohortIds: ["a", "b"] }],
  };

  it("solo falta el módulo común; las ramas no cuentan como «sin inscribir»", () => {
    const plan = planDeInscripcionAModulos(hechos);
    expect(plan.aCrear.map((c) => c.cohortId)).toEqual(["m1"]);
    expect(plan.sinRama[0]?.alumnos.map((a) => a.contactName)).toEqual(["Ana"]);
  });
});
