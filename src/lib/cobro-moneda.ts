import type { Currency } from "@/lib/db/schema";
import { esFxMoneda, tasaParaDia, type FxMoneda, type Tasa } from "@/lib/fx-tasas";

/**
 * 2026-12-18 — Cobrar en otra moneda (reglas puras).
 *
 * Una venta tiene UNA moneda (la de lo pactado) y el saldo se lleva en ella. Si
 * la persona paga en otra, el pago acredita `amount` en la moneda de la venta y
 * guarda además lo que ENTRÓ (`received*`) y la cotización con que se convirtió
 * (`fx*`). Esa cotización se CONGELA: el saldo de una venta no puede moverse
 * porque mañana el banco publique otro número (constitución 1.12.0).
 *
 * `rate` = unidades de la moneda RECIBIDA por 1 unidad de la ACREDITADA, así
 * `acreditado = recibido / rate`. Los montos viajan en centésimos en toda
 * moneda, por eso convertir no ajusta escalas.
 *
 * La cotización oficial sale de las de USD que ya se guardan (`fx_rate`: BCU
 * para UYU, BCP para PYG); UYU ↔ PYG se cruza pasando por USD. Hoja: no lee la
 * red ni la base.
 */

export type TasasPorMoneda = Record<FxMoneda, readonly Tasa[]>;

export type CotizacionDeCobro = {
  /** Unidades de la moneda recibida por 1 de la acreditada. */
  rate: number;
  /** El día de la cotización (la más vieja de las usadas si se cruzan dos); `null` solo si no hay ninguna fecha. */
  fecha: string | null;
  /** `bcu`, `bcp`, `bcp+bcu` (un cruce, siempre en ese orden) o `manual`. */
  fuente: string;
};

export const FUENTE_MANUAL = "manual";

/** Decimales que se guardan de la cotización (`payment.fx_rate`, numeric(18,8)). */
const DECIMALES = 8;
const redondearTasa = (n: number) => Number(n.toFixed(DECIMALES));

/**
 * La cotización OFICIAL para pasar `recibida` → `acreditada` el `dia`. `null` si
 * es la misma moneda o si falta la cotización de alguna de las dos (no se
 * inventa un número: la persona la escribe).
 */
export function cotizacionOficial(input: {
  recibida: Currency;
  acreditada: Currency;
  tasas: TasasPorMoneda;
  dia: string;
}): CotizacionDeCobro | null {
  const { recibida, acreditada, tasas, dia } = input;
  if (recibida === acreditada) return null;

  const pata = (moneda: Currency): { porUsd: number; fecha: string | null; fuente: string | null } | null => {
    if (moneda === "USD") return { porUsd: 1, fecha: null, fuente: null };
    if (!esFxMoneda(moneda)) return null;
    const t = tasaParaDia(tasas[moneda], dia);
    return t ? { porUsd: t.rate, fecha: t.fecha, fuente: t.source } : null;
  };
  const r = pata(recibida);
  const a = pata(acreditada);
  if (!r || !a) return null;

  const fechas = [r.fecha, a.fecha].filter((f): f is string => f !== null).sort();
  const fuentes = [...new Set([r.fuente, a.fuente].filter((f): f is string => f !== null))].sort();
  return {
    rate: redondearTasa(r.porUsd / a.porUsd),
    fecha: fechas[0] ?? null,
    fuente: fuentes.join("+"),
  };
}

/** Lo que se acredita por lo recibido a esa cotización. */
export function acreditadoPor(recibido: number, rate: number): number {
  return Math.round(recibido / rate);
}

/** Lo que habría que recibir para acreditar `acreditado` a esa cotización. */
export function recibidoPara(acreditado: number, rate: number): number {
  return Math.round(acreditado * rate);
}

/**
 * La cotización que resulta de lo que realmente pasó: cuando alguien salda la
 * venta pagando una cifra redonda en otra moneda, la cotización es esa división,
 * no la oficial. Se guarda como `manual`.
 */
export function cotizacionImplicita(recibido: number, acreditado: number): number | null {
  if (!(recibido > 0) || !(acreditado > 0)) return null;
  return redondearTasa(recibido / acreditado);
}

/** ¿Lo acreditado sale de lo recibido a esa cotización? Tolera 1 centésimo de redondeo. */
export function acreditadoCoincide(acreditado: number, recibido: number, rate: number): boolean {
  return Math.abs(acreditado - acreditadoPor(recibido, rate)) <= 1;
}

export type CobroEnOtraMonedaInput = {
  receivedCurrency: Currency;
  receivedAmount: number;
  fxRate: number;
  fxRateDate: string | null;
  fxSource: string;
};

export type ErrorDeCobroEnOtraMoneda = { code: string; message: string };

/**
 * Lo que el servidor exige de un cobro en otra moneda. `saldar` = la persona
 * dijo «esto salda la deuda»: lo acreditado manda y la cotización guardada es la
 * implícita, así que no se compara contra lo recibido.
 */
export function validarCobroEnOtraMoneda(
  acreditado: { amount: number; currency: Currency },
  foreign: CobroEnOtraMonedaInput,
  opts: { saldar?: boolean } = {}
): ErrorDeCobroEnOtraMoneda | null {
  if (foreign.receivedCurrency === acreditado.currency) {
    return {
      code: "misma_moneda",
      message: "La moneda en que pagó es la de la venta: no hace falta cotización.",
    };
  }
  if (!Number.isSafeInteger(foreign.receivedAmount) || foreign.receivedAmount <= 0) {
    return { code: "monto_recibido_invalido", message: "El monto recibido debe ser mayor a cero." };
  }
  if (!Number.isFinite(foreign.fxRate) || foreign.fxRate <= 0) {
    return { code: "cotizacion_invalida", message: "La cotización debe ser mayor a cero." };
  }
  if (!opts.saldar && !acreditadoCoincide(acreditado.amount, foreign.receivedAmount, foreign.fxRate)) {
    return {
      code: "cotizacion_no_coincide",
      message: "Lo acreditado no coincide con lo recibido a esa cotización.",
    };
  }
  return null;
}

/* ============================================================
 * Cómo se dice en pantalla
 * ============================================================ */

const BANCO: Record<string, string> = {
  bcu: "BCU",
  bcp: "BCP",
  "bcp+bcu": "BCP y BCU",
  [FUENTE_MANUAL]: "cotización manual",
};

export function bancoDeFuente(fuente: string): string {
  return BANCO[fuente] ?? fuente.toUpperCase();
}

function numeroEs(n: number): string {
  const decimales = n >= 100 ? 2 : n >= 1 ? 4 : 6;
  return n.toLocaleString("es-UY", { minimumFractionDigits: 2, maximumFractionDigits: decimales });
}

function diaCorto(ymd: string): string {
  const [, mes, dia] = ymd.split("-");
  return `${dia}/${mes}`;
}

/**
 * «1 USD = 40,10 UYU · BCU del 17/12»: siempre con la moneda más fuerte como
 * unidad, para que el número sea legible (no «1 UYU = 0,024938 USD»).
 */
export function leyendaDeCotizacion(input: {
  acreditada: Currency;
  recibida: Currency;
  rate: number;
  fecha: string | null;
  fuente: string;
}): string {
  const { acreditada, recibida, rate, fecha, fuente } = input;
  const par =
    rate >= 1
      ? `1 ${acreditada} = ${numeroEs(rate)} ${recibida}`
      : `1 ${recibida} = ${numeroEs(1 / rate)} ${acreditada}`;
  const origen =
    fuente === FUENTE_MANUAL
      ? "cotización manual"
      : `${bancoDeFuente(fuente)}${fecha ? ` del ${diaCorto(fecha)}` : ""}`;
  return `${par} · ${origen}`;
}
