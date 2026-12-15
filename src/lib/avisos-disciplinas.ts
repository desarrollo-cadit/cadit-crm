import {
  diaCorto,
  diasHastaElInicio,
  documento,
  e,
  nombreDeCohorte,
  type SujetoDeAviso,
} from "@/lib/staff-notices";

/**
 * Aviso a T-7 de las personas SIN DISCIPLINA de una etapa con ramas.
 *
 * Una etapa con ramas (bifurcación) se cursa en una sola; la asigna una persona
 * con `disciplinas.asignar`. Si faltando 7 días o menos para que empiece la
 * primera rama todavía hay gente sin asignar, se avisa UNA vez por especialización,
 * etapa y fecha de inicio (reprogramar la fecha abre un aviso nuevo).
 *
 * Puro: la lectura y el envío viven en `src/server/avisos-disciplinas.ts`, que
 * reusa el reclamo de `staff_notice` y el envío fuera de transacción.
 */

/** Cuántos días antes del inicio empieza a avisar. */
export const DIAS_DE_AVISO_DE_DISCIPLINAS = 7;

/** El inicio más temprano de las ramas; `null` si ninguna tiene fecha. */
export function inicioDeLaBifurcacion(ramas: readonly { startDate: Date | null }[]): Date | null {
  let menor: Date | null = null;
  for (const r of ramas) {
    if (r.startDate && (!menor || r.startDate.getTime() < menor.getTime())) menor = r.startDate;
  }
  return menor;
}

/**
 * ¿Toca avisar hoy? Faltan entre 0 y 7 días (en la zona de la academia) y hay al
 * menos una persona sin disciplina. Un servidor apagado el día T-7 se pone al
 * día dentro de la ventana; después del inicio ya no se avisa.
 */
export function avisoDeDisciplinasQueToca(
  inicio: Date,
  sinAsignar: number,
  now: Date,
  timeZone: string
): boolean {
  if (sinAsignar <= 0) return false;
  const faltan = diasHastaElInicio(inicio, now, timeZone);
  return faltan !== null && faltan >= 0 && faltan <= DIAS_DE_AVISO_DE_DISCIPLINAS;
}

/** El sujeto del aviso: especialización + etapa (`position`) + día de inicio. */
export function sujetoDisciplinas(
  especializacionId: string,
  position: number,
  inicio: Date
): Extract<SujetoDeAviso, { kind: "disciplinas_sin_asignar" }> {
  return {
    kind: "disciplinas_sin_asignar",
    cohortId: especializacionId,
    etapa: `${position}:${inicio.toISOString().slice(0, 10)}`,
  };
}

export type DatosAvisoDisciplinas = {
  curso: string;
  cohorte: string | null;
  /** Número de etapa ("Módulo 2"). */
  etapa: number;
  inicio: Date;
  /** Nombres de las personas sin disciplina. */
  alumnos: string[];
  /** Enlace absoluto a la pestaña de módulos de la especialización. */
  url: string;
};

/** El correo a quienes pueden asignar disciplinas. */
export function armarAvisoDisciplinas(d: DatosAvisoDisciplinas): { subject: string; html: string } {
  const titulo = nombreDeCohorte(d.curso, d.cohorte);
  const n = d.alumnos.length;
  const subject = `[Académico] ${n} ${n === 1 ? "alumno sin disciplina" : "alumnos sin disciplina"} en el Módulo ${d.etapa}: ${titulo} · inicia ${diaCorto(d.inicio)}`;
  const html = documento(
    `Alumnos sin disciplina: ${titulo}`,
    `<p>El Módulo ${d.etapa} tiene disciplinas y empieza el ${e(diaCorto(d.inicio))}. ` +
      `${e(n === 1 ? "Todavía falta asignar a esta persona" : "Todavía falta asignar a estas personas")} a una disciplina:</p>` +
      `<ul>${d.alumnos.map((a) => `<li>${e(a)}</li>`).join("")}</ul>` +
      `<p style="margin-top:16px;"><a href="${e(d.url)}">Asignar disciplinas en CadIT</a></p>`
  );
  return { subject, html };
}
