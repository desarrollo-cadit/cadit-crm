import { z } from "zod";
import { CURRENCIES, type Currency } from "@/lib/db/schema";
import { esDiaValido } from "@/lib/fecha-factura";
import { MEDIOS_DE_PAGO } from "@/lib/medios-de-pago";

/**
 * 2026-12-22 — SEÑAS DE CLIENTES: la plata que una persona deja ANTES de tener una
 * venta (reserva de lugar). La seña vive aparte, a nombre de la persona. Al
 * aplicarla a una venta se convierte en un pago de esa venta (con la fecha en que
 * entró de verdad) y queda ligada a él; si no se usa, se puede devolver.
 *
 * Reglas puras; la escritura vive en `src/server/senas.ts`.
 */

export const MAX_TEXTO = 500;

export const senaSchema = z
  .object({
    contactId: z.string().min(1),
    /** Centésimos enteros de la moneda. */
    amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    currency: z.enum(CURRENCIES),
    /** El día real en que entró la plata (`AAAA-MM-DD`). */
    paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha tiene que ser AAAA-MM-DD"),
    method: z.enum(MEDIOS_DE_PAGO),
    bank: z.string().trim().max(120).nullable().optional(),
    /** Para qué es («Revit marzo»). */
    concept: z.string().trim().max(MAX_TEXTO).nullable().optional(),
    notes: z.string().trim().max(MAX_TEXTO).nullable().optional(),
  })
  .strict();
export type SenaInput = z.infer<typeof senaSchema>;

export const aplicarSenaSchema = z.object({ enrollmentId: z.string().min(1) }).strict();
export const devolverSenaSchema = z
  .object({ note: z.string().trim().max(MAX_TEXTO).nullable().optional() })
  .strict();

export type EstadoDeSena = "disponible" | "aplicada" | "devuelta";

export function estadoDeSena(s: { appliedAt: Date | string | null; refundedAt: Date | string | null }): EstadoDeSena {
  if (s.refundedAt) return "devuelta";
  if (s.appliedAt) return "aplicada";
  return "disponible";
}

export type SenaDto = {
  id: string;
  contactId: string;
  contactName: string;
  concept: string | null;
  amount: number;
  currency: Currency;
  paidOn: string;
  method: string;
  bank: string | null;
  notes: string | null;
  estado: EstadoDeSena;
  appliedEnrollmentId: string | null;
  appliedAt: string | null;
  refundedAt: string | null;
  refundNote: string | null;
  createdAt: string;
};

export type ReglaDeAplicarSena =
  | { ok: true }
  | {
      ok: false;
      code: "sena_no_disponible" | "moneda_distinta" | "monto_mayor_al_saldo" | "sena_de_otra_persona" | "venta_sin_monto";
      message: string;
    };

/**
 * ¿Se puede usar esta seña como pago de esta venta? La moneda tiene que ser la de
 * la venta (la conversión se hace al cobrar, no acá), la seña no puede dejar el
 * saldo en negativo, y tiene que ser de la misma persona (o de alguien de la
 * misma empresa que paga la venta).
 */
export function reglaDeAplicarSena(input: {
  estado: EstadoDeSena;
  senaAmount: number;
  senaCurrency: Currency;
  senaContactId: string;
  senaCompanyId: string | null;
  venta: { amount: number | null; currency: Currency; saldo: number; contactId: string; companyId: string | null };
}): ReglaDeAplicarSena {
  const { estado, venta } = input;
  if (estado !== "disponible") {
    return { ok: false, code: "sena_no_disponible", message: "Esta seña ya se aplicó o se devolvió." };
  }
  if (venta.amount === null || venta.amount <= 0) {
    return { ok: false, code: "venta_sin_monto", message: "La venta no tiene un monto pactado al que aplicar la seña." };
  }
  const mismaPersona =
    input.senaContactId === venta.contactId ||
    (input.senaCompanyId !== null && input.senaCompanyId === venta.companyId);
  if (!mismaPersona) {
    return {
      ok: false,
      code: "sena_de_otra_persona",
      message: "La seña es de otra persona: solo se aplica a una venta de la misma persona o de su empresa.",
    };
  }
  if (input.senaCurrency !== venta.currency) {
    return {
      ok: false,
      code: "moneda_distinta",
      message: `La seña es en ${input.senaCurrency} y la venta en ${venta.currency}: tienen que ser la misma moneda.`,
    };
  }
  if (input.senaAmount > venta.saldo) {
    return { ok: false, code: "monto_mayor_al_saldo", message: "La seña es mayor al saldo de la venta." };
  }
  return { ok: true };
}

/** Esa fecha es un día real y no futuro (`hoy` en la zona de la organización). */
export function fechaDeSenaValida(paidOn: string, hoy: string): boolean {
  return esDiaValido(paidOn) && paidOn <= hoy;
}
