import { z } from "zod";
import { esDiaValido, fechaDeRecordatorio } from "@/lib/recordatorios";
import { documento, e, tabla, type SujetoDeAviso } from "@/lib/staff-notices";

/**
 * Notas de cobranza de una venta — reglas puras (sin base, sin correo).
 *
 * Administración deja escrito lo acordado con quien paga («pagará en 2 facturas,
 * una en marzo»). La fecha de promesa es OPCIONAL: con fecha, el día que vence
 * sale un correo a quienes tienen `cobranza.avisos` (mismo motor y misma regla de
 * horario que los recordatorios de seguimiento: `recordatorioQueToca`); sin
 * fecha es solo una nota. Leer pide `cobranza.ver`; escribir, `facturacion.notas`.
 */

export const NOTA_MAX = 1000;

export const notaBodySchema = z.object({
  body: z.string().trim().min(1, "Escribí la nota").max(NOTA_MAX),
  dueDate: z
    .string()
    .refine(esDiaValido, "La fecha no es válida")
    .nullish()
    .transform((d) => d ?? null),
});
export type NotaBody = z.infer<typeof notaBodySchema>;

export type NotaDeCobroDto = {
  id: string;
  enrollmentId: string;
  body: string;
  /** `YYYY-MM-DD` de la promesa, o `null` si es una nota sin fecha. */
  dueDate: string | null;
  createdAt: string;
  authorName: string | null;
  /** Cuándo se dio la promesa por cumplida; `null` mientras sigue pendiente. */
  doneAt: string | null;
  doneByName: string | null;
};

/**
 * Las promesas pendientes primero (la más próxima arriba) y después el resto
 * —notas sin fecha y promesas resueltas—, lo más nuevo arriba.
 */
export function ordenarNotas<T extends Pick<NotaDeCobroDto, "dueDate" | "createdAt" | "doneAt">>(
  notas: readonly T[]
): T[] {
  const pendiente = (n: T) => n.dueDate !== null && n.doneAt === null;
  return [...notas].sort((a, b) => {
    const pa = pendiente(a);
    const pb = pendiente(b);
    if (pa !== pb) return pa ? -1 : 1;
    if (pa && pb && a.dueDate !== b.dueDate) return (a.dueDate as string) < (b.dueDate as string) ? -1 : 1;
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  });
}

/** `<id de la nota>:<YYYY-MM-DD>`: el día va en la llave, así mover la fecha reabre el aviso. */
export function sujetoDeNota(
  enrollmentId: string,
  notaId: string,
  dueDate: string
): Extract<SujetoDeAviso, { kind: "nota_de_cobro" }> {
  return { kind: "nota_de_cobro", enrollmentId, nota: `${notaId}:${dueDate}` };
}

/** La inversa: el id de la nota dentro de la llave del sujeto. */
export function notaIdDe(sujeto: { nota: string }): string | null {
  const i = sujeto.nota.lastIndexOf(":");
  return i > 0 ? sujeto.nota.slice(0, i) : null;
}

export type DatosDelAvisoDeNota = {
  alumno: string;
  curso: string | null;
  cohorte: string | null;
  nota: string;
  dueDate: string;
  autor: string | null;
  baseUrl: string;
};

/** El correo del día de una promesa de pago. */
export function armarAvisoNota(d: DatosDelAvisoDeNota): { subject: string; html: string } {
  const quien = d.alumno.trim() || "Sin nombre";
  const subject = `Nota de cobranza para hoy: ${quien}`;
  const enlace = `${d.baseUrl.replace(/\/+$/, "")}/cobros`;
  const grupo = [d.curso?.trim(), d.cohorte?.trim()].filter(Boolean).join(" · ");
  const filas: [string, string][] = [
    ["Alumno", e(quien)],
    ...(grupo ? ([["Curso", e(grupo)]] as [string, string][]) : []),
    ["Nota", e(d.nota.trim()).replace(/\r?\n/g, "<br>")],
    ["Fecha prometida", e(fechaDeRecordatorio(d.dueDate))],
    ...(d.autor ? ([["Escrita por", e(d.autor)]] as [string, string][]) : []),
  ];
  const html = documento(
    `Nota de cobranza para hoy: ${quien}`,
    `<p>Esta venta tiene una nota de cobranza con promesa para hoy.</p>` +
      tabla(
        ["Dato", "Valor"],
        filas.map(([k, v]) => [e(k), v])
      ) +
      `<p style="margin-top:16px;"><a href="${e(enlace)}">Abrir Cobros en el CRM</a><br>` +
      `<span style="font-size:12px;color:#6b7280;">${e(enlace)}</span></p>`
  );
  return { subject, html };
}
