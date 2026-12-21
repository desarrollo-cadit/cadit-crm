import { z } from "zod";
import { CURRENCIES } from "@/lib/db/schema";
import { MEDIOS_DE_PAGO_ELEGIBLES } from "@/lib/medios-de-pago";
import { positiveMinorAmount } from "@/lib/money-schema";

/**
 * 2026-12-18 — El cuerpo de un cobro en otra moneda (Zod). Los montos viajan en
 * centésimos. La cotización es lo que la pantalla mostró (oficial precargada o
 * corregida a mano): el servidor la guarda congelada.
 */
export const cobroEnOtraMonedaSchema = z.object({
  receivedCurrency: z.enum(CURRENCIES),
  receivedAmount: positiveMinorAmount,
  fxRate: z.number().positive().finite(),
  fxRateDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  fxSource: z.string().min(1).max(20),
  /** «Esto salda la deuda»: lo acreditado manda y la cotización guardada es la implícita. */
  saldar: z.boolean().optional(),
});

/** El cobro que acompaña a una factura de contado: se cobra el saldo completo. */
export const cobroContadoSchema = z.object({
  paidAt: z.coerce.date(),
  method: z.enum(MEDIOS_DE_PAGO_ELEGIBLES),
  receiptNumber: z.string().max(60).nullable().optional(),
  bank: z.string().max(120).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  idempotencyKey: z.string().max(120).nullable().optional(),
  /** Lo que entró, si no fue en la moneda de la venta (todo el saldo). */
  foreign: cobroEnOtraMonedaSchema.nullable().optional(),
});

/**
 * El cobro de la pantalla Cobros: el saldo completo (sin `amount`) o un monto
 * parcial, en centésimos de la moneda de la venta (lo ACREDITADO si pagó en otra).
 */
export const cobroSchema = cobroContadoSchema.extend({
  amount: positiveMinorAmount.nullable().optional(),
});

export type CobroEnOtraMonedaBody = z.infer<typeof cobroEnOtraMonedaSchema>;
export type CobroContadoBody = z.infer<typeof cobroContadoSchema>;
