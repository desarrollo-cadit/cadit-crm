import { z } from "zod";
import { esDiaValido } from "@/lib/access-expiry";
import type { Currency } from "@/lib/db/schema";
import { CURRENCIES } from "@/lib/db/schema";
import { positiveMinorAmount } from "@/lib/money-schema";

/**
 * 2026-12-03 — COSTOS de un GRUPO: lo que cuesta dictarlo (el profesor y la
 * factura que nos emitió, el material, la plataforma, el alquiler…), para
 * compararlo con lo cobrado y tener el panorama de cada grupo.
 *
 * Las categorías son una lista CERRADA a propósito: con texto libre «Profesor»,
 * «profe» y «Prof.» serían tres cosas y ningún gráfico ni filtro las juntaría.
 * Lo que no encaja va en «Otro», con un detalle OBLIGATORIO que dice qué es. Agregar
 * una categoría es agregar una línea acá (no hay restricción en la base).
 *
 * Todo en centésimos y en la moneda de cada costo: nunca se mezclan monedas.
 */

export const CATEGORIAS_DE_COSTO = ["profesor", "material", "plataforma", "alquiler", "publicidad", "otro"] as const;
export type CategoriaDeCosto = (typeof CATEGORIAS_DE_COSTO)[number];

export const ETIQUETA_DE_CATEGORIA: Record<CategoriaDeCosto, string> = {
  profesor: "Profesor",
  material: "Material",
  plataforma: "Plataforma y licencias",
  alquiler: "Alquiler de sala o equipos",
  publicidad: "Publicidad",
  otro: "Otro",
};

const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

const dia = z
  .string()
  .nullable()
  .optional()
  .refine((v) => v == null || v === "" || esDiaValido(v), "La fecha no es un día válido (AAAA-MM-DD).")
  .transform((v) => (v ? v : null));

/** Lo que se carga o se corrige de un costo. Lo vacío queda en `null`. */
export const costoSchema = z
  .object({
    category: z.enum(CATEGORIAS_DE_COSTO, { message: "Elegí una categoría de la lista." }),
    /** Solo si la categoría es Profesor; en otra se descarta. */
    teacherId: z.string().min(1).nullable().optional(),
    /** Quien nos factura: el profesor, una empresa… */
    supplier: texto(160),
    /** Qué es: obligatorio en «Otro», opcional en el resto. */
    detail: texto(300),
    amount: positiveMinorAmount,
    currency: z.enum(CURRENCIES),
    /** La factura que NOS emitió el proveedor. */
    invoiceNumber: texto(60),
    invoiceDate: dia,
    /** Cuándo se le pagó; `null` = todavía por pagar. */
    paidOn: dia,
    notes: texto(2000),
  })
  .superRefine((c, ctx) => {
    if (c.category === "otro" && !c.detail) {
      ctx.addIssue({ code: "custom", path: ["detail"], message: "En «Otro» hay que indicar de qué costo se trata." });
    }
  })
  .transform((c) => ({ ...c, teacherId: c.category === "profesor" ? (c.teacherId ?? null) : null }));

export type CostoInput = z.output<typeof costoSchema>;

/**
 * El mismo esquema, tipado por lo que SALE de él, para `parseBody`: esa función
 * pide un `ZodType<T>` con la misma forma de entrada y de salida, y este esquema
 * normaliza (lo vacío pasa a `null`), así que sus dos formas difieren. En
 * ejecución es exactamente `costoSchema`.
 */
export const costoBodySchema = costoSchema as unknown as z.ZodType<CostoInput>;

/** Lo mínimo de un costo para resumir. */
export type CostoDelGrupo = {
  id: string;
  category: CategoriaDeCosto;
  amount: number;
  currency: Currency;
  paidOn: string | null;
};

export type ResumenDeMoneda = {
  currency: Currency;
  cobrado: number;
  costos: number;
  /** Lo que ya se le pagó a los proveedores. */
  costosPagados: number;
  /** Lo que todavía se les debe. */
  costosPorPagar: number;
  /** Cobrado − costos. Negativo = el grupo cuesta más de lo que se cobró. */
  resultado: number;
  /** Resultado sobre lo cobrado, en %; `null` sin nada cobrado (no se inventa). */
  margen: number | null;
  porCategoria: { category: CategoriaDeCosto; total: number }[];
};

/**
 * Cobrado contra costos de un grupo, UNA fila por moneda (nunca mezcladas). Una
 * moneda que solo tiene cobros, o solo costos, también aparece.
 */
export function resumenDeCostos(
  costos: readonly CostoDelGrupo[],
  cobrado: readonly { currency: Currency; amount: number }[]
): ResumenDeMoneda[] {
  const monedas = new Set<Currency>([...costos.map((c) => c.currency), ...cobrado.map((c) => c.currency)]);
  return [...monedas].map((currency) => {
    const propios = costos.filter((c) => c.currency === currency);
    const total = propios.reduce((s, c) => s + c.amount, 0);
    const pagados = propios.filter((c) => c.paidOn).reduce((s, c) => s + c.amount, 0);
    const cob = cobrado.filter((c) => c.currency === currency).reduce((s, c) => s + c.amount, 0);
    const porCat = new Map<CategoriaDeCosto, number>();
    for (const c of propios) porCat.set(c.category, (porCat.get(c.category) ?? 0) + c.amount);
    return {
      currency,
      cobrado: cob,
      costos: total,
      costosPagados: pagados,
      costosPorPagar: total - pagados,
      resultado: cob - total,
      margen: cob > 0 ? ((cob - total) / cob) * 100 : null,
      porCategoria: [...porCat.entries()].map(([category, t]) => ({ category, total: t })).sort((a, b) => b.total - a.total),
    };
  });
}
