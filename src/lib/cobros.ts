import type { Currency } from "@/lib/db/schema";
import { coincideConBusqueda } from "@/lib/contact-search";
import { csvField } from "@/lib/csv";
import { minorToCsv } from "@/lib/money";
import { etiquetaDeMedio } from "@/lib/medios-de-pago";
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
/** `a_cuenta`: ya entró plata pero la venta todavía tiene saldo (cualquier estado con algo cobrado y algo por cobrar). */
export type FiltroDeEstado = "todos" | "con_saldo" | "a_cuenta" | EstadoDeCobro;
export type FiltroDeFactura = "todas" | "con" | "sin";

export type FilaDeCobro = {
  /** La inscripción que lleva el cobro: la titular en una venta de empresa. */
  ventaId: string;
  /** La persona de la inscripción que lleva el cobro (para aplicarle una seña). */
  contactId: string;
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
  /** Día real de emisión de la factura (`AAAA-MM-DD`); `null` = sin factura o «Sin fecha». */
  fechaFactura: string | null;
  /** Los días (`AAAA-MM-DD`) en que entró cada cobro no anulado, para filtrar por fecha de pago. */
  fechasDePago: string[];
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
      contactId: representante.contactId,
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
      fechaFactura: representante.fechaFactura,
      fechasDePago: [],
    });
  }
  return out;
}

/** `medio`: el del ÚLTIMO cobro de la venta (vacío o ausente = todos). */
export type FiltrosDeCobros = {
  busqueda: string;
  estado: FiltroDeEstado;
  cohortId: string;
  medio?: string;
  /** Con o sin número de factura. */
  factura?: FiltroDeFactura;
  /** Rango de la fecha de factura (`AAAA-MM-DD`, inclusive). Las ventas sin fecha quedan fuera si hay rango. */
  facturaDesde?: string;
  facturaHasta?: string;
  /** Rango de la fecha de pago: alcanza con UN cobro dentro del rango. */
  pagoDesde?: string;
  pagoHasta?: string;
};

export function filtrarCobros(filas: readonly FilaDeCobro[], f: FiltrosDeCobros): FilaDeCobro[] {
  return filas.filter((x) => {
    if (f.cohortId && x.cohortId !== f.cohortId) return false;
    if (f.medio && x.ultimoCobro?.medio !== f.medio) return false;
    if (f.factura === "con" && !x.facturada) return false;
    if (f.factura === "sin" && x.facturada) return false;
    if (f.facturaDesde && !(x.fechaFactura && x.fechaFactura >= f.facturaDesde)) return false;
    if (f.facturaHasta && !(x.fechaFactura && x.fechaFactura <= f.facturaHasta)) return false;
    if ((f.pagoDesde || f.pagoHasta) && !x.fechasDePago.some((d) => (!f.pagoDesde || d >= f.pagoDesde) && (!f.pagoHasta || d <= f.pagoHasta))) return false;
    if (f.estado === "con_saldo" && x.estado === "pagada") return false;
    if (f.estado === "a_cuenta" && !esACuenta(x)) return false;
    if (f.estado !== "todos" && f.estado !== "con_saldo" && f.estado !== "a_cuenta" && x.estado !== f.estado) return false;
    return coincideConBusqueda(f.busqueda, {
      texto: [x.quien, x.empresa ?? "", x.curso, x.cohorte ?? ""],
      telefono: null,
    });
  });
}

/** «A cuenta»: ya se cobró algo, pero queda saldo. */
export function esACuenta(f: Pick<FilaDeCobro, "pagado" | "saldo">): boolean {
  return f.pagado > 0 && f.saldo > 0;
}

export type ClaveDeOrden = "defecto" | "mes_de_cobro" | "monto";
export type SentidoDeOrden = "asc" | "desc";

/**
 * Orden elegido por la persona. «Mes de cobro» = el mes del ÚLTIMO cobro (las
 * ventas sin cobros quedan siempre al final, en cualquier sentido); «monto» = lo
 * pactado. El desempate es el orden de siempre, así que el resultado es estable.
 */
export function ordenarPorClave(
  filas: readonly FilaDeCobro[],
  clave: ClaveDeOrden,
  sentido: SentidoDeOrden
): FilaDeCobro[] {
  if (clave === "defecto") return [...filas];
  const signo = sentido === "asc" ? 1 : -1;
  return [...filas].sort((a, b) => {
    if (clave === "mes_de_cobro") {
      const ma = a.ultimoCobro?.fecha.slice(0, 7) ?? null;
      const mb = b.ultimoCobro?.fecha.slice(0, 7) ?? null;
      if (ma === null && mb === null) return 0;
      if (ma === null) return 1;
      if (mb === null) return -1;
      return ma.localeCompare(mb) * signo || (a.ultimoCobro!.fecha.localeCompare(b.ultimoCobro!.fecha)) * signo;
    }
    return (a.pactado - b.pactado) * signo;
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

const ESTADO_EN_CSV: Record<EstadoDeCobro, string> = {
  pagada: "Pagada",
  parcial: "Parcial",
  vencida: "Vencida",
  pendiente: "Sin cobrar",
};

/**
 * El CSV de Cobros (lo abre Excel): exactamente las filas que la pantalla muestra
 * con sus filtros. Se arma en el navegador con lo que ya viajó con `cobranza.ver`;
 * montos con decimales (`minorToCsv`), nunca centésimos crudos.
 */
export function cobrosCsv(filas: readonly FilaDeCobro[]): string {
  const encabezado = [
    "Quién paga",
    "Tipo",
    "Empresa",
    "Curso",
    "Grupo",
    "Moneda",
    "Pactado",
    "Cobrado",
    "Saldo",
    "Estado",
    "Cuotas pagadas",
    "Cuotas totales",
    "Cuotas vencidas",
    "Próximo vencimiento",
    "Último cobro",
    "Medio",
    "Banco",
    "Factura",
    "Fecha de factura",
  ];
  const lineas = filas.map((f) =>
    [
      f.quien,
      f.esEmpresa ? "Empresa" : "Particular",
      f.esEmpresa ? f.quien : f.empresa,
      f.curso,
      f.cohorte,
      f.currency,
      minorToCsv(f.pactado, f.currency),
      minorToCsv(f.pagado, f.currency),
      minorToCsv(f.saldo, f.currency),
      ESTADO_EN_CSV[f.estado],
      String(f.cuotas.pagadas),
      String(f.cuotas.total),
      String(f.cuotas.vencidas),
      f.proximoVencimiento,
      f.ultimoCobro?.fecha ?? null,
      f.ultimoCobro ? etiquetaDeMedio(f.ultimoCobro.medio) : null,
      f.ultimoCobro?.banco ?? null,
      f.facturada ? "Con factura" : "Sin factura",
      f.facturada ? (f.fechaFactura ?? "Sin fecha") : null,
    ]
      .map(csvField)
      .join(",")
  );
  return [encabezado.map(csvField).join(","), ...lineas].join("\r\n");
}
