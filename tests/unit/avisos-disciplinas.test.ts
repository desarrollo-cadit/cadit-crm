import { describe, expect, it } from "vitest";
import {
  armarAvisoDisciplinas,
  avisoDeDisciplinasQueToca,
  inicioDeLaBifurcacion,
  sujetoDisciplinas,
} from "@/lib/avisos-disciplinas";
import { correosConCapacidad } from "@/lib/avisos-sin-confirmar";
import { claveDeAviso, columnasDelSujeto, sujetoDeRegistro, STAFF_NOTICE_KINDS, STAFF_NOTICE_LABELS } from "@/lib/staff-notices";

/**
 * 2026-12-15 — Aviso a T-7 de las personas SIN DISCIPLINA de una etapa con ramas.
 * Reglas puras; el envío vive en `src/server/avisos-disciplinas.ts`.
 */

const TZ = "America/Montevideo";
const dia = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const hoy = new Date("2026-12-10T15:00:00.000Z");

describe("avisoDeDisciplinasQueToca", () => {
  it("avisa dentro de los 7 días previos al inicio, hasta el día de inicio", () => {
    expect(avisoDeDisciplinasQueToca(dia("2026-12-17"), 3, hoy, TZ)).toBe(true); // faltan 7
    expect(avisoDeDisciplinasQueToca(dia("2026-12-12"), 3, hoy, TZ)).toBe(true); // faltan 2
    expect(avisoDeDisciplinasQueToca(dia("2026-12-10"), 3, hoy, TZ)).toBe(true); // hoy
  });

  it("no avisa antes de los 7 días ni después del inicio", () => {
    expect(avisoDeDisciplinasQueToca(dia("2026-12-18"), 3, hoy, TZ)).toBe(false); // faltan 8
    expect(avisoDeDisciplinasQueToca(dia("2026-12-09"), 3, hoy, TZ)).toBe(false); // ya empezó
  });

  it("sin nadie sin disciplina no hay aviso", () => {
    expect(avisoDeDisciplinasQueToca(dia("2026-12-12"), 0, hoy, TZ)).toBe(false);
  });
});

describe("inicioDeLaBifurcacion", () => {
  it("es el inicio más temprano de las ramas", () => {
    const r = inicioDeLaBifurcacion([
      { startDate: dia("2026-12-20") },
      { startDate: dia("2026-12-14") },
    ]);
    expect(r).toEqual(dia("2026-12-14"));
  });
  it("sin ramas con fecha → null", () => {
    expect(inicioDeLaBifurcacion([])).toBeNull();
  });
});

describe("la llave del aviso", () => {
  const s = sujetoDisciplinas("spec1", 20, dia("2026-12-14"));

  it("es una por especialización + etapa + inicio", () => {
    expect(claveDeAviso(s)).toBe("disciplinas_sin_asignar:spec1:20:2026-12-14");
    expect(claveDeAviso(sujetoDisciplinas("spec1", 20, dia("2026-12-21")))).not.toBe(claveDeAviso(s));
    expect(claveDeAviso(sujetoDisciplinas("spec1", 30, dia("2026-12-14")))).not.toBe(claveDeAviso(s));
  });

  it("cuelga de la especialización (cohort_id) y se reconstruye desde la fila", () => {
    expect(columnasDelSujeto(s).cohortId).toBe("spec1");
    expect(
      sujetoDeRegistro({
        kind: "disciplinas_sin_asignar",
        cohortId: "spec1",
        dedupKey: claveDeAviso(s),
        enrollmentId: null,
        paymentId: null,
        periodKey: null,
      })
    ).toEqual(s);
  });

  it("el tipo está registrado con su rótulo", () => {
    expect(STAFF_NOTICE_KINDS).toContain("disciplinas_sin_asignar");
    expect(STAFF_NOTICE_LABELS.disciplinas_sin_asignar).toBeTruthy();
  });
});

describe("armarAvisoDisciplinas", () => {
  const aviso = armarAvisoDisciplinas({
    curso: "EBIM",
    cohorte: "EBIM 14",
    etapa: 2,
    inicio: dia("2026-12-14"),
    alumnos: ["Ana Pérez", "Luis <b>Gómez</b>"],
    url: "https://crm.test/cohorts/spec1?tab=recorrido",
  });

  it("el asunto dice qué es, de qué programa y cuándo empieza", () => {
    expect(aviso.subject).toContain("EBIM — EBIM 14");
    expect(aviso.subject).toContain("Módulo 2");
    expect(aviso.subject).toContain("14/12/2026");
  });

  it("lista a las personas por nombre, escapadas, y enlaza a la pestaña de módulos", () => {
    expect(aviso.html).toContain("Ana Pérez");
    expect(aviso.html).not.toContain("<b>Gómez</b>");
    expect(aviso.html).toContain("https://crm.test/cohorts/spec1?tab=recorrido");
  });
});

describe("destinatarios: quienes pueden asignar disciplinas", () => {
  const roles = [
    { key: "coord", capabilities: ["disciplinas.asignar"] },
    { key: "otro", capabilities: ["academico.ver"] },
  ];
  it("por capacidad (nunca por nombre del rol) y respetando 'recibir avisos'", () => {
    const to = correosConCapacidad(
      [
        { email: "a@x.com", role: "coord" },
        { email: "b@x.com", role: "otro" },
        { email: "c@x.com", role: "coord", receivesInternalNotices: false },
      ],
      roles,
      "disciplinas.asignar"
    );
    expect(to).toEqual(["a@x.com"]);
  });
});
