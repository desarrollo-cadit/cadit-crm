import { z } from "zod";
import {
  FUENTE_DE_MONEDA,
  tasaVerosimil,
  type FxMoneda,
  type Tasa,
} from "@/lib/fx-tasas";

/**
 * 2026-12-03 (constitución 1.11.0) — Cotizaciones oficiales de los bancos
 * centrales, por Frankfurter: BCU (Uruguay) para UYU y BCP (Paraguay) para PYG.
 *
 * Es de SOLO LECTURA y manda únicamente la moneda y las fechas: ni la
 * organización, ni un monto, ni una credencial. Nunca lanza: todo fallo vuelve
 * como `{ ok: false, code }` para que quien llama siga con la última cotización
 * guardada. Lo que valida: forma del JSON, base USD, la moneda pedida, la fecha
 * y un rango verosímil (`tasaVerosimil`): una cotización absurda se descarta.
 *
 * Frankfurter no tiene SLA: por eso lo que se trae se GUARDA (`fx_rate`) y la
 * pantalla dice de qué día es la cotización que usa. La URL base se puede
 * apuntar a una instancia propia (`FX_API_BASE_URL`).
 */

export const URL_DE_FRANKFURTER = "https://api.frankfurter.dev";

const TIMEOUT_MS = 15_000;

export type ResultadoDeTasas =
  | { ok: true; tasas: Tasa[]; descartadas: number }
  | { ok: false; code: "red" | "http" | "formato"; message: string };

const DIA = /^\d{4}-\d{2}-\d{2}$/;

const respuestaSchema = z.array(z.object({}).passthrough());

const filaSchema = z.object({
  date: z.string().regex(DIA),
  base: z.string(),
  quote: z.string(),
  rate: z.number(),
});

/**
 * La URL base: la que se pase, si no la de `FX_API_BASE_URL` (una instancia
 * propia de Frankfurter) y, si no hay o no es una URL, la pública. Se lee acá y
 * no en quien llama: ninguna otra parte del sistema conoce a Frankfurter.
 */
function baseUrlEfectiva(explicita?: string): string {
  for (const candidata of [explicita, process.env.FX_API_BASE_URL]) {
    if (!candidata) continue;
    try {
      return new URL(candidata).toString().replace(/\/+$/, "");
    } catch {
      /* una URL inválida no tumba nada: se prueba la siguiente */
    }
  }
  return URL_DE_FRANKFURTER;
}

export async function leerTasas(
  moneda: FxMoneda,
  rango: { desde: string; hasta: string },
  opts: { baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<ResultadoDeTasas> {
  if (!DIA.test(rango.desde) || !DIA.test(rango.hasta)) {
    return { ok: false, code: "formato", message: "El rango de fechas no es válido." };
  }
  const fuente = FUENTE_DE_MONEDA[moneda];
  const base = baseUrlEfectiva(opts.baseUrl);
  const url =
    `${base}/v2/providers/${fuente.codigo}/rates` +
    `?base=usd&quotes=${moneda.toLowerCase()}&from=${rango.desde}&to=${rango.hasta}`;

  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
  } catch {
    return { ok: false, code: "red", message: "No se pudo conectar con el servicio de cotizaciones." };
  }
  if (!res.ok) {
    return { ok: false, code: "http", message: `El servicio de cotizaciones respondió ${res.status}.` };
  }

  let cuerpo: unknown;
  try {
    cuerpo = await res.json();
  } catch {
    return { ok: false, code: "formato", message: "El servicio de cotizaciones devolvió una respuesta ilegible." };
  }
  const lista = respuestaSchema.safeParse(cuerpo);
  if (!lista.success) {
    return { ok: false, code: "formato", message: "El servicio de cotizaciones devolvió una respuesta inesperada." };
  }

  const tasas: Tasa[] = [];
  let descartadas = 0;
  for (const bruta of lista.data) {
    const f = filaSchema.safeParse(bruta);
    if (
      !f.success ||
      f.data.base.toUpperCase() !== "USD" ||
      f.data.quote.toUpperCase() !== moneda ||
      !tasaVerosimil(moneda, f.data.rate)
    ) {
      descartadas++;
      continue;
    }
    tasas.push({ fecha: f.data.date, rate: f.data.rate, source: fuente.codigo });
  }
  tasas.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return { ok: true, tasas, descartadas };
}
