/**
 * La FECHA DE FACTURA: el día real en que se emitió la factura. No es
 * `invoiceRecordedAt` (cuándo se cargó al sistema): una factura puede cargarse
 * semanas después. Es un día de calendario sin hora ni zona (`AAAA-MM-DD`, una
 * columna `date` leída como texto), así que no se corre por huso horario.
 *
 * Reglas PURAS, las mismas que `reglaDeEmisora`: con número de factura la fecha
 * es obligatoria; una factura vieja sin fecha se puede fechar sin tocar el
 * número y, guardada igual que estaba, no se rechaza ni se toca (no se adivina,
 * jamás se usa `invoiceRecordedAt` como sustituto).
 */

export const MENSAJE_FECHA_REQUERIDA =
  "Indicá la fecha de la factura: toda factura con número lleva el día en que se emitió.";
export const MENSAJE_FECHA_INVALIDA =
  "La fecha de la factura no es válida: tiene que ser un día real (AAAA-MM-DD) y no puede estar en el futuro.";

/** `AAAA-MM-DD` de un día que existe en el calendario. */
export function esDiaValido(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * ¿Hace falta conocer la zona de la organización para saber si `fecha` es
 * futura? Ninguna zona está más de 12 horas detrás de UTC, así que un día
 * anterior al de ayer en UTC no puede ser futuro en ninguna: ahí no se consulta.
 */
export function necesitaZona(fecha: string, ahora: Date): boolean {
  const ayerUtc = new Date(ahora.getTime() - 86_400_000).toISOString().slice(0, 10);
  return fecha > ayerUtc;
}

export type ReglaDeFechaFactura =
  | {
      ok: true;
      /** Lo que queda guardado en la inscripción. */
      fecha: string | null;
      /** Cambia la fecha: hay que reestampar quién y cuándo. */
      cambia: boolean;
    }
  | { ok: false; code: "fecha_factura_requerida" | "fecha_factura_invalida"; message: string };

/**
 * - Sin número (o borrado) la fecha queda vacía.
 * - `fechaPedida`: `undefined` = el pedido no habla de fecha (vale la que ya
 *   tenía); `null` = pide dejarla vacía (con número, no se puede).
 * - Una fecha que no cambia no se revalida. Una que cambia tiene que ser un
 *   día real y no posterior a `hoy` (en la zona de la organización).
 */
export function reglaDeFechaFactura(input: {
  numeroNuevo: string | null;
  numeroActual: string | null;
  fechaActual: string | null;
  fechaPedida: string | null | undefined;
  /** Hoy (`AAAA-MM-DD`) en la zona de la organización. */
  hoy: string;
}): ReglaDeFechaFactura {
  const { numeroNuevo, numeroActual, fechaActual, fechaPedida, hoy } = input;
  if (numeroNuevo === null) return { ok: true, fecha: null, cambia: fechaActual !== null };

  const efectiva = fechaPedida === undefined ? fechaActual : fechaPedida;
  if (efectiva === null) {
    if (numeroNuevo !== numeroActual || fechaPedida !== undefined) {
      return { ok: false, code: "fecha_factura_requerida", message: MENSAJE_FECHA_REQUERIDA };
    }
    // Factura vieja, guardada tal cual: queda «Sin fecha».
    return { ok: true, fecha: null, cambia: false };
  }
  if (efectiva === fechaActual) return { ok: true, fecha: efectiva, cambia: false };
  if (!esDiaValido(efectiva) || efectiva > hoy) {
    return { ok: false, code: "fecha_factura_invalida", message: MENSAJE_FECHA_INVALIDA };
  }
  return { ok: true, fecha: efectiva, cambia: true };
}
