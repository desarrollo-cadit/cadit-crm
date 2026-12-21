import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Una baja tiene que quedar fuera de cada lista de cursada y adentro (o afuera,
 * según el modo) de las deudas. Sin base de test, se ancla en el mecanismo:
 * cada lectura nombra el filtro único (`inscripcionVigente` / `deudaVigente`).
 * Si alguien reescribe la consulta y lo pierde, un alumno dado de baja vuelve a
 * aparecer en la planilla, el cupo o los certificados sin que nada falle.
 */
const leer = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

const CURSADA: Array<[string, string]> = [
  ["src/server/student-portal.ts", "el portal del alumno (cursadas y menú)"],
  ["src/server/submissions.ts", "entregas del alumno y grilla del profesor"],
  ["src/server/attendance.ts", "planilla de asistencia"],
  ["src/server/grading.ts", "calificaciones y resultado final"],
  ["src/server/certificates.ts", "emisión de certificados"],
  ["src/server/teacher-portal.ts", "alumnos y cupo del portal del profesor"],
  ["src/server/courses.ts", "cupo / inscriptos activos"],
  ["src/server/module-roster.ts", "planilla del módulo"],
  ["src/server/dashboard.ts", "tablero"],
  ["src/server/group-licenses.ts", "licencias del grupo"],
];

describe("las bajas quedan fuera de las listas de cursada", () => {
  for (const [file, que] of CURSADA) {
    it(`${que}`, () => {
      const src = leer(file);
      expect(src).toMatch(/inscripcionVigente\(\)|isNull\(schema\.enrollment\.withdrawnAt\)|enrollment\.withdrawnAt\)/);
    });
  }
});

describe("las deudas de una baja", () => {
  it("Facturación (de donde sale Cobros) y la morosidad sin plan filtran con deudaVigente", () => {
    expect(leer("src/server/facturacion.ts")).toContain("deudaVigente()");
    expect(leer("src/server/billing.ts")).toContain("deudaVigente()");
  });

  it("el acceso de una baja lo decide estadosDeAcceso (un solo lugar), no cada pantalla", () => {
    expect(leer("src/server/access-expiry.ts")).toContain("withdrawnAt: r.withdrawnAt");
    expect(leer("src/lib/access-expiry.ts")).toContain('origen: "baja"');
  });

  it("el envío masivo no le llega a una baja", () => {
    expect(leer("src/server/bulk-sends.ts")).toContain("Boolean(e.withdrawn)");
  });
});

describe("la migración 0113", () => {
  const sql = leer("drizzle/0113_baja_de_inscripcion.sql");
  const journal = JSON.parse(leer("drizzle/meta/_journal.json")) as { entries: { idx: number; tag: string }[] };

  it("agrega las cuatro columnas, re-ejecutable, y no toca el único (contacto, cohorte)", () => {
    for (const c of ["withdrawn_at", "withdrawn_by", "withdrawn_reason", "withdrawn_debt"]) {
      expect(sql).toContain(`add column if not exists "${c}"`);
    }
    expect(sql).not.toMatch(/enrollment_contact_cohort_uq/);
    expect(sql).not.toMatch(/drop\s+(table|column)/i);
  });

  it("está en el journal, al final y sin saltos", () => {
    const last = journal.entries[journal.entries.length - 1]!;
    expect(last.tag).toBe("0113_baja_de_inscripcion");
    expect(last.idx).toBe(journal.entries.length - 1);
  });
});
