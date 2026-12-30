import type { Capability } from "@/lib/capabilities";
import { documento, e, nombreDeCohorte, tabla, type SujetoDeAviso } from "@/lib/staff-notices";

/**
 * 2026-12-30 — Lo que carga comercial le avisa por correo a Coordinación.
 * Puro (sin base, sin correo): el envío vive en `src/server/aviso-inscripcion-comercial.ts`.
 */

/** Se decide por capacidad, nunca por nombre de rol. Quien recibe el aviso no lo dispara. */
export function avisaACoordinacion(capacidades: readonly Capability[]): boolean {
  return capacidades.includes("inscripciones.avisar_alta") && !capacidades.includes("inscripciones.avisos");
}

export function sujetoComercial(
  enrollmentId: string,
  autor: string
): Extract<SujetoDeAviso, { kind: "inscripcion_comercial" }> {
  return { kind: "inscripcion_comercial", enrollmentId, autor };
}

export function armarAvisoComercial(d: {
  alumno: string;
  curso: string;
  cohorte: string | null;
  autor: string | null;
  /** Enlace absoluto a la página del grupo. */
  url: string;
}): { subject: string; html: string } {
  const grupo = nombreDeCohorte(d.curso, d.cohorte);
  const subject = `[Académico] Nueva inscripción: ${d.alumno} · ${grupo}`;
  const html = documento(
    `Nueva inscripción: ${grupo}`,
    `<p>${e("Comercial inscribió a una persona en un grupo.")}</p>` +
      tabla(
        ["Dato", "Valor"],
        [
          [e("Alumno"), e(d.alumno)],
          [e("Curso"), e(d.curso)],
          [e("Grupo"), e(d.cohorte?.trim() || d.curso)],
          [e("Cargada por"), e(d.autor ?? "Sin nombre")],
        ]
      ) +
      `<p style="margin-top:16px;"><a href="${e(d.url)}">Abrir el grupo en CadIT</a></p>`
  );
  return { subject, html };
}
