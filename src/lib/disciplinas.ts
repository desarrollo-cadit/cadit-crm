import { z } from "zod";
import { decidirSalidaDeModulo, type HistoriaDeLaHija } from "@/lib/module-auto-enroll";
import { etapasDelPrograma, type ModuloOrdenable } from "@/lib/program-order";

/**
 * 2026-12-15 — Disciplinas (fase 2). PURO: ni base ni reloj.
 *
 * Una etapa con ramas (bifurcación) se cursa en UNA sola. Acá viven dos reglas:
 *
 *  1. `etapasSinCursar`: qué etapas con ramas no tienen ninguna cursada por la
 *     persona. Esa etapa NO está aprobada por omisión: deja el programa
 *     `pendiente` (`programApprovalState`, `programaConfirmado`) y sin
 *     certificado general.
 *  2. `planDeAsignacion`: qué hay que escribir para dejar a cada persona en la
 *     rama elegida (crear la hija, o mover desde otra rama de la misma etapa).
 */

/* ============================================================
 * Etapas sin cursar
 * ============================================================ */

export type ModuloDeEtapa = ModuloOrdenable & { courseId?: string | null };

export type EtapaSinCursar = { etapa: number; position: number; cohortIds: string[] };

/**
 * Las etapas con ramas en las que la persona no cursa ninguna. Una rama cuenta
 * como cursada por su cohorte o por su CURSO (el módulo recursado con otra
 * camada es otra cohorte del mismo curso). Un programa sin posiciones
 * compartidas devuelve vacío: no cambia nada para él.
 */
export function etapasSinCursar(
  modulos: readonly ModuloDeEtapa[],
  cursadas: readonly { cohortId: string | null; courseId?: string | null }[]
): EtapaSinCursar[] {
  const cohortes = new Set(cursadas.flatMap((c) => (c.cohortId ? [c.cohortId] : [])));
  const cursos = new Set(cursadas.flatMap((c) => (c.courseId ? [c.courseId] : [])));
  return etapasDelPrograma(modulos)
    .filter((e) => e.bifurca)
    .filter((e) => !e.modulos.some((m) => cohortes.has(m.id) || (m.courseId != null && cursos.has(m.courseId))))
    .map((e) => ({ etapa: e.ordinal!, position: e.position!, cohortIds: e.modulos.map((m) => m.id) }));
}

/** La razón que se suma al estado del programa; `null` si no falta ninguna. */
export function razonDeEtapasSinCursar(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? "Falta elegir la disciplina de una etapa" : `Faltan elegir la disciplina de ${n} etapas`;
}

/* ============================================================
 * Asignar una rama
 * ============================================================ */

export type HechosDeAsignacion = {
  madres: readonly { enrollmentId: string; contactId: string; cohortId: string | null; enBaja: boolean }[];
  /** Las bifurcaciones de la especialización (`bifurcacionesDelPrograma`). */
  bifurcaciones: readonly { etapa: number; position: number; cohortIds: readonly string[] }[];
  /** Las hijas de esas madres. */
  hijas: readonly { id: string; parentEnrollmentId: string | null; cohortId: string | null }[];
  /** Cualquier inscripción de esas personas en una rama (madre o no). */
  inscripcionesEnRamas: readonly { enrollmentId: string; contactId: string; cohortId: string }[];
  /** Lo que cuelga de cada hija que pueda tener que salir (por id de hija). */
  historias: Readonly<Record<string, HistoriaDeLaHija>>;
};

export type PedidoDeAsignacion = { enrollmentId?: string; contactId?: string; branchCohortId: string };

export type AccionDeAsignacion =
  | { tipo: "crear"; parentEnrollmentId: string; contactId: string; cohortId: string }
  | {
      tipo: "mover";
      parentEnrollmentId: string;
      contactId: string;
      cohortId: string;
      sacarEnrollmentIds: string[];
      licenciasLiberadas: number;
    }
  | { tipo: "sin_cambios"; parentEnrollmentId: string; contactId: string; cohortId: string };

export type ErrorDeAsignacion = { status: 404 | 409 | 422; code: string; message: string; indice: number };

export type PlanDeAsignacion =
  | { ok: true; acciones: AccionDeAsignacion[] }
  | { ok: false; error: ErrorDeAsignacion };

/** Todo o nada: el primer pedido inválido corta el plan entero. */
export function planDeAsignacion(
  h: HechosDeAsignacion,
  pedidos: readonly PedidoDeAsignacion[]
): PlanDeAsignacion {
  const acciones: AccionDeAsignacion[] = [];
  const vistas = new Set<string>();

  for (const [indice, p] of pedidos.entries()) {
    const falla = (status: ErrorDeAsignacion["status"], code: string, message: string): PlanDeAsignacion => ({
      ok: false,
      error: { status, code, message, indice },
    });

    const candidatas = p.enrollmentId
      ? h.madres.filter((m) => m.enrollmentId === p.enrollmentId)
      : h.madres.filter((m) => m.contactId === p.contactId);
    if (candidatas.length === 0) {
      return falla(404, "not_found", "No encontramos esa inscripción en la especialización.");
    }
    if (candidatas.length > 1) {
      return falla(422, "inscripcion_ambigua", "La persona tiene más de una inscripción en la especialización: indicá cuál.");
    }
    const madre = candidatas[0]!;

    if (vistas.has(madre.enrollmentId)) {
      return falla(422, "asignacion_repetida", "La misma persona aparece más de una vez en el pedido.");
    }
    vistas.add(madre.enrollmentId);

    if (madre.enBaja) {
      return falla(409, "alumno_de_baja", "La persona está dada de baja: no se le puede asignar una disciplina.");
    }

    const bifurcacion = h.bifurcaciones.find((b) => b.cohortIds.includes(p.branchCohortId));
    if (!bifurcacion) {
      return falla(422, "rama_invalida", "Ese grupo no es una disciplina de una etapa con ramas de la especialización.");
    }

    const mias = h.hijas.filter((x) => x.parentEnrollmentId === madre.enrollmentId);
    if (mias.some((x) => x.cohortId === p.branchCohortId)) {
      acciones.push({
        tipo: "sin_cambios",
        parentEnrollmentId: madre.enrollmentId,
        contactId: madre.contactId,
        cohortId: p.branchCohortId,
      });
      continue;
    }

    const yaEnLaRama = h.inscripcionesEnRamas.some(
      (i) => i.contactId === madre.contactId && i.cohortId === p.branchCohortId
    );
    if (yaEnLaRama) {
      return falla(409, "ya_inscripto_en_el_grupo", "La persona ya tiene una inscripción en el grupo de esa disciplina.");
    }

    const aSacar = mias.filter((x) => x.cohortId !== null && bifurcacion.cohortIds.includes(x.cohortId));
    let licenciasLiberadas = 0;
    for (const x of aSacar) {
      const historia = h.historias[x.id];
      if (!historia) {
        return falla(422, "no_es_una_cursada_de_modulo", "No pudimos revisar la cursada anterior de la persona.");
      }
      const salida = decidirSalidaDeModulo(historia);
      if (!salida.ok) {
        return falla(salida.code === "modulo_con_historia" ? 409 : 422, salida.code, salida.message);
      }
      licenciasLiberadas += salida.licenciasLiberadas;
    }

    acciones.push(
      aSacar.length === 0
        ? { tipo: "crear", parentEnrollmentId: madre.enrollmentId, contactId: madre.contactId, cohortId: p.branchCohortId }
        : {
            tipo: "mover",
            parentEnrollmentId: madre.enrollmentId,
            contactId: madre.contactId,
            cohortId: p.branchCohortId,
            sacarEnrollmentIds: aSacar.map((x) => x.id),
            licenciasLiberadas,
          }
    );
  }
  return { ok: true, acciones };
}

/* ============================================================
 * Cuerpos de los pedidos
 * ============================================================ */

export const asignarDisciplinaBodySchema = z.object({ branchCohortId: z.string().min(1) }).strict();

export const asignarDisciplinasBodySchema = z
  .object({
    assignments: z
      .array(
        z
          .object({
            enrollmentId: z.string().min(1).optional(),
            contactId: z.string().min(1).optional(),
            branchCohortId: z.string().min(1),
          })
          .strict()
          .refine((a) => Boolean(a.enrollmentId) !== Boolean(a.contactId), {
            message: "Indicá la inscripción o la persona, no las dos ni ninguna.",
          })
      )
      .min(1)
      .max(500),
  })
  .strict();
