import { eq, inArray, isNull, like } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { validarCobroEnOtraMoneda } from "@/lib/cobro-moneda";
import type { Currency } from "@/lib/db/schema";
import type { MedioDePago } from "@/lib/medios-de-pago";
import {
  armarFilasDeCobro,
  evaluarMontoDeCobro,
  ordenarCobros,
  repartirCobroTotal,
  type FilaDeCobro,
} from "@/lib/cobros";
import { MENSAJE_CUBIERTA, estaCubierta } from "@/lib/venta-empresa";
import {
  listInstallments,
  listPayments,
  recordPayment,
  type BillingResult,
  type PaymentDto,
} from "@/server/billing";
import { listarFacturacion } from "@/server/facturacion";

/**
 * 2026-12-03 — COBROS: la vista de quién pagó de verdad, aparte de Facturación
 * (facturar es el documento; cobrar es que la plata entró).
 *
 * No hay datos nuevos ni otro criterio de «cobrado»: se lee lo mismo que ya
 * existe (cuotas y pagos) por la misma regla de Facturación (`ResumenDeCobro`:
 * pactado − pagado). Lo único que se suma son dos columnas derivadas, el próximo
 * vencimiento y el último cobro, y la acción de cobrar el saldo completo.
 */

/** Un `%` o `_` de la clave no es un comodín. */
const escaparLike = (t: string) => t.replace(/[\\%_]/g, (c) => `\\${c}`);

const dia = (d: Date) => d.toISOString().slice(0, 10);

/** Una fila por venta, ordenada por lo que hay que mirar primero. */
export async function listarCobros(organizationId: string): Promise<FilaDeCobro[]> {
  // Las dos pestañas de Facturación juntas = todas las ventas (con y sin factura).
  const [sinFactura, conFactura] = await Promise.all([
    listarFacturacion(organizationId, "pendientes"),
    listarFacturacion(organizationId, "facturadas"),
  ]);
  const filas = armarFilasDeCobro([...sinFactura, ...conFactura]);
  if (filas.length === 0) return [];

  const ids = filas.map((f) => f.ventaId);
  const db = getDb();
  const i = schema.installment;
  const p = schema.payment;
  const [cuotas, pagos] = await Promise.all([
    db
      .select({ id: i.id, enrollmentId: i.enrollmentId, amount: i.amount, dueDate: i.dueDate })
      .from(i)
      .where(scoped(i.organizationId, organizationId, inArray(i.enrollmentId, ids), isNull(i.canceledAt))),
    db
      .select({
        enrollmentId: p.enrollmentId,
        installmentId: p.installmentId,
        amount: p.amount,
        paidAt: p.paidAt,
        method: p.method,
        bank: p.bank,
        receivedAmount: p.receivedAmount,
        receivedCurrency: p.receivedCurrency,
      })
      .from(p)
      .where(scoped(p.organizationId, organizationId, inArray(p.enrollmentId, ids), isNull(p.voidedAt))),
  ]);

  const pagadoPorCuota = new Map<string, number>();
  for (const x of pagos) {
    if (x.installmentId) pagadoPorCuota.set(x.installmentId, (pagadoPorCuota.get(x.installmentId) ?? 0) + x.amount);
  }
  const proximo = new Map<string, string>();
  for (const c of cuotas) {
    if ((pagadoPorCuota.get(c.id) ?? 0) >= c.amount) continue;
    const d = dia(c.dueDate);
    const actual = proximo.get(c.enrollmentId);
    if (!actual || d < actual) proximo.set(c.enrollmentId, d);
  }
  const diasDePago = new Map<string, string[]>();
  for (const x of pagos) {
    const lista = diasDePago.get(x.enrollmentId) ?? [];
    lista.push(dia(x.paidAt));
    diasDePago.set(x.enrollmentId, lista);
  }
  const ultimo = new Map<string, FilaDeCobro["ultimoCobro"] & { _paidAt: Date }>();
  for (const x of pagos) {
    const previo = ultimo.get(x.enrollmentId);
    if (!previo || x.paidAt > previo._paidAt) {
      ultimo.set(x.enrollmentId, {
        fecha: dia(x.paidAt),
        medio: x.method,
        banco: x.bank,
        recibido:
          x.receivedAmount !== null && x.receivedCurrency
            ? { currency: x.receivedCurrency, amount: x.receivedAmount }
            : null,
        _paidAt: x.paidAt,
      });
    }
  }

  return ordenarCobros(
    filas.map((f) => {
      const u = ultimo.get(f.ventaId);
      return {
        ...f,
        fechasDePago: diasDePago.get(f.ventaId) ?? [],
        // Una venta ya pagada no tiene "próximo": no se le muestra un vencimiento viejo.
        proximoVencimiento: f.estado === "pagada" ? null : (proximo.get(f.ventaId) ?? null),
        ultimoCobro: u ? { fecha: u.fecha, medio: u.medio, banco: u.banco, recibido: u.recibido ?? null } : null,
      };
    })
  );
}

export type CobroTotalInput = {
  /**
   * Cuánto se cobra, en centésimos de la moneda de la venta (lo ACREDITADO si se
   * pagó en otra). Omitido o igual al saldo = cobro total; menor = parcial.
   */
  amount?: number | null;
  paidAt: Date;
  method: MedioDePago;
  receiptNumber?: string | null;
  bank?: string | null;
  notes?: string | null;
  /** Una clave por intento: un doble clic no cobra dos veces (cada pago deriva la suya). */
  idempotencyKey?: string | null;
  recordedBy?: string | null;
  /**
   * 2026-12-18 — Se pagó el saldo completo en otra moneda: lo que entró (todo) y
   * la cotización mostrada. Se reparte entre las partes en proporción a lo que
   * acredita cada una; el cobro total siempre «salda», así que la cotización
   * guardada en cada parte es la que resulta de lo recibido.
   */
  foreign?: {
    receivedCurrency: Currency;
    receivedAmount: number;
    fxRate: number;
    fxRateDate: string | null;
    fxSource: string;
    /** «Esto salda la deuda»: solo cuenta en un cobro parcial (el total siempre salda). */
    saldar?: boolean;
  } | null;
};

/**
 * Registra un COBRO de una venta. Sin `amount` (o igual al saldo) es el cobro
 * TOTAL: el saldo completo (pactado − pagado), de una vez. Con `amount` menor al
 * saldo es un cobro PARCIAL: se reparte igual (las cuotas pendientes de la más
 * próxima a la última, la última tocada queda parcial; sin plan, a cuenta) pero
 * solo por ese monto. Con plan de cuotas, un pago por cada cuota que falta (de la más
 * próxima a la última), para que el plan quede cerrado; sin plan, un pago a cuenta
 * por todo el saldo.
 *
 * Reusa `recordPayment` (misma validación de moneda y de cuota, mismo registro).
 * No manda el aviso de «pago registrado» por cada parte: es UN cobro, y lo cargó
 * Administración, que es quien lo recibiría. Si algo falla a mitad de camino
 * LANZA: devolver un error no revierte la transacción del pedido y dejaría la
 * mitad de las cuotas cobradas.
 */
export async function registrarCobroTotal(
  organizationId: string,
  enrollmentId: string,
  input: CobroTotalInput
): Promise<BillingResult<{ pagos: PaymentDto[]; cobrado: number }>> {
  const db = getDb();
  const [venta] = await db
    .select({
      amount: schema.enrollment.amount,
      currency: schema.enrollment.currency,
      billingEnrollmentId: schema.enrollment.billingEnrollmentId,
    })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId)))
    .limit(1);
  if (!venta) return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  if (estaCubierta(venta)) return { ok: false, status: 422, code: "cubierta_por_empresa", message: MENSAJE_CUBIERTA };
  if (venta.amount === null || venta.amount <= 0) {
    return { ok: false, status: 422, code: "no_amount", message: "La venta no tiene monto cargado: no hay nada que cobrar." };
  }

  // Reintento con la misma clave (doble clic, red que se cortó): se devuelve lo ya
  // registrado. Recalcular el reparto con el saldo nuevo podría cobrar otra cuota.
  if (input.idempotencyKey) {
    const previos = await db
      .select({ id: schema.payment.id })
      .from(schema.payment)
      .where(
        scoped(
          schema.payment.organizationId,
          organizationId,
          eq(schema.payment.enrollmentId, enrollmentId),
          like(schema.payment.idempotencyKey, `${escaparLike(input.idempotencyKey)}:%`)
        )
      );
    if (previos.length > 0) {
      const ids = new Set(previos.map((x) => x.id));
      const creados = (await listPayments(organizationId, enrollmentId)).filter((x) => ids.has(x.id));
      return { ok: true, data: { pagos: creados, cobrado: creados.reduce((t, x) => t + x.amount, 0) } };
    }
  }

  const pagos = await db
    .select({ amount: schema.payment.amount })
    .from(schema.payment)
    .where(
      scoped(
        schema.payment.organizationId,
        organizationId,
        eq(schema.payment.enrollmentId, enrollmentId),
        isNull(schema.payment.voidedAt)
      )
    );
  const pagado = pagos.reduce((s, x) => s + x.amount, 0);
  const saldo = Math.max(0, venta.amount - pagado);
  if (saldo === 0) {
    return { ok: false, status: 409, code: "ya_cobrada", message: "Esta venta ya está cobrada por completo." };
  }

  const cobro = evaluarMontoDeCobro(saldo, input.amount);
  if (!cobro.ok) return { ok: false, status: 422, code: cobro.code, message: cobro.message };
  const monto = cobro.monto;

  // Se valida ANTES de escribir la primera parte: un error acá no deja nada a medias.
  if (input.foreign) {
    const error = validarCobroEnOtraMoneda({ amount: monto, currency: venta.currency }, input.foreign, {
      // El total siempre salda; el parcial, solo si la persona lo marcó.
      saldar: !cobro.parcial || input.foreign.saldar === true,
    });
    if (error) return { ok: false, status: 422, code: error.code, message: error.message };
  }

  const cuotas = (await listInstallments(organizationId, enrollmentId)).filter((c) => !c.canceledAt);
  const partes = repartirCobroTotal(monto, cuotas.map((c) => ({ id: c.id, number: c.number, balance: c.balance })));

  const creados: PaymentDto[] = [];
  let recibidoRestante = input.foreign?.receivedAmount ?? 0;
  for (const [n, parte] of partes.entries()) {
    const esUltima = n === partes.length - 1;
    const recibidoDeLaParte = input.foreign
      ? esUltima
        ? recibidoRestante
        : Math.round((input.foreign.receivedAmount * parte.amount) / monto)
      : 0;
    recibidoRestante -= recibidoDeLaParte;
    const r = await recordPayment(organizationId, enrollmentId, {
      foreign:
        input.foreign && recibidoDeLaParte > 0
          ? { ...input.foreign, receivedAmount: recibidoDeLaParte, saldar: true }
          : null,
      installmentId: parte.installmentId,
      amount: parte.amount,
      paidAt: input.paidAt,
      method: input.method,
      receiptNumber: input.receiptNumber ?? null,
      bank: input.bank ?? null,
      notes: input.notes ?? null,
      idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:${n}` : null,
      recordedBy: input.recordedBy ?? null,
      avisoInterno: false,
    });
    if (!r.ok) throw new Error(`cobro total: no se pudo registrar una parte (${r.code})`);
    creados.push(r.data);
  }
  return { ok: true, data: { pagos: creados, cobrado: creados.reduce((s, x) => s + x.amount, 0) } };
}
