/**
 * 2026-10-30 — La búsqueda de la pantalla Finanzas, sin pantalla.
 *
 * La MISMA regla de contactos (`coincideConBusqueda`): cada palabra en
 * alumno, grupo o curso, sin tildes ni mayúsculas. **La búsqueda solo esconde
 * filas: los totales de cada bloque no cambian** (DV-001 de 026: un total que
 * cambia con lo que se escribe sería una trampa para quien transcribe).
 */

import { coincideConBusqueda } from "@/lib/contact-search";

export type FilaBuscableDeFinanzas = { alumno: string; cohorte: string; curso: string };

export function coincideFilaDeFinanzas(fila: FilaBuscableDeFinanzas, busqueda: string): boolean {
  return coincideConBusqueda(busqueda, { texto: [fila.alumno, fila.cohorte, fila.curso] });
}

/** Cuántas filas se ven y cuántas hay, sumando los bloques de todas las monedas. */
export function conteoDeFilas<T extends FilaBuscableDeFinanzas & { metodo?: string }>(
  bloques: readonly { filas: readonly T[] }[],
  busqueda: string,
  medio = ""
): { mostrando: number; total: number } {
  let mostrando = 0;
  let total = 0;
  for (const b of bloques) {
    total += b.filas.length;
    mostrando += b.filas.filter((f) => coincideFilaDeFinanzas(f, busqueda) && coincideMedio(f, medio)).length;
  }
  return { mostrando, total };
}

/**
 * 2026-12-09 — Filtro por medio de pago de la Caja. Vacío = todos. Como la búsqueda,
 * solo esconde filas: el total del bloque no cambia; el subtotal del medio es otra cifra.
 */
export function coincideMedio(fila: { metodo?: string }, medio: string): boolean {
  return !medio || fila.metodo === medio;
}

/** Lo cobrado con un medio, dentro de un bloque de una moneda. */
export function subtotalDelMedio(filas: readonly { metodo?: string; importe: number }[], medio: string): number {
  return filas.filter((f) => f.metodo === medio).reduce((suma, f) => suma + f.importe, 0);
}
