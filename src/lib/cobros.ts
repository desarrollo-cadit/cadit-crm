import type { Currency } from "@/lib/db/schema";
import { coincideConBusqueda } from "@/lib/contact-search";
import type { FilaFacturacion } from "@/lib/facturacion";

/**
 * 2026-12-03 — COBROS: saber quién pagó de verdad.
 *
 * Facturar es el documento fiscal; cobrar es que la plata entró. El modelo ya los
 * separa (el número de factura vive en la inscripción, los pagos en `payment`),
 * pero la pantalla los mezclaba: el cobro estaba adentro de la fila de
 * Facturación. Esta es la vista propia: UNA fila por venta, con lo pactado, lo
 * cobrado, el saldo, el estado, el próximo vencimiento y el último cobro.
 *
 * Reglas puras: la lectura vive en `src/server/cobros.ts`. No se inventa otro
 * criterio de «cobrado»: se usa el `ResumenDeCobro` de Facturación (pactado −
 * pagado), el mismo que ya muestra y que usa Morosidad.
 */

export type EstadoDeCobro = "pendiente" | "parcial" | "vencida" | "pagada";
export type FiltroDeEstado = "todos" | "con_saldo" | EstadoDeCobro;

export type FilaDeCobro = {
  /** La inscripción que lleva el cobro: la titular en una venta de empresa. */
  ventaId: string;
  cohortId: string;
  /** La empresa (venta de empresa) o el alumno: quien tiene que pagar. */
  quien: string;
  esEmpresa: boolean;
  /** Cuántos alumnos cubre la venta (1 si es de una persona). */
  alumnos: number;
  /** Con su empresa, si la persona la tiene pero la venta es suya. */
  empresa: string | null;
  curso: string;
  cohorte: string | null;
  currency: Currency;
  /** Todo en centésimos. */
  pactado: number;
  pagado: number;
  saldo: number;
  estado: EstadoDeCobro;
  cuotas: { total: number; pagadas: number; vencidas: number };
  /** `AAAA-MM-DD` de la próxima cuota con saldo; `null` si no hay plan o está todo al día. */
  proximoVencimiento: string | null;
  ultimoCobro: {
    fecha: string;
    medio: string;
    banco: string | null;
    /** 2026-12-18 — Lo que entró si se pagó en otra moneda (lo acreditado va en la venta). */
    recibido?: { currency: string; amount: number } | null;
  } | null;
  /** Tiene número de factura: decide en qué pestaña de Facturación se abre la venta. */
  facturada: boolean;
};

/**
 * El estado de cobro de una venta. Con saldo cero está pagada (aunque se haya
 * pagado de más); con una cuota vencida y saldo, vencida; con algo pagado,
 * parcial; si no, pendiente.
 */
export function estadoDeCobro(c: { pactado: number; pagado: number; saldo: number; cuotasVencidas: number }): EstadoDeCobro {
  if (c.pactado > 0 && c.saldo <= 0) return "pagada";
  if (c.cuotasVencidas > 0) return "vencida";
  if (c.pagado > 0) return "parcial";
  return "pendiente";
}

/**
 * Una fila por VENTA a partir de las filas de Facturación (de las dos pestañas).
 * La venta de una empresa llega en una fila por alumno que apuntan a la misma
 * titular: acá es UNA, a nombre de la empresa. Lo que no tiene monto (o es 0) no
 * tiene nada que cobrar y no figura.
 */
export function armarFilasDeCobro(filas: readonly FilaFacturacion[]): FilaDeCobro[] {
  const porVenta = new Map<string, { filas: FilaFacturacion[] }>();
  for (const f of filas) {
    const clave = f.venta?.titularId ?? f.enrollmentId;
    const g = porVenta.get(clave);
    if (g) g.filas.push(f);
    else porVenta.set(clave, { filas: [f] });
  }

  const out: FilaDeCobro[] = [];
  for (const [ventaId, { filas: miembros }] of porVenta) {
    const representante = miembros.find((m) => m.venta?.esTitular) ?? miembros[0]!;
    const venta = representante.venta;
    const pactado = venta ? venta.amount : representante.amount;
    if (pactado === null || pactado <= 0) continue;
    const cobro = venta ? venta.cobro : representante.cobro;
    const saldo = cobro.saldo ?? Math.max(0, pactado - cobro.pagado);
    out.push({
      ventaId,
      cohortId: representante.cohortId,
      quien: venta && representante.empresa ? representante.empresa.razonSocial : representante.alumno,
      esEmpresa: venta !== null && representante.empresa !== null,
      alumnos: venta ? miembros.length : 1,
      empresa: venta ? null : (representante.empresa?.razonSocial ?? null),
      curso: representante.curso,
      cohorte: representante.cohorte,
      currency: venta ? venta.currency : representante.currency,
      pactado,
      pagado: cobro.pagado,
      saldo,
      estado: estadoDeCobro({ pactado, pagado: cobro.pagado, saldo, cuotasVencidas: cobro.cuotasVencidas }),
      cuotas: { total: cobro.cuotas, pagadas: cobro.cuotasPagadas, vencidas: cobro.cuotasVencidas },
      proximoVencimiento: null,
      ultimoCobro: null,
      // En una venta de empresa la factura es de la empresa: alcanza con que la tenga la titular.
      facturada: (representante.invoiceNumber ?? "").trim() !== "",
    });
  }
  return out;
}

/** `medio`: el del ÚLTIMO cobro de la venta (vacío o ausente = todos). */
export type FiltrosDeCobros = { busqueda: string; estado: FiltroDeEstado; cohortId: string; medio?: string };

export function filtrarCobros(filas: readonly FilaDeCobro[], f: FiltrosDeCobros): FilaDeCobro[] {
  return filas.filter((x) => {
    if (f.cohortId && x.cohortId !== f.cohortId) return false;
    if (f.medio && x.ultimoCobro?.medio !== f.medio) return false;
    if (f.estado === "con_saldo" && x.estado === "pagada") return false;
    if (f.estado !== "todos" && f.estado !== "con_saldo" && x.estado !== f.estado) return false;
    return coincideConBusqueda(f.busqueda, {
      texto: [x.quien, x.empresa ?? "", x.curso, x.cohorte ?? ""],
      telefono: null,
    });
  });
}

/** Los totales por moneda, nunca mezcladas. */
export function totalesDeCobros(filas: readonly FilaDeCobro[]) {
  const por = new Map<Currency, { currency: Currency; pactado: number; pagado: number; saldo: number; ventas: number }>();
  for (const f of filas) {
    const t = por.get(f.currency) ?? { currency: f.currency, pactado: 0, pagado: 0, saldo: 0, ventas: 0 };
    t.pactado += f.pactado;
    t.pagado += f.pagado;
    t.saldo += f.saldo;
    t.ventas += 1;
    por.set(f.currency, t);
  }
  return [...por.values()];
}

const PESO_DE_ESTADO: Record<EstadoDeCobro, number> = { vencida: 0, parcial: 1, pendiente: 1, pagada: 2 };

/**
 * Lo que hay que mirar primero: lo vencido; después, lo que vence más pronto (lo
 * que no tiene fecha, al final de los pendientes); lo ya pagado, al final.
 */
export function ordenarCobros(filas: readonly FilaDeCobro[]): FilaDeCobro[] {
  return [...filas].sort((a, b) => {
    const p = PESO_DE_ESTADO[a.estado] - PESO_DE_ESTADO[b.estado];
    if (p !== 0) return p;
    const va = a.proximoVencimiento ?? "9999-12-31";
    const vb = b.proximoVencimiento ?? "9999-12-31";
    return va.localeCompare(vb) || a.quien.localeCompare(b.quien);
  });
}

/**
 * Cómo se reparte un COBRO TOTAL: el saldo cierra las cuotas que faltan, de la
 * más próxima a la última, y lo que sobre (o todo, si no hay plan) queda a cuenta.
 *
 * No alcanza con un único pago «a cuenta» por el total: un pago a cuenta NO baja
 * el saldo de ninguna cuota, así que el plan seguiría mostrando cuotas pendientes
 * —y vencidas en Morosidad, y como «pago por vencer» en Para resolver— aunque la
 * venta ya esté cobrada. La suma de lo repartido es exactamente el saldo.
 */
export function repartirCobroTotal(
  saldo: number,
  cuotas: readonly { id: string; number: number; balance: number }[]
): { installmentId: string | null; amount: number }[] {
  if (saldo <= 0) return [];
  const partes: { installmentId: string | null; amount: number }[] = [];
  let resto = saldo;
  for (const c of [...cuotas].sort((a, b) => a.number - b.number)) {
    if (resto <= 0) break;
    if (c.balance <= 0) continue;
    const toma = Math.min(c.balance, resto);
    partes.push({ installmentId: c.id, amount: toma });
    resto -= toma;
  }
  if (resto > 0) partes.push({ installmentId: null, amount: resto });
  return partes;
}

export type EvaluacionDeCobro =
  | { ok: true; monto: number; parcial: boolean; queda: number }
  | { ok: false; code: "invalid_amount" | "monto_mayor_al_saldo"; message: string };

/**
 * ¿Qué se cobra? Sin monto (o igual al saldo) es el cobro TOTAL; con un monto
 * menor es un cobro PARCIAL y queda el resto. Todo en centésimos enteros: un
 * monto con fracción, cero, negativo o no finito no es un cobro, y uno mayor al
 * saldo dejaría la venta con saldo negativo.
 */
export function evaluarMontoDeCobro(saldo: number, amount: number | null | undefined): EvaluacionDeCobro {
  const monto = amount ?? saldo;
  if (!Number.isSafeInteger(monto) || monto <= 0) {
    return { ok: false, code: "invalid_amount", message: "El monto debe ser mayor a cero." };
  }
  if (monto > saldo) {
    return { ok: false, code: "monto_mayor_al_saldo", message: "El monto es mayor al saldo de la venta." };
  }
  return { ok: true, monto, parcial: monto < saldo, queda: saldo - monto };
}
