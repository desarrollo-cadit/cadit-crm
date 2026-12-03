/**
 * 2026-12-03 (constitución 1.11.0) — Único punto de entrada de las cotizaciones
 * de moneda. Nada fuera de `src/lib/fx` llama a Frankfurter.
 */
export { URL_DE_FRANKFURTER, leerTasas } from "./frankfurter";
export type { ResultadoDeTasas } from "./frankfurter";
