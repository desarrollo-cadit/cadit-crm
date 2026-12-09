/**
 * 2026-12-09 — How a student paid: ONE list for the whole app.
 *
 * `MEDIOS_DE_PAGO_ELEGIBLES` is what a person can choose when recording a payment
 * (and what the API accepts). `tarjeta` is the old option: payments already saved
 * with it keep reading as "Tarjeta", but it is no longer offered, so the filters
 * can group by the five real ones. The column is plain text (no database check),
 * so adding a method needs no migration.
 */

export const MEDIOS_DE_PAGO_ELEGIBLES = ["mercadopago", "oca", "transferencia", "efectivo", "otro"] as const;
export type MedioElegible = (typeof MEDIOS_DE_PAGO_ELEGIBLES)[number];

/** Everything a saved payment can hold: the offered ones plus the old one. */
export const MEDIOS_DE_PAGO = [...MEDIOS_DE_PAGO_ELEGIBLES, "tarjeta"] as const;
export type MedioDePago = (typeof MEDIOS_DE_PAGO)[number];

export const ETIQUETA_DE_MEDIO: Record<MedioDePago, string> = {
  mercadopago: "Mercado Pago",
  oca: "OCA",
  transferencia: "Transferencia",
  efectivo: "Efectivo",
  otro: "Otros",
  tarjeta: "Tarjeta",
};

export function esMedioDePago(valor: string): valor is MedioDePago {
  return (MEDIOS_DE_PAGO as readonly string[]).includes(valor);
}

/** The label of any saved value; an unknown one is shown as it came. */
export function etiquetaDeMedio(valor: string): string {
  return esMedioDePago(valor) ? ETIQUETA_DE_MEDIO[valor] : valor;
}
