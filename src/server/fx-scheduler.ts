import { getEnv } from "@/lib/env";
import { organizacionesConObjetivo, sincronizarCotizaciones } from "@/server/fx";

/**
 * 2026-12-03 (constitución 1.11.0) — La periódica de cotizaciones, in-process
 * (mismo molde que las de Zoom y de talleres).
 *
 *  - `FX_SYNC_INTERVAL_MIN` (default 720 = cada 12 h; 0 la apaga). La fuente no
 *    pide clave ni cuenta, así que a diferencia de Zoom viene encendida: sin
 *    cotizaciones frescas el objetivo en USD se calcula con datos viejos.
 *  - Solo sincroniza organizaciones que tienen al menos un objetivo cargado.
 *  - Nunca arranca en tests ni en `next build` (`shouldStartScheduler`, en
 *    `instrumentation-node.ts`), nunca lanza y los temporizadores van con `unref()`.
 */

export type FxSchedulerDeps = {
  intervalMin: number;
  bootDelayMs: number;
  organizations: () => Promise<string[]>;
  runOrg: (orgId: string) => Promise<unknown>;
  log: (msg: string) => void;
};

type State = { timeout: ReturnType<typeof setTimeout>; interval: ReturnType<typeof setInterval> };
// En globalThis: en desarrollo Next reevalúa los módulos y dos copias serían dos temporizadores.
const globalForScheduler = globalThis as unknown as { __caditFxScheduler?: State | null };

export function startFxScheduler(deps: FxSchedulerDeps = defaultFxSchedulerDeps()): boolean {
  if (!(deps.intervalMin > 0)) return false;
  if (globalForScheduler.__caditFxScheduler) return false;

  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      let orgs: string[] = [];
      try {
        orgs = await deps.organizations();
      } catch (err) {
        deps.log(`[fx] periódica: no se pudo leer qué sincronizar (${err instanceof Error ? err.name : "error"})`);
      }
      for (const orgId of orgs) {
        try {
          await deps.runOrg(orgId);
        } catch (err) {
          deps.log(`[fx] periódica: ${orgId} falló (${err instanceof Error ? err.name : "error"})`);
        }
      }
    } finally {
      busy = false;
    }
  };

  const timeout = setTimeout(() => void tick(), deps.bootDelayMs);
  timeout.unref?.();
  const interval = setInterval(() => void tick(), deps.intervalMin * 60_000);
  interval.unref?.();
  globalForScheduler.__caditFxScheduler = { timeout, interval };
  deps.log(`[fx] periódica encendida: cada ${deps.intervalMin} min`);
  return true;
}

export function stopFxScheduler(): void {
  const s = globalForScheduler.__caditFxScheduler;
  if (!s) return;
  clearTimeout(s.timeout);
  clearInterval(s.interval);
  globalForScheduler.__caditFxScheduler = null;
}

export function defaultFxSchedulerDeps(): FxSchedulerDeps {
  return {
    intervalMin: getEnv().FX_SYNC_INTERVAL_MIN,
    // La base puede estar migrando al arrancar.
    bootDelayMs: 45_000,
    organizations: organizacionesConObjetivo,
    runOrg: (orgId) => sincronizarCotizaciones(orgId),
    log: (m) => console.log(m),
  };
}
