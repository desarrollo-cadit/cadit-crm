import { z } from "zod";
import {
  CURRENCIES,
  PROMOTION_KINDS,
  PROMOTION_SCOPES,
  type Currency,
  type PromotionKind,
  type PromotionScope,
} from "@/lib/db/schema";
import { esDiaValido } from "@/lib/fecha-factura";
import { positiveMinorAmount } from "@/lib/money-schema";
import { wallClockInZone } from "@/lib/schedule-time";
import { httpUrl } from "@/lib/url-schema";

/**
 * Promociones: un descuento con vigencia sobre el precio de lista de un curso.
 *
 * Reglas PURAS (sin base ni reloj): las usan el catálogo público, el popup de la
 * web, el formulario de inscripción y `createEnrollment`. La lectura y la
 * escritura viven en `src/server/promotions.ts`.
 *
 * - **Vigencia**: días de calendario INCLUSIVOS en la zona de la organización.
 *   "Hasta el 14/12" vale todo el 14; el 15 ya no aplica.
 * - **Sin acumular**: si varias promociones aplican a un curso, gana la que más
 *   ahorra. Nunca se suman.
 * - **Nunca por debajo de cero.**
 * - **Solo cursos**: ni módulos (etapas de una especialización) ni talleres
 *   (tienen su propio precio y su propia inscripción).
 * - Un descuento FIJO aplica solo a precios de su misma moneda; no se convierte.
 */

export { PROMOTION_KINDS, PROMOTION_SCOPES, type PromotionKind, type PromotionScope };

export const ETIQUETA_DE_ALCANCE: Record<PromotionScope, string> = {
  all: "Todos los cursos",
  category: "Una categoría",
  courses: "Cursos puntuales",
};

export const ETIQUETA_DE_TIPO: Record<PromotionKind, string> = {
  percent: "Porcentaje",
  fixed: "Monto fijo",
};

/** Una promoción tal como la lee la regla (sin imagen ni textos del popup). */
export type Promocion = {
  id: string;
  name: string;
  kind: PromotionKind;
  /** 1–99, solo `percent`. */
  discountPct: number | null;
  /** Centésimos, solo `fixed`. */
  discountAmount: number | null;
  /** Moneda del monto fijo. */
  currency: Currency | null;
  scope: PromotionScope;
  categoryId: string | null;
  /** Solo `scope = courses`. */
  courseIds: string[];
  /** Primer día, `AAAA-MM-DD`, inclusivo. */
  startDate: string;
  /** Último día, `AAAA-MM-DD`, inclusivo. */
  endDate: string;
  active: boolean;
};

/** Lo que la regla necesita saber de un curso. */
export type CursoDePrecio = {
  id: string;
  categoryId: string | null;
  kind: "curso" | "modulo" | "taller";
};

/** Hoy (`AAAA-MM-DD`) en la zona de la organización; sin zona válida, el día UTC. */
export function hoyEnZona(ahora: Date, timeZone: string): string {
  return wallClockInZone(ahora, timeZone)?.fecha ?? ahora.toISOString().slice(0, 10);
}

/** ¿Está activa y `hoy` cae dentro de [inicio, fin], ambos inclusivos? */
export function vigenteEn(p: Pick<Promocion, "active" | "startDate" | "endDate">, hoy: string): boolean {
  return p.active && p.startDate <= hoy && hoy <= p.endDate;
}

/** ¿El alcance de la promoción incluye a este curso? */
export function aplicaAlCurso(p: Pick<Promocion, "scope" | "categoryId" | "courseIds">, curso: CursoDePrecio): boolean {
  if (curso.kind !== "curso") return false;
  switch (p.scope) {
    case "all":
      return true;
    case "category":
      return p.categoryId !== null && p.categoryId === curso.categoryId;
    case "courses":
      return p.courseIds.includes(curso.id);
  }
}

/** Los guaraníes no tienen centésimos en la práctica: el precio final es entero. */
function redondearAMoneda(minor: number, moneda: Currency): number {
  return moneda === "PYG" ? Math.round(minor / 100) * 100 : minor;
}

/** Cuánto descuenta `p` de `lista` (centésimos), 0 si no corresponde. Nunca más que la lista. */
export function ahorroDe(p: Promocion, lista: number, moneda: Currency): number {
  if (lista <= 0) return 0;
  let ahorro = 0;
  if (p.kind === "percent") {
    if (!p.discountPct || p.discountPct < 1) return 0;
    // BigInt: `lista × pct` puede pasar el entero seguro con montos enormes.
    ahorro = Number((BigInt(lista) * BigInt(p.discountPct) + BigInt(50)) / BigInt(100));
  } else {
    if (!p.discountAmount || p.discountAmount <= 0) return 0;
    if (p.currency !== moneda) return 0;
    ahorro = p.discountAmount;
  }
  const final = redondearAMoneda(Math.max(0, lista - ahorro), moneda);
  return Math.max(0, lista - final);
}

export type PrecioVigente = {
  /** Precio de lista, centésimos. */
  list: number;
  /** Precio a pagar hoy, centésimos (= `list` si no hay promoción). */
  final: number;
  currency: Currency;
  /** Lo que se ahorra, centésimos. */
  saved: number;
  /** Porcentaje que se ahorra, entero (el de la promoción si es porcentual). */
  discountPct: number | null;
  /** La promoción que ganó, o `null`. */
  promotion: Promocion | null;
};

/**
 * El precio de un curso HOY. `null` = no hay precio de lista (no se sabe, y eso
 * no es cero). Gana la promoción que más ahorra; con igual ahorro, la que vence
 * antes y, por último, el id (para que el resultado sea determinista).
 */
export function precioVigente(input: {
  /** Precio base en centésimos: costo del grupo o precio de lista del curso. */
  lista: number | null | undefined;
  moneda: Currency | null | undefined;
  curso: CursoDePrecio;
  promociones: readonly Promocion[];
  /** Hoy en la zona de la organización (`hoyEnZona`). */
  hoy: string;
}): PrecioVigente | null {
  const { lista, curso, promociones, hoy } = input;
  if (lista === null || lista === undefined || lista <= 0) return null;
  const moneda: Currency = input.moneda ?? "UYU";

  let mejor: { promo: Promocion; ahorro: number } | null = null;
  for (const promo of promociones) {
    if (!vigenteEn(promo, hoy) || !aplicaAlCurso(promo, curso)) continue;
    const ahorro = ahorroDe(promo, lista, moneda);
    if (ahorro <= 0) continue;
    if (
      !mejor ||
      ahorro > mejor.ahorro ||
      (ahorro === mejor.ahorro &&
        (promo.endDate < mejor.promo.endDate ||
          (promo.endDate === mejor.promo.endDate && promo.id < mejor.promo.id)))
    ) {
      mejor = { promo, ahorro };
    }
  }

  if (!mejor) {
    return { list: lista, final: lista, currency: moneda, saved: 0, discountPct: null, promotion: null };
  }
  return {
    list: lista,
    final: lista - mejor.ahorro,
    currency: moneda,
    saved: mejor.ahorro,
    discountPct:
      mejor.promo.kind === "percent" ? mejor.promo.discountPct : Math.round((mejor.ahorro / lista) * 100),
    promotion: mejor.promo,
  };
}

/* ============================================================
 * El formulario de Configuración (entrada del staff)
 * ============================================================ */

const dia = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha tiene que ser AAAA-MM-DD")
  .refine(esDiaValido, "Esa fecha no existe en el calendario");

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Admite hasta ${max} caracteres`)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

const promocionBase = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Ponele un nombre a la promoción")
    .max(120, "El nombre admite hasta 120 caracteres"),
  kind: z.enum(PROMOTION_KINDS, { message: "Elegí porcentaje o monto fijo" }),
  discountPct: z.number().int("El porcentaje es un número entero").min(1).max(99).nullable().optional(),
  /** Centésimos. */
  discountAmount: positiveMinorAmount.nullable().optional(),
  currency: z.enum(CURRENCIES).nullable().optional(),
  scope: z.enum(PROMOTION_SCOPES, { message: "Elegí a qué cursos aplica" }),
  categoryId: z.string().min(1).nullable().optional(),
  courseIds: z.array(z.string().min(1)).max(500).optional(),
  startDate: dia,
  endDate: dia,
  active: z.boolean().optional(),
  popupTitle: textoOpcional(120),
  ctaUrl: httpUrl.nullable().optional().transform((v) => (v ? v : null)),
  ctaLabel: textoOpcional(40),
});

export type PromocionInput = {
  name: string;
  kind: PromotionKind;
  discountPct: number | null;
  discountAmount: number | null;
  currency: Currency | null;
  scope: PromotionScope;
  categoryId: string | null;
  courseIds: string[];
  startDate: string;
  endDate: string;
  active: boolean;
  popupTitle: string | null;
  ctaUrl: string | null;
  ctaLabel: string | null;
};

/**
 * Valida y NORMALIZA: lo que no corresponde al tipo o al alcance elegido se
 * pone en NULL / vacío (cambiar de porcentaje a monto fijo no deja el
 * porcentaje viejo guardado), y los cursos se deduplican.
 */
export const promocionSchema = promocionBase
  .superRefine((v, ctx) => {
    if (v.kind === "percent" && !v.discountPct) {
      ctx.addIssue({ code: "custom", path: ["discountPct"], message: "Indicá el porcentaje de descuento (1 a 99)" });
    }
    if (v.kind === "fixed") {
      if (!v.discountAmount) {
        ctx.addIssue({ code: "custom", path: ["discountAmount"], message: "Indicá el monto del descuento" });
      }
      if (!v.currency) {
        ctx.addIssue({ code: "custom", path: ["currency"], message: "Elegí la moneda del descuento" });
      }
    }
    if (v.scope === "category" && !v.categoryId) {
      ctx.addIssue({ code: "custom", path: ["categoryId"], message: "Elegí la categoría" });
    }
    if (v.scope === "courses" && (v.courseIds ?? []).length === 0) {
      ctx.addIssue({ code: "custom", path: ["courseIds"], message: "Elegí al menos un curso" });
    }
    if (v.startDate > v.endDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "El último día no puede ser anterior al primero",
      });
    }
  })
  .transform(
    (v): PromocionInput => ({
      name: v.name,
      kind: v.kind,
      discountPct: v.kind === "percent" ? (v.discountPct ?? null) : null,
      discountAmount: v.kind === "fixed" ? (v.discountAmount ?? null) : null,
      currency: v.kind === "fixed" ? (v.currency ?? null) : null,
      scope: v.scope,
      categoryId: v.scope === "category" ? (v.categoryId ?? null) : null,
      courseIds: v.scope === "courses" ? [...new Set(v.courseIds ?? [])] : [],
      startDate: v.startDate,
      endDate: v.endDate,
      active: v.active ?? true,
      popupTitle: v.popupTitle,
      ctaUrl: v.ctaUrl,
      ctaLabel: v.ctaLabel,
    })
  );

/** Solo activar o desactivar, sin tocar el resto. */
export const promocionActivaSchema = z.object({ active: z.boolean() }).strict();

/** "14/12" para mostrar un día `AAAA-MM-DD` sin pasar por el reloj (no se corre por zona). */
export function diaCorto(fecha: string): string {
  const [, m, d] = fecha.split("-");
  return `${d}/${m}`;
}

/** "Promo Cyber −30% hasta 14/12" (el aviso del formulario de inscripción). */
export function leyendaDePromo(nombre: string, discountPct: number | null, finDia: string): string {
  const pct = discountPct !== null ? ` −${discountPct}%` : "";
  return `Promo ${nombre}${pct} hasta ${diaCorto(finDia)}`;
}
