import { z } from "zod";
import { MAX_NUMERO } from "@/lib/facturacion";
import { esDiaValido } from "@/lib/fecha-factura";

/**
 * 2026-12-22 — NOTA DE CRÉDITO: el documento que ANULA una factura.
 *
 * Anular no borra la historia: la nota guarda el número, la fecha y la emisora
 * de la factura anulada y, al emitirla, la venta pierde su factura y vuelve a
 * Pendientes de facturar (se puede emitir una nueva). Reglas puras; la escritura
 * vive en `src/server/notas-de-credito.ts`.
 */

export const MAX_MOTIVO = 500;

export const notaDeCreditoSchema = z
  .object({
    number: z
      .string()
      .trim()
      .min(1, "Indicá el número de la nota de crédito.")
      .max(MAX_NUMERO, `El número admite hasta ${MAX_NUMERO} caracteres`),
    /** El día real en que se emitió la nota (`AAAA-MM-DD`). */
    issuedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha tiene que ser AAAA-MM-DD"),
    reason: z
      .string()
      .trim()
      .max(MAX_MOTIVO, `El motivo admite hasta ${MAX_MOTIVO} caracteres`)
      .nullable()
      .optional(),
  })
  .strict();

export type NotaDeCreditoInput = z.infer<typeof notaDeCreditoSchema>;

export type NotaDeCreditoDto = {
  id: string;
  enrollmentId: string;
  number: string;
  issuedOn: string;
  reason: string | null;
  /** La factura que anuló. */
  invoiceNumber: string;
  invoiceDate: string | null;
  emisora: string | null;
  createdAt: string;
  authorName: string | null;
};

export type ReglaDeNotaDeCredito =
  | { ok: true }
  | {
      ok: false;
      code: "sin_factura" | "fecha_nota_invalida" | "fecha_nota_anterior_a_la_factura";
      message: string;
    };

/**
 * Se puede anular solo una venta CON factura. La fecha de la nota es un día real,
 * no futuro (`hoy` en la zona de la organización) y no anterior a la de la
 * factura que anula (si la factura tiene fecha).
 */
export function reglaDeNotaDeCredito(input: {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  issuedOn: string;
  hoy: string;
}): ReglaDeNotaDeCredito {
  if (!input.invoiceNumber || input.invoiceNumber.trim() === "") {
    return {
      ok: false,
      code: "sin_factura",
      message: "Esta venta no tiene una factura para anular.",
    };
  }
  if (!esDiaValido(input.issuedOn) || input.issuedOn > input.hoy) {
    return {
      ok: false,
      code: "fecha_nota_invalida",
      message: "La fecha de la nota de crédito no es válida: tiene que ser un día real y no puede estar en el futuro.",
    };
  }
  if (input.invoiceDate && input.issuedOn < input.invoiceDate) {
    return {
      ok: false,
      code: "fecha_nota_anterior_a_la_factura",
      message: "La nota de crédito no puede ser anterior a la factura que anula.",
    };
  }
  return { ok: true };
}
