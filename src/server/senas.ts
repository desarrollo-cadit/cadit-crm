import { desc, eq, isNull, sum } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import type { MedioDePago } from "@/lib/medios-de-pago";
import { hoyEnZona } from "@/lib/recordatorios";
import {
  estadoDeSena,
  fechaDeSenaValida,
  reglaDeAplicarSena,
  type SenaDto,
  type SenaInput,
} from "@/lib/senas";
import { recordPayment } from "@/server/billing";
import { organizationTimezone } from "@/server/finanzas-periodo";

/**
 * Señas de clientes. Quién puede leer o escribir lo decide la ruta
 * (`cobranza.ver` / `cobranza.registrar` / `cobranza.editar`).
 *
 * Aplicar una seña NO inventa otro cobro: registra un pago de la venta por
 * `recordPayment` (la única puerta de los pagos), con la fecha en que la plata
 * entró de verdad, y lo deja ligado a la seña. Si el pago se rechaza, no se toca
 * la seña; si algo falla después de escribir, se LANZA para que la transacción
 * del pedido revierta.
 */

type Fallo = { ok: false; status: number; code: string; message: string };

const diaDeFecha = (d: Date) => d.toISOString().slice(0, 10);

function aDto(
  s: typeof schema.customerDeposit.$inferSelect,
  contactName: string
): SenaDto {
  return {
    id: s.id,
    contactId: s.contactId,
    contactName,
    concept: s.concept,
    amount: s.amount,
    currency: s.currency,
    paidOn: diaDeFecha(s.paidAt),
    method: s.method,
    bank: s.bank,
    notes: s.notes,
    estado: estadoDeSena(s),
    appliedEnrollmentId: s.appliedEnrollmentId,
    appliedAt: s.appliedAt?.toISOString() ?? null,
    refundedAt: s.refundedAt?.toISOString() ?? null,
    refundNote: s.refundNote,
    createdAt: s.createdAt.toISOString(),
  };
}

const nombre = (first: string | null, last: string | null) => [first, last].filter(Boolean).join(" ").trim() || "Sin nombre";

export async function listarSenas(organizationId: string, opts: { contactId?: string } = {}): Promise<SenaDto[]> {
  const d = schema.customerDeposit;
  const filas = await getDb()
    .select({ d, firstName: schema.contact.firstName, lastName: schema.contact.lastName })
    .from(d)
    .innerJoin(schema.contact, eq(d.contactId, schema.contact.id))
    .where(scoped(d.organizationId, organizationId, opts.contactId ? eq(d.contactId, opts.contactId) : undefined))
    .orderBy(desc(d.paidAt), desc(d.createdAt));
  return filas.map((f) => aDto(f.d, nombre(f.firstName, f.lastName)));
}

export async function crearSena(
  organizationId: string,
  input: SenaInput,
  actorId: string
): Promise<{ ok: true; sena: SenaDto } | Fallo> {
  const db = getDb();
  const [contacto] = await db
    .select({ id: schema.contact.id, firstName: schema.contact.firstName, lastName: schema.contact.lastName })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, input.contactId)))
    .limit(1);
  if (!contacto) return { ok: false, status: 404, code: "not_found", message: "Contacto no encontrado" };

  const hoy = hoyEnZona(new Date(), await organizationTimezone(organizationId));
  if (!fechaDeSenaValida(input.paidOn, hoy)) {
    return {
      ok: false,
      status: 422,
      code: "fecha_sena_invalida",
      message: "La fecha de la seña no es válida: tiene que ser un día real y no puede estar en el futuro.",
    };
  }

  const [fila] = await db
    .insert(schema.customerDeposit)
    .values({
      id: newId("customerDeposit"),
      organizationId,
      contactId: input.contactId,
      concept: input.concept?.trim() || null,
      amount: input.amount,
      currency: input.currency,
      paidAt: new Date(`${input.paidOn}T12:00:00Z`),
      method: input.method,
      bank: input.bank?.trim() || null,
      notes: input.notes?.trim() || null,
      createdBy: actorId,
    })
    .returning();
  if (!fila) throw new Error("seña: no se pudo guardar");
  return { ok: true, sena: aDto(fila, nombre(contacto.firstName, contacto.lastName)) };
}

export async function aplicarSena(
  organizationId: string,
  senaId: string,
  enrollmentId: string,
  actorId: string
): Promise<{ ok: true; sena: SenaDto } | Fallo> {
  const db = getDb();
  const d = schema.customerDeposit;
  const [s] = await db
    .select({ d, firstName: schema.contact.firstName, lastName: schema.contact.lastName, companyId: schema.contact.companyId })
    .from(d)
    .innerJoin(schema.contact, eq(d.contactId, schema.contact.id))
    .where(scoped(d.organizationId, organizationId, eq(d.id, senaId)))
    .limit(1);
  if (!s) return { ok: false, status: 404, code: "not_found", message: "Seña no encontrada" };

  const [v] = await db
    .select({
      id: schema.enrollment.id,
      amount: schema.enrollment.amount,
      currency: schema.enrollment.currency,
      contactId: schema.enrollment.contactId,
      companyId: schema.enrollment.companyId,
    })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId)))
    .limit(1);
  if (!v) return { ok: false, status: 404, code: "not_found", message: "Venta no encontrada" };

  const [pagado] = await db
    .select({ total: sum(schema.payment.amount) })
    .from(schema.payment)
    .where(
      scoped(schema.payment.organizationId, organizationId, eq(schema.payment.enrollmentId, enrollmentId), isNull(schema.payment.voidedAt))
    );
  const saldo = Math.max(0, (v.amount ?? 0) - Number(pagado?.total ?? 0));

  const regla = reglaDeAplicarSena({
    estado: estadoDeSena(s.d),
    senaAmount: s.d.amount,
    senaCurrency: s.d.currency,
    senaContactId: s.d.contactId,
    senaCompanyId: s.companyId,
    venta: { amount: v.amount, currency: v.currency, saldo, contactId: v.contactId, companyId: v.companyId },
  });
  if (!regla.ok) return { ok: false, status: 422, code: regla.code, message: regla.message };

  // Se reclama la seña ANTES de cobrar: dos pedidos a la vez no la aplican dos veces.
  const ahora = new Date();
  const [reclamada] = await db
    .update(d)
    .set({ appliedEnrollmentId: enrollmentId, appliedAt: ahora })
    .where(scoped(d.organizationId, organizationId, eq(d.id, senaId), isNull(d.appliedAt), isNull(d.refundedAt)))
    .returning({ id: d.id });
  if (!reclamada) {
    return { ok: false, status: 409, code: "sena_no_disponible", message: "Esta seña ya se aplicó o se devolvió." };
  }

  const pago = await recordPayment(organizationId, enrollmentId, {
    amount: s.d.amount,
    paidAt: s.d.paidAt,
    method: s.d.method as MedioDePago,
    bank: s.d.bank,
    notes: ["Seña", s.d.concept].filter(Boolean).join(": "),
    idempotencyKey: `sena:${senaId}`,
    recordedBy: actorId,
  });
  if (!pago.ok) {
    // La seña quedó reclamada: se LANZA para que la transacción del pedido la revierta.
    throw new Error(`seña ${senaId}: el pago se rechazó (${pago.code})`);
  }

  const [fila] = await db
    .update(d)
    .set({ appliedPaymentId: pago.data.id })
    .where(scoped(d.organizationId, organizationId, eq(d.id, senaId)))
    .returning();
  return { ok: true, sena: aDto(fila ?? { ...s.d, appliedEnrollmentId: enrollmentId, appliedAt: ahora }, nombre(s.firstName, s.lastName)) };
}

export async function devolverSena(
  organizationId: string,
  senaId: string,
  note: string | null | undefined,
  actorId: string
): Promise<{ ok: true; sena: SenaDto } | Fallo> {
  const db = getDb();
  const d = schema.customerDeposit;
  const [fila] = await db
    .update(d)
    .set({ refundedAt: new Date(), refundNote: note?.trim() || null, refundedBy: actorId })
    .where(scoped(d.organizationId, organizationId, eq(d.id, senaId), isNull(d.appliedAt), isNull(d.refundedAt)))
    .returning();
  if (!fila) {
    const [existe] = await db
      .select({ id: d.id })
      .from(d)
      .where(scoped(d.organizationId, organizationId, eq(d.id, senaId)))
      .limit(1);
    return existe
      ? { ok: false, status: 409, code: "sena_no_disponible", message: "Esta seña ya se aplicó o se devolvió." }
      : { ok: false, status: 404, code: "not_found", message: "Seña no encontrada" };
  }
  const [c] = await db
    .select({ firstName: schema.contact.firstName, lastName: schema.contact.lastName })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, fila.contactId)))
    .limit(1);
  return { ok: true, sena: aDto(fila, nombre(c?.firstName ?? null, c?.lastName ?? null)) };
}
