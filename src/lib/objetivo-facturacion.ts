import { z } from "zod";
import type { Currency } from "@/lib/db/schema";
import {
  FUENTE_DE_MONEDA,
  FX_MONEDAS,
  aUsd,
  tasaParaDia,
  type FxFuente,
  type FxMoneda,
  type Tasa,
} from "@/lib/fx-tasas";

/**
 * 2026-12-03 — Objetivo de facturación anual (reglas puras).
 *
 * Lo facturado de un año, todo pasado a USD, acumulado mes a mes contra el
 * ritmo esperado del objetivo, que arranca LINEAL (objetivo × mes ÷ 12).
 *
 * Cada factura se convierte con la cotización de SU día de factura (la del día
 * hábil anterior si ese día no se publicó), no con la de hoy: así el historial
 * no se mueve cada mañana y cada cifra se puede reconstruir.
 *
 * Nada acá lee la base ni la red: el servidor trae las facturas y las
 * cotizaciones y las pasa por `calcularProgreso`.
 */

export const ETIQUETAS_DE_MES = [
  "Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic",
] as const;

/** Una venta facturada: `dia` es el de la factura (`null` = ni siquiera hay una fecha de respaldo). */
export type FacturaParaObjetivo = { dia: string | null; amount: number; currency: Currency };

export type CotizacionUsada = { currency: FxMoneda; rate: number; fecha: string; fuente: FxFuente };

export type PuntoMensual = {
  mes: number;
  etiqueta: string;
  /** Objetivo ACUMULADO al fin del mes (centésimos de USD); `null` sin objetivo. */
  objetivo: number | null;
  /** Facturado ACUMULADO al fin del mes; `null` en los meses que todavía no llegaron. */
  facturado: number | null;
};

export type ProgresoDelObjetivo = {
  year: number;
  /** Centésimos de USD; `null` = ese año no tiene objetivo cargado. */
  objetivo: number | null;
  facturado: number;
  /** `facturado ÷ objetivo × 100`; puede pasar de 100. */
  porcentaje: number | null;
  /** Lo que debería llevar facturado a hoy según el ritmo lineal por día del año. */
  esperadoHoy: number | null;
  diferencia: number | null;
  estado: "adelantado" | "atrasado" | null;
  meses: PuntoMensual[];
  porMoneda: { currency: Currency; facturas: number; original: number; usd: number }[];
  /** Facturas del año que no se pudieron pasar a USD por falta de cotización. */
  sinCotizacion: number;
  /** Facturas sin fecha de factura ni de respaldo: no se pueden ubicar en un año. */
  sinFecha: number;
  /** La cotización vigente de cada moneda (la última hasta hoy). */
  cotizaciones: CotizacionUsada[];
};

const esBisiesto = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** El día del año (1-based) de un `AAAA-MM-DD` y los días que tiene ese año. */
export function diaDelAnio(ymd: string): { dia: number; total: number } {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const dia = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;
  return { dia, total: esBisiesto(y) ? 366 : 365 };
}

export function calcularProgreso(input: {
  year: number;
  objetivo: number | null;
  facturas: readonly FacturaParaObjetivo[];
  tasas: Record<FxMoneda, readonly Tasa[]>;
  /** Hoy (`AAAA-MM-DD`) en la zona de la organización. */
  hoy: string;
}): ProgresoDelObjetivo {
  const { year, objetivo, facturas, tasas, hoy } = input;
  const hoyYear = Number(hoy.slice(0, 4));
  const hoyMes = Number(hoy.slice(5, 7));

  const porMes = new Array<number>(12).fill(0);
  const porMoneda = new Map<Currency, { facturas: number; original: number; usd: number }>();
  let sinCotizacion = 0;
  let sinFecha = 0;

  for (const fa of facturas) {
    if (fa.dia === null) {
      sinFecha++;
      continue;
    }
    if (Number(fa.dia.slice(0, 4)) !== year) continue;
    const esFx = (FX_MONEDAS as readonly string[]).includes(fa.currency);
    const tasa = esFx ? tasaParaDia(tasas[fa.currency as FxMoneda], fa.dia) : null;
    const usd = aUsd(fa.amount, fa.currency, tasa?.rate ?? null);
    if (usd === null) {
      sinCotizacion++;
      continue;
    }
    porMes[Number(fa.dia.slice(5, 7)) - 1]! += usd;
    const acc = porMoneda.get(fa.currency) ?? { facturas: 0, original: 0, usd: 0 };
    acc.facturas += 1;
    acc.original += fa.amount;
    acc.usd += usd;
    porMoneda.set(fa.currency, acc);
  }

  // Hasta qué mes hay datos: todo un año pasado, hasta el mes actual en el año
  // en curso, nada en un año futuro.
  const hastaMes = year < hoyYear ? 12 : year === hoyYear ? hoyMes : 0;
  let acumulado = 0;
  const meses: PuntoMensual[] = porMes.map((monto, i) => {
    acumulado += monto;
    return {
      mes: i + 1,
      etiqueta: ETIQUETAS_DE_MES[i]!,
      objetivo: objetivo === null ? null : Math.round((objetivo * (i + 1)) / 12),
      facturado: i + 1 <= hastaMes ? acumulado : null,
    };
  });

  const facturado = porMes.reduce((s, n) => s + n, 0);

  let esperadoHoy: number | null = null;
  if (objetivo !== null) {
    if (year < hoyYear) esperadoHoy = objetivo;
    else if (year > hoyYear) esperadoHoy = 0;
    else {
      const { dia, total } = diaDelAnio(hoy);
      esperadoHoy = Math.round((objetivo * dia) / total);
    }
  }
  const diferencia = esperadoHoy === null ? null : facturado - esperadoHoy;

  const cotizaciones: CotizacionUsada[] = [];
  for (const moneda of FX_MONEDAS) {
    const hasta = tasas[moneda].filter((t) => t.fecha <= hoy);
    const ultima = [...hasta].sort((a, b) => a.fecha.localeCompare(b.fecha)).at(-1);
    if (ultima) cotizaciones.push({ currency: moneda, rate: ultima.rate, fecha: ultima.fecha, fuente: ultima.source });
  }

  return {
    year,
    objetivo,
    facturado,
    porcentaje: objetivo ? (facturado / objetivo) * 100 : null,
    esperadoHoy,
    diferencia,
    estado: diferencia === null ? null : diferencia >= 0 ? "adelantado" : "atrasado",
    meses,
    porMoneda: [...porMoneda.entries()].map(([currency, v]) => ({ currency, ...v })),
    sinCotizacion,
    sinFecha,
    cotizaciones,
  };
}

/** `FUENTE_DE_MONEDA` re-exportada para quien dibuja el pie del gráfico. */
export { FUENTE_DE_MONEDA };

/* ============================================================
 * Validación de lo que se carga
 * ============================================================ */

export const ANIO_MIN = 2000;
export const ANIO_MAX = 2100;

export function esAnioValido(n: number): boolean {
  return Number.isInteger(n) && n >= ANIO_MIN && n <= ANIO_MAX;
}

/** El objetivo, en centésimos de USD: un entero positivo (hasta USD 100.000 millones). */
export const objetivoSchema = z.object({
  amount: z
    .number({ message: "El monto del objetivo tiene que ser un número." })
    .int("El monto del objetivo no es válido.")
    .positive("El objetivo tiene que ser mayor a cero.")
    .max(10_000_000_000_000, "El objetivo es demasiado grande."),
});

/* ============================================================
 * Formato (compartido por Configuración y el gráfico del inicio)
 * ============================================================ */

/** `2026-12-01` → `01/12/2026`. Un día de calendario, sin zona. */
export function formatearDiaCorto(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return y && m && d ? `${d}/${m}/${y}` : ymd;
}

/**
 * La cotización como se lee en castellano: coma decimal y miles con punto, con
 * los decimales que traiga (hasta 4): `40,914`, `6.352,21`.
 */
export function formatearTasa(rate: number): string {
  const [entero, decimales] = rate.toFixed(4).replace(/0+$/, "").replace(/\.$/, "").split(".") as [string, string?];
  const miles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return decimales ? `${miles},${decimales}` : miles;
}
