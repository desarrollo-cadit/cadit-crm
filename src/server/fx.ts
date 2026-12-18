import { asc, gte, inArray, lte } from "drizzle-orm";
import { getDb, getRootDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { currentTenantScope } from "@/lib/db/tenant-context";
import { withOrganizationScope } from "@/lib/db/with-tenant";
import { leerTasas } from "@/lib/fx";
import type { Currency } from "@/lib/db/schema";
import { cotizacionOficial, type CotizacionDeCobro } from "@/lib/cobro-moneda";
import { FX_MONEDAS, rangosAPedir, type FxMoneda, type RangoDeFechas, type Tasa } from "@/lib/fx-tasas";
import { hoyEnZona } from "@/lib/recordatorios";
import { organizationTimezone } from "@/server/finanzas-periodo";

/**
 * 2026-12-03 (constitución 1.11.0) — Cotizaciones oficiales para el objetivo de
 * facturación: se traen por `src/lib/fx` (Frankfurter: BCU para UYU, BCP para
 * PYG) y se GUARDAN en `fx_rate`. Lo guardado manda: si la fuente cae, el
 * objetivo sigue calculándose con la última cotización y la pantalla dice de qué
 * día es.
 *
 * El HTTP va FUERA de toda transacción: se lee lo que ya hay (alcance corto), se
 * llama a la fuente sin ninguna abierta y se guarda en otro alcance corto. Nunca
 * lanza hacia quien llama: devuelve el detalle por moneda.
 */

const ACTOR = "system:fx-sync";

/** Corre `fn` en el alcance de la organización; reusa el del pedido si ya hay uno de ELLA. */
function enAlcance<T>(organizationId: string, fn: () => Promise<T>): Promise<T> {
  if (currentTenantScope()?.organizationId === organizationId) return fn();
  return withOrganizationScope(organizationId, ACTOR, fn);
}

/** Las cotizaciones guardadas desde `desde` (inclusive), por moneda, ordenadas por día. */
export async function cotizacionesGuardadas(
  organizationId: string,
  desde?: string,
  hasta?: string
): Promise<Record<FxMoneda, Tasa[]>> {
  const t = schema.fxRate;
  const filas = await getDb()
    .select({ currency: t.currency, fecha: t.rateDate, rate: t.rate, source: t.source })
    .from(t)
    .where(
      scoped(
        t.organizationId,
        organizationId,
        ...(desde ? [gte(t.rateDate, desde)] : []),
        ...(hasta ? [lte(t.rateDate, hasta)] : [])
      )
    )
    .orderBy(asc(t.rateDate));
  const salida: Record<FxMoneda, Tasa[]> = { UYU: [], PYG: [] };
  for (const f of filas) {
    salida[f.currency].push({ fecha: f.fecha, rate: Number(f.rate), source: f.source });
  }
  return salida;
}

export type ResultadoPorMoneda = {
  currency: FxMoneda;
  ok: boolean;
  guardadas: number;
  descartadas: number;
  error: string | null;
};

export type ResultadoDeSincronizacion = {
  /** `true` si TODAS las monedas se pudieron consultar. */
  ok: boolean;
  guardadas: number;
  porMoneda: ResultadoPorMoneda[];
};

/**
 * Trae y guarda las cotizaciones. Siempre refresca desde una semana antes de la
 * última guardada (por si la fuente publica tarde) hasta hoy; con `anio` además
 * se asegura de tener el año completo (para objetivos de años pasados).
 */
export async function sincronizarCotizaciones(
  organizationId: string,
  opts: { anio?: number; now?: Date; leer?: typeof leerTasas } = {}
): Promise<ResultadoDeSincronizacion> {
  const now = opts.now ?? new Date();
  const leer = opts.leer ?? leerTasas;

  // 1) Qué hay ya (alcance corto).
  const { hoy, existentes } = await enAlcance(organizationId, async () => {
    const zona = await organizationTimezone(organizationId);
    return { hoy: hoyEnZona(now, zona), existentes: await cotizacionesGuardadas(organizationId) };
  });
  const rangos = (moneda: FxMoneda): RangoDeFechas[] =>
    rangosAPedir({
      hoy,
      primera: existentes[moneda][0]?.fecha ?? null,
      ultima: existentes[moneda].at(-1)?.fecha ?? null,
      anio: opts.anio,
    });

  // 2) El HTTP, sin ninguna transacción abierta.
  const traidas = await Promise.all(
    FX_MONEDAS.map(async (moneda) => {
      const tasas: Tasa[] = [];
      let descartadas = 0;
      let error: string | null = null;
      for (const rango of rangos(moneda)) {
        const r = await leer(moneda, rango);
        if (!r.ok) {
          error = r.message;
          continue;
        }
        tasas.push(...r.tasas);
        descartadas += r.descartadas;
      }
      return { moneda, tasas, descartadas, error };
    })
  );

  // 3) Guardar (alcance corto). Lo que ya está no se pisa.
  const porMoneda: ResultadoPorMoneda[] = [];
  await enAlcance(organizationId, async () => {
    for (const { moneda, tasas, descartadas, error } of traidas) {
      const unicas = [...new Map(tasas.map((t) => [t.fecha, t])).values()];
      let guardadas = 0;
      if (unicas.length > 0) {
        const insertadas = await getDb()
          .insert(schema.fxRate)
          .values(
            unicas.map((t) => ({
              id: newId("fxRate"),
              organizationId,
              currency: moneda,
              rateDate: t.fecha,
              rate: String(t.rate),
              source: t.source,
            }))
          )
          .onConflictDoNothing()
          .returning({ id: schema.fxRate.id });
        guardadas = insertadas.length;
      }
      porMoneda.push({ currency: moneda, ok: error === null, guardadas, descartadas, error });
    }
  });

  const resultado: ResultadoDeSincronizacion = {
    ok: porMoneda.every((m) => m.ok),
    guardadas: porMoneda.reduce((s, m) => s + m.guardadas, 0),
    porMoneda,
  };
  console.log(
    `[fx] ${organizationId}: ${resultado.guardadas} cotizaciones nuevas` +
      porMoneda.map((m) => ` · ${m.currency} ${m.ok ? "ok" : "falló"}`).join("")
  );
  return resultado;
}

/** Cuántos días de antigüedad tolera una cotización antes de pedir una actualización (fin de semana + feriados). */
const DIAS_DE_TOLERANCIA = 5;

/**
 * 2026-12-18 (constitución 1.12.0) — La cotización oficial que se PRECARGA al
 * registrar un cobro en otra moneda. Lee solo lo guardado. Si falta o es vieja,
 * `actualizar: true` le avisa a quien llama que conviene correr una
 * sincronización (después del commit, con el HTTP fuera de toda transacción).
 */
export async function cotizacionParaCobro(
  organizationId: string,
  input: { recibida: Currency; acreditada: Currency; dia: string }
): Promise<{ cotizacion: CotizacionDeCobro | null; actualizar: boolean }> {
  const tasas = await cotizacionesGuardadas(organizationId);
  const cotizacion = cotizacionOficial({ ...input, tasas });
  if (input.recibida === input.acreditada) return { cotizacion: null, actualizar: false };
  const limite = new Date(Date.parse(`${input.dia}T00:00:00Z`) - DIAS_DE_TOLERANCIA * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const vieja = !cotizacion || (cotizacion.fecha !== null && cotizacion.fecha < limite);
  return { cotizacion, actualizar: vieja };
}

/** Las organizaciones que tienen al menos un objetivo cargado (las únicas que necesitan cotizaciones). */
export async function organizacionesConObjetivo(): Promise<string[]> {
  const orgs = await getRootDb().select({ id: schema.organization.id }).from(schema.organization);
  const salida: string[] = [];
  for (const { id } of orgs) {
    const hay = await withOrganizationScope(id, ACTOR, () =>
      getDb()
        .select({ id: schema.billingGoal.id })
        .from(schema.billingGoal)
        .where(scoped(schema.billingGoal.organizationId, id))
        .limit(1)
    );
    if (hay.length > 0) salida.push(id);
  }
  return salida;
}

/** Para pruebas y la pantalla: cuántas cotizaciones hay guardadas por moneda. */
export async function resumenDeCotizaciones(organizationId: string) {
  const t = schema.fxRate;
  const filas = await getDb()
    .select({ currency: t.currency, fecha: t.rateDate, rate: t.rate, source: t.source, fetchedAt: t.fetchedAt })
    .from(t)
    .where(scoped(t.organizationId, organizationId, inArray(t.currency, [...FX_MONEDAS])))
    .orderBy(asc(t.rateDate));
  return FX_MONEDAS.map((currency) => {
    const propias = filas.filter((f) => f.currency === currency);
    const ultima = propias.at(-1);
    return {
      currency,
      cantidad: propias.length,
      ultima: ultima
        ? { fecha: ultima.fecha, rate: Number(ultima.rate), fuente: ultima.source, guardadaEl: ultima.fetchedAt.toISOString() }
        : null,
    };
  });
}
