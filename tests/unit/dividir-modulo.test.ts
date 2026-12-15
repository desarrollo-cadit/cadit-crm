import { describe, expect, it } from "vitest";
import {
  dividirModuloBodySchema,
  planDeDivision,
  type InscripcionDelModulo,
  type ModuloADividir,
  type RamaPedida,
} from "@/lib/dividir-modulo";

/**
 * 2026-12-15 — Disciplinas (fase 3): el plan para dividir un módulo en curso en
 * ramas. Puro: valida y cuenta lo que se va a crear, mover y copiar.
 */

const clase = (n: number, extra: Partial<ModuloADividir["classes"][number]> = {}) => ({
  id: `cl${n}`,
  number: n,
  date: `2026-03-${String(n).padStart(2, "0")}T21:30:00.000Z`,
  canceled: false,
  hasRecording: false,
  teacherId: null,
  ...extra,
});

const alumno = (id: string, marcas: number[] = [], extra: Partial<InscripcionDelModulo> = {}): InscripcionDelModulo => ({
  id,
  contactId: `ct-${id}`,
  name: `Alumno ${id}`,
  enBaja: false,
  marcasEnClases: marcas.map((n) => `cl${n}`),
  datosDeEvaluacion: 0,
  certificados: 0,
  ...extra,
});

const modulo = (extra: Partial<ModuloADividir> = {}): ModuloADividir => ({
  cohortId: "mod",
  parentCohortId: "esp",
  parentIsSpecialization: true,
  position: 20,
  hermanosEnLaPosicion: 0,
  // Numeración con huecos (1,2,3,5,9,10) y dos clases sin marcas.
  classes: [1, 2, 3, 5, 9, 10].map((n) => clase(n)),
  enrollments: [alumno("a", [1, 2, 3]), alumno("b", [1, 2, 3, 5]), alumno("c", [1, 2, 9, 10])],
  assessmentsCount: 0,
  exclusiones: 0,
  accesosOffline: 0,
  materialDelGrupo: 0,
  costos: 0,
  ...extra,
});

const ramas = (): RamaPedida[] => [
  { key: "arq", name: "Arquitectura", course: { id: "crs-arq" }, enrollmentIds: ["a"] },
  { key: "est", name: "Estructura", course: { newName: "Módulo 2 - Estructura" }, enrollmentIds: ["b"] },
  { key: "inf", name: "Infraestructura", course: { newName: "Módulo 2 - Infraestructura" }, enrollmentIds: ["c"], teacherId: "tch1" },
];

const codes = (r: ReturnType<typeof planDeDivision>) => (r.ok ? [] : r.errores.map((e) => e.code));

describe("planDeDivision — el plan feliz", () => {
  it("la primera rama es la original: no copia clases ni mueve marcas", () => {
    const r = planDeDivision(modulo(), { branches: ramas() });
    if (!r.ok) throw new Error(JSON.stringify(r.errores));
    const [arq, est, inf] = r.ramas;
    expect(arq).toMatchObject({ conservaOriginal: true, clasesACopiar: 0, marcasQueSeQuedan: 3, alumnos: 1 });
    expect(arq!.marcasAMover).toEqual([]);
    expect(est).toMatchObject({ conservaOriginal: false, clasesACopiar: 6, cursoNuevo: "Módulo 2 - Estructura" });
    expect(inf).toMatchObject({ clasesACopiar: 6, teacherId: "tch1" });
  });

  it("las marcas de las ramas nuevas se mueven a la clase copiada del mismo número, incluso con huecos y clases >= 9", () => {
    const r = planDeDivision(modulo(), { branches: ramas() });
    if (!r.ok) throw new Error("plan");
    expect(r.ramas[1]!.marcasAMover.map((m) => m.claseId)).toEqual(["cl1", "cl2", "cl3", "cl5"]);
    expect(r.ramas[2]!.marcasAMover.map((m) => m.claseId)).toEqual(["cl1", "cl2", "cl9", "cl10"]);
    expect(r.totales).toEqual({
      cursosACrear: 2,
      cohortesACrear: 2,
      clasesACrear: 12,
      marcasAMover: 8,
      inscripcionesAMover: 2,
    });
  });

  it("avisa de las clases sin marcas y de las grabaciones que quedan", () => {
    const m = modulo({ classes: [...modulo().classes, clase(11, { hasRecording: true })] });
    const r = planDeDivision(m, { branches: ramas() });
    if (!r.ok) throw new Error("plan");
    expect(r.avisos.join("\n")).toMatch(/1 clase\(s\) del módulo no tienen ninguna marca/);
    expect(r.avisos.join("\n")).toMatch(/grabación/);
    expect(r.avisos.join("\n")).toMatch(/"Estructura" no tiene profesor/);
  });

  it("una clase sin marcas no rompe nada", () => {
    const m = modulo({ enrollments: [alumno("a"), alumno("b"), alumno("c")] });
    const r = planDeDivision(m, { branches: ramas() });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.totales.marcasAMover).toBe(0);
  });

  it("copia evaluaciones solo a las ramas nuevas y solo si el original tiene", () => {
    const con = planDeDivision(modulo({ assessmentsCount: 2 }), { branches: ramas() });
    if (!con.ok) throw new Error("plan");
    expect(con.ramas.map((x) => x.copiaEvaluaciones)).toEqual([false, true, true]);
    const sin = planDeDivision(modulo(), { branches: ramas() });
    if (!sin.ok) throw new Error("plan");
    expect(sin.ramas.every((x) => !x.copiaEvaluaciones)).toBe(true);
  });

  it("las personas de baja sin rama se quedan en la original", () => {
    const m = modulo({ enrollments: [...modulo().enrollments, alumno("z", [1], { enBaja: true })] });
    const r = planDeDivision(m, { branches: ramas() });
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.ramas[0]!.enrollmentIds).toEqual(["a", "z"]);
    expect(r.ramas[0]!.marcasQueSeQuedan).toBe(4);
  });
});

describe("planDeDivision — validaciones", () => {
  it("menos de 2 ramas", () => {
    const r = planDeDivision(modulo(), { branches: [ramas()[0]!] });
    expect(codes(r)).toContain("pocas_ramas");
  });

  it("alumno activo sin rama", () => {
    const b = ramas();
    b[2] = { ...b[2]!, enrollmentIds: [] };
    const r = planDeDivision(modulo(), { branches: b });
    expect(codes(r)).toEqual(expect.arrayContaining(["rama_sin_alumnos", "inscripcion_sin_rama"]));
  });

  it("alumno en dos ramas, o dos veces en la misma", () => {
    const b = ramas();
    b[1] = { ...b[1]!, enrollmentIds: ["b", "a"] };
    expect(codes(planDeDivision(modulo(), { branches: b }))).toContain("inscripcion_repetida");
    const c = ramas();
    c[0] = { ...c[0]!, enrollmentIds: ["a", "a"] };
    expect(codes(planDeDivision(modulo(), { branches: c }))).toContain("inscripcion_repetida");
  });

  it("inscripción que no es del módulo", () => {
    const b = ramas();
    b[0] = { ...b[0]!, enrollmentIds: ["a", "x"] };
    expect(codes(planDeDivision(modulo(), { branches: b }))).toContain("inscripcion_ajena");
  });

  it("claves, nombres y cursos repetidos; rama sin nombre o sin curso", () => {
    const b = ramas();
    b[1] = { ...b[1]!, key: "arq", name: " arquitectura " };
    b[2] = { ...b[2]!, course: { id: "crs-arq" } };
    expect(codes(planDeDivision(modulo(), { branches: b }))).toEqual(
      expect.arrayContaining(["rama_repetida", "nombre_de_rama_repetido", "curso_repetido"])
    );
    const c = ramas();
    c[0] = { ...c[0]!, name: " ", course: { newName: "" } };
    expect(codes(planDeDivision(modulo(), { branches: c }))).toEqual(
      expect.arrayContaining(["rama_sin_nombre", "rama_sin_curso"])
    );
  });

  it("no es un módulo, o no tiene posición", () => {
    expect(codes(planDeDivision(modulo({ parentCohortId: null }), { branches: ramas() }))).toContain("no_es_un_modulo");
    expect(codes(planDeDivision(modulo({ parentIsSpecialization: false }), { branches: ramas() }))).toContain("no_es_un_modulo");
    expect(codes(planDeDivision(modulo({ position: null }), { branches: ramas() }))).toContain("modulo_sin_posicion");
  });

  it("ya bifurcado: 409", () => {
    const r = planDeDivision(modulo({ hermanosEnLaPosicion: 1 }), { branches: ramas() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores[0]).toMatchObject({ status: 409, code: "ya_bifurcado" });
  });
});

describe("planDeDivision — datos que quedarían huérfanos", () => {
  it("rechaza si un alumno que se muda tiene notas o entregas de las evaluaciones del módulo", () => {
    const m = modulo({
      assessmentsCount: 1,
      enrollments: [alumno("a"), alumno("b", [], { datosDeEvaluacion: 2 }), alumno("c")],
    });
    expect(codes(planDeDivision(m, { branches: ramas() }))).toContain("evaluaciones_con_datos");
  });

  it("los datos de evaluación de quien se queda en la original no bloquean", () => {
    const m = modulo({
      assessmentsCount: 1,
      enrollments: [alumno("a", [], { datosDeEvaluacion: 5 }), alumno("b"), alumno("c")],
    });
    expect(planDeDivision(m, { branches: ramas() }).ok).toBe(true);
  });

  it("rechaza certificados emitidos, exclusiones y accesos offline del grupo", () => {
    const cert = modulo({ enrollments: [alumno("a", [], { certificados: 1 }), alumno("b"), alumno("c")] });
    expect(codes(planDeDivision(cert, { branches: ramas() }))).toContain("certificados_emitidos");
    expect(codes(planDeDivision(modulo({ exclusiones: 1 }), { branches: ramas() }))).toContain("modulo_con_exclusiones");
    expect(codes(planDeDivision(modulo({ accesosOffline: 1 }), { branches: ramas() }))).toContain("acceso_offline_del_grupo");
  });
});

describe("dividirModuloBodySchema", () => {
  const rama = { key: "a", name: "A", course: { newName: "X" }, enrollmentIds: ["e1"] };

  it("dryRun es true por defecto", () => {
    const r = dividirModuloBodySchema.parse({ branches: [rama, { ...rama, key: "b" }] });
    expect(r.dryRun).toBe(true);
  });

  it("exige dryRun:false explícito para ejecutar y rechaza campos desconocidos", () => {
    expect(dividirModuloBodySchema.parse({ dryRun: false, branches: [rama, { ...rama, key: "b" }] }).dryRun).toBe(false);
    expect(dividirModuloBodySchema.safeParse({ branches: [rama, { ...rama, key: "b" }], extra: 1 }).success).toBe(false);
  });

  it("al menos 2 ramas y el profesor es opcional", () => {
    expect(dividirModuloBodySchema.safeParse({ branches: [rama] }).success).toBe(false);
    expect(
      dividirModuloBodySchema.safeParse({ branches: [rama, { ...rama, key: "b", teacherId: null }] }).success
    ).toBe(true);
  });
});
