import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { MedioDePago } from "@/lib/medios-de-pago";
import {
  armarFilasDeCobro,
  ordenarCobros,
  repartirCobroTotal,
  type FilaDeCobro,
} from "@/lib/cobros";
import { MENSAJE_CUBIERTA, estaCubierta } from "@/lib/venta-empresa";
import {
  listInstallments,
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
  const ultimo = new Map<string, FilaDeCobro["ultimoCobro"] & { _paidAt: Date }>();
  for (const x of pagos) {
    const previo = ultimo.get(x.enrollmentId);
    if (!previo || x.paidAt > previo._paidAt) {
      ultimo.set(x.enrollmentId, { fecha: dia(x.paidAt), medio: x.method, banco: x.bank, _paidAt: x.paidAt });
    }
  }

  return ordenarCobros(
    filas.map((f) => {
      const u = ultimo.get(f.ventaId);
      return {
        ...f,
        // Una venta ya pagada no tiene "próximo": no se le muestra un vencimiento viejo.
        proximoVencimiento: f.estado === "pagada" ? null : (proximo.get(f.ventaId) ?? null),
        ultimoCobro: u ? { fecha: u.fecha, medio: u.medio, banco: u.banco } : null,
      };
    })
  );
}

export type CobroTotalInput = {
  paidAt: Date;
  method: MedioDePago;
  receiptNumber?: string | null;
  bank?: string | null;
  notes?: string | null;
  /** Una clave por intento: un doble clic no cobra dos veces (cada pago deriva la suya). */
  idempotencyKey?: string | null;
  recordedBy?: string | null;
};

/**
 * Registra el COBRO TOTAL de una venta: el saldo completo (pactado − pagado), de
 * una vez. Con plan de cuotas, un pago por cada cuota que falta (de la más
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

  const pagos = await db
    .select({ amount: schema.payment.amount })
    .from(schema.payment)
    .where(and(eq(schema.payment.enrollmentId, enrollmentId), isNull(schema.payment.voidedAt), eq(schema.payment.organizationId, organizationId)));
  const pagado = pagos.reduce((s, x) => s + x.amount, 0);
  const saldo = Math.max(0, venta.amount - pagado);
  if (saldo === 0) {
    return { ok: false, status: 409, code: "ya_cobrada", message: "Esta venta ya está cobrada por completo." };
  }

  const cuotas = (await listInstallments(organizationId, enrollmentId)).filter((c) => !c.canceledAt);
  const partes = repartirCobroTotal(saldo, cuotas.map((c) => ({ id: c.id, number: c.number, balance: c.balance })));

  const creados: PaymentDto[] = [];
  for (const [n, parte] of partes.entries()) {
    const r = await recordPayment(organizationId, enrollmentId, {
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
