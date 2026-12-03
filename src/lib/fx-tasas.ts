import type { Currency } from "@/lib/db/schema";

/**
 * 2026-12-03 — Cotizaciones de moneda local a USD (reglas puras).
 *
 * El objetivo de facturación se mide en USD y hay facturas en UYU y PYG. La
 * cotización es la oficial del banco central de cada país (BCU para UYU, BCP
 * para PYG), traída por `src/lib/fx` (Frankfurter) y GUARDADA en `fx_rate`:
 * `rate` = unidades de moneda local por 1 USD.
 *
 * Los montos viajan en centésimos en toda moneda, así que convertir es dividir
 * por la cotización sin ajustar escalas.
 *
 * Este módulo es una hoja: no lee la red ni la base.
 */

export const FX_MONEDAS = ["UYU", "PYG"] as const;
export type FxMoneda = (typeof FX_MONEDAS)[number];

export const FX_FUENTES = ["bcu", "bcp"] as const;
export type FxFuente = (typeof FX_FUENTES)[number];

export const FUENTE_DE_MONEDA: Record<FxMoneda, { codigo: FxFuente; banco: string; nombre: string }> = {
  UYU: { codigo: "bcu", banco: "BCU", nombre: "Banco Central del Uruguay" },
  PYG: { codigo: "bcp", banco: "BCP", nombre: "Banco Central del Paraguay" },
};

/** Una cotización de un día: `rate` unidades locales por 1 USD. */
export type Tasa = { fecha: string; rate: number; source: FxFuente };

/**
 * Rango verosímil por moneda. Una cotización fuera de él (error de la fuente,
 * un cero, otra unidad) se DESCARTA: mejor una cotización vieja y correcta que
 * una nueva y absurda que desfigure todo el año. Es deliberadamente ancho: no
 * pretende predecir el mercado, solo atajar lo imposible.
 */
const RANGO_VEROSIMIL: Record<FxMoneda, readonly [number, number]> = {
  UYU: [10, 200],
  PYG: [2_000, 20_000],
};

export function tasaVerosimil(moneda: FxMoneda, rate: number): boolean {
  if (!Number.isFinite(rate) || rate <= 0) return false;
  const [min, max] = RANGO_VEROSIMIL[moneda];
  return rate >= min && rate <= max;
}

export function esFxMoneda(c: string): c is FxMoneda {
  return (FX_MONEDAS as readonly string[]).includes(c);
}

/**
 * Pasa un monto en centésimos de `moneda` a centésimos de USD. USD queda igual.
 * Sin una cotización válida devuelve `null`: no se inventa un número.
 */
export function aUsd(minor: number, moneda: Currency, tasa: number | null): number | null {
  if (moneda === "USD") return minor;
  if (tasa === null || !Number.isFinite(tasa) || tasa <= 0) return null;
  return Math.round(minor / tasa);
}

/**
 * La cotización que corresponde a un día: la del propio día o, si ese día no
 * se publicó (fin de semana, feriado), la del día hábil ANTERIOR. Si el día es
 * anterior a todo lo que hay, la primera conocida (mejor que descartar la
 * factura). Sin cotizaciones, `null`.
 */
export function tasaParaDia(tasas: readonly Tasa[], dia: string): Tasa | null {
  if (tasas.length === 0) return null;
  const ordenadas = [...tasas].sort((a, b) => a.fecha.localeCompare(b.fecha));
  let elegida: Tasa | null = null;
  for (const t of ordenadas) {
    if (t.fecha <= dia) elegida = t;
    else break;
  }
  return elegida ?? ordenadas[0]!;
}

/* ============================================================
 * Qué pedirle a la fuente
 * ============================================================ */

export type RangoDeFechas = { desde: string; hasta: string };

const sumarDias = (ymd: string, dias: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);

/**
 * Qué rangos traer de una moneda.
 *
 * Siempre se REFRESCA desde una semana antes de la última cotización guardada
 * (el banco puede publicar tarde) hasta hoy; sin nada guardado, desde mediados
 * de diciembre del año anterior (las facturas de enero usan la cotización del
 * último día hábil de diciembre). Con `anio` además se asegura el año completo
 * —para un objetivo de un año pasado—: si lo guardado no llega a enero de ese
 * año, se pide también ese año entero (hasta fin de año, o hasta hoy si es el
 * actual). Un año futuro no pide nada extra.
 */
export function rangosAPedir(input: {
  hoy: string;
  /** Primer y último día guardados de esa moneda (`null` = nada guardado). */
  primera: string | null;
  ultima: string | null;
  anio?: number;
}): RangoDeFechas[] {
  const { hoy, primera, ultima, anio } = input;
  const anioHoy = Number(hoy.slice(0, 4));
  const rangos: RangoDeFechas[] = [
    { desde: ultima ? sumarDias(ultima, -7) : `${anioHoy - 1}-12-15`, hasta: hoy },
  ];
  if (anio !== undefined && anio <= anioHoy && (!primera || primera > `${anio}-01-10`)) {
    rangos.push({ desde: `${anio - 1}-12-15`, hasta: anio === anioHoy ? hoy : `${anio}-12-31` });
  }
  return rangos;
}
