import { eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { fullName } from "@/lib/utils";
import { nombreDeCohorte } from "@/lib/staff-notices";
import {
  decidirBaja,
  planDeCuotasDeBaja,
  type BajaInput,
  type CuotaParaBaja,
} from "@/lib/enrollment-withdraw";
import type { Currency } from "@/lib/db/schema";
import { sincronizarLicenciasDelGrupo } from "@/server/group-licenses";
import { liberarIndividualesDe } from "@/server/licenses";
import { reasignarTitular } from "@/server/venta-empresa";

/**
 * Dar de baja una inscripción (y deshacerlo). No borra nada: marca la
 * inscripción (`withdrawn_*`), corta el acceso (`estadoDeAcceso` lee la baja) y
 * la saca de las listas de cursada. Reglas puras en `src/lib/enrollment-withdraw.ts`.
 *
 * Corre en la transacción del pedido (`requireCapability`): si algo lanza, se
 * revierte todo. Toma `FOR UPDATE` sobre la inscripción y sus módulos antes de
 * decidir, así dos pedidos simultáneos no dan la baja dos veces.
 *
 * Qué se toca y qué NO:
 * - Pagos, facturas, certificados, notas, entregas: NUNCA.
 * - Cuotas: solo con `cancel`, y solo `canceled_at` (como la refinanciación).
 * - Licencias: las del grupo se liberan al sincronizar (una baja no es del
 *   grupo) y las individuales vuelven al stock.
 * - Venta de empresa: si es la titular y hay otras cubiertas activas, la venta
 *   se muda a otra (`reasignarTitular`) ANTES de mirar las cuotas.
 *
 * Reinscribir a la misma persona en el mismo grupo NO crea otra inscripción:
 * el único (contacto, cohorte) sigue ocupado por la baja, y reactivarla
 * conserva sus pagos y notas.
 */

export type BajaResult =
  | {
      ok: true;
      data: {
        withdrawnAt: string;
        modulos: number;
        /** Lo que dejó de deberse con `cancel`, en centésimos. */
        importeAnulado: number;
        /** Lo que sigue siendo deuda, en centésimos. */
        importeQueda: number;
        /** La inscripción que heredó la venta de empresa, si había. */
        nuevaTitularId: string | null;
      };
    }
  | { ok: false; status: 404 | 409 | 422; code: string; message: string };

type Hechos = {
  fila: {
    id: string;
    contactId: string;
    cohortId: string | null;
    parentEnrollmentId: string | null;
    withdrawnAt: Date | null;
    withdrawnDebt: "cancelled" | "kept" | null;
    billingEnrollmentId: string | null;
  };
  hijas: string[];
};

/** La inscripción y sus módulos, con las filas bloqueadas. `null` si no es de la organización. */
async function leerYBloquear(
  organizationId: string,
  enrollmentId: string,
  bloquear = true
): Promise<Hechos | null> {
  const db = getDb();
  const consultaFila = db
    .select({
      id: schema.enrollment.id,
      contactId: schema.enrollment.contactId,
      cohortId: schema.enrollment.cohortId,
      parentEnrollmentId: schema.enrollment.parentEnrollmentId,
      withdrawnAt: schema.enrollment.withdrawnAt,
      withdrawnDebt: schema.enrollment.withdrawnDebt,
      billingEnrollmentId: schema.enrollment.billingEnrollmentId,
    })
    .from(schema.enrollment)
    .where(
      scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId))
    )
    .limit(1);
  const [fila] = bloquear ? await consultaFila.for("update") : await consultaFila;
  if (!fila) return null;
  const consultaHijas = db
    .select({ id: schema.enrollment.id })
    .from(schema.enrollment)
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.parentEnrollmentId, enrollmentId)
      )
    );
  const hijas = bloquear ? await consultaHijas.for("update") : await consultaHijas;
  return { fila, hijas: hijas.map((h) => h.id) };
}

/** Las cuotas de la inscripción y sus módulos, con lo pagado (sin anulados) por cuota. */
async function leerCuotas(organizationId: string, ids: string[]): Promise<CuotaParaBaja[]> {
  const db = getDb();
  const cuotasRows = await db
    .select({
      id: schema.installment.id,
      enrollmentId: schema.installment.enrollmentId,
      amount: schema.installment.amount,
      canceledAt: schema.installment.canceledAt,
    })
    .from(schema.installment)
    .where(scoped(schema.installment.organizationId, organizationId, inArray(schema.installment.enrollmentId, ids)));
  const pagosRows = await db
    .select({ installmentId: schema.payment.installmentId, total: sql<string>`sum(${schema.payment.amount})` })
    .from(schema.payment)
    .where(
      scoped(
        schema.payment.organizationId,
        organizationId,
        inArray(schema.payment.enrollmentId, ids),
        isNull(schema.payment.voidedAt),
        isNotNull(schema.payment.installmentId)
      )
    )
    .groupBy(schema.payment.installmentId);
  const pagadoPorCuota = new Map(pagosRows.map((p) => [p.installmentId, Number(p.total)] as const));
  return cuotasRows.map((c) => ({
    id: c.id,
    amount: c.amount,
    paid: pagadoPorCuota.get(c.id) ?? 0,
    canceledAt: c.canceledAt,
  }));
}

/** Lo que `decidirBaja` necesita saber de la inscripción y de su grupo. */
async function decidir(organizationId: string, hechos: Hechos) {
  const db = getDb();
  const { fila, hijas } = hechos;
  const [contacto] = await db
    .select({ firstName: schema.contact.firstName, lastName: schema.contact.lastName })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, fila.contactId)))
    .limit(1);
  let grupo = "";
  if (fila.cohortId) {
    const [c] = await db
      .select({ name: schema.cohort.name, course: schema.course.name })
      .from(schema.cohort)
      .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
      .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, fila.cohortId)))
      .limit(1);
    if (c) grupo = nombreDeCohorte(c.course, c.name);
  }
  const [talleres] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.workshopRegistration)
    .where(
      scoped(
        schema.workshopRegistration.organizationId,
        organizationId,
        eq(schema.workshopRegistration.enrollmentId, fila.id)
      )
    );
  return decidirBaja({
    contacto: contacto ? fullName(contacto) : "La persona",
    grupo,
    tieneGrupo: fila.cohortId !== null,
    esHija: fila.parentEnrollmentId !== null,
    esTaller: (talleres?.n ?? 0) > 0,
    yaDeBaja: fila.withdrawnAt !== null,
    modulos: hijas.length,
  });
}

export async function darDeBajaInscripcion(
  organizationId: string,
  enrollmentId: string,
  input: BajaInput,
  userId: string
): Promise<BajaResult> {
  const db = getDb();
  const hechos = await leerYBloquear(organizationId, enrollmentId);
  if (!hechos) {
    return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  }
  const { fila, hijas } = hechos;
  const ids = [fila.id, ...hijas];

  const decision = await decidir(organizationId, hechos);
  if (!decision.ok) {
    return { ok: false, status: decision.status, code: decision.code, message: decision.motivo };
  }

  // Venta de empresa: la TITULAR que se va deja la venta (monto, cuotas y
  // pagos) a otra cubierta activa. Se hace antes de leer las cuotas: así lo
  // que se anula (o no) es solo lo que sigue siendo de esta inscripción.
  let nuevaTitularId: string | null = null;
  if (fila.billingEnrollmentId === null) {
    const cubiertas = await db
      .select({ id: schema.enrollment.id })
      .from(schema.enrollment)
      .where(
        scoped(
          schema.enrollment.organizationId,
          organizationId,
          eq(schema.enrollment.billingEnrollmentId, fila.id),
          isNull(schema.enrollment.withdrawnAt)
        )
      );
    if (cubiertas.length > 0) nuevaTitularId = await reasignarTitular(organizationId, fila.id);
  }

  const cuotas = await leerCuotas(organizationId, ids);
  const plan = planDeCuotasDeBaja(cuotas, input.pendingInstallments);

  // Un solo instante para la baja y para las cuotas que anula: es lo que le
  // permite a la reactivación reponer SOLO las suyas y no las de una refinanciación.
  const ahora = new Date();
  if (plan.cancelar.length > 0) {
    await db
      .update(schema.installment)
      .set({ canceledAt: ahora, updatedAt: ahora })
      .where(
        scoped(
          schema.installment.organizationId,
          organizationId,
          inArray(schema.installment.id, plan.cancelar),
          isNull(schema.installment.canceledAt)
        )
      );
  }

  await db
    .update(schema.enrollment)
    .set({
      withdrawnAt: ahora,
      withdrawnBy: userId,
      withdrawnReason: input.reason,
      withdrawnDebt: input.pendingInstallments === "cancel" ? "cancelled" : "kept",
      updatedAt: ahora,
    })
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        inArray(schema.enrollment.id, ids),
        isNull(schema.enrollment.withdrawnAt)
      )
    );

  // Las licencias individuales vuelven al stock; las del grupo las libera el
  // sincronizador (una baja ya no es del grupo).
  await liberarIndividualesDe(organizationId, ids);
  await sincronizarLicenciasDelGrupo(organizationId, ids);

  return {
    ok: true,
    data: {
      withdrawnAt: ahora.toISOString(),
      modulos: hijas.length,
      importeAnulado: plan.importeAnulado,
      importeQueda: plan.importeQueda,
      nuevaTitularId,
    },
  };
}

export type VistaPreviaDeBaja =
  | {
      ok: true;
      motivo: string;
      modulos: number;
      currency: Currency;
      /** Lo que falta cobrar de las cuotas vigentes, en centésimos (lo que `cancel` anularía). */
      pendiente: number;
      /** Venta sin cuotas: lo pactado menos lo pagado, para avisar que `cancel` la da por saldada. */
      ventaSinPlan: number;
    }
  | { ok: false; status: 404 | 409 | 422; code: string; message: string };

/** Qué pasaría al dar de baja: para que el diálogo diga cuánto está en juego ANTES de confirmar. */
export async function vistaPreviaDeBaja(
  organizationId: string,
  enrollmentId: string
): Promise<VistaPreviaDeBaja> {
  const hechos = await leerYBloquear(organizationId, enrollmentId, false);
  if (!hechos) return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  const decision = await decidir(organizationId, hechos);
  if (!decision.ok) {
    return { ok: false, status: decision.status, code: decision.code, message: decision.motivo };
  }
  const ids = [hechos.fila.id, ...hechos.hijas];
  const cuotas = await leerCuotas(organizationId, ids);
  const pendiente = planDeCuotasDeBaja(cuotas, "cancel").importeAnulado;

  const [venta] = await getDb()
    .select({ amount: schema.enrollment.amount, currency: schema.enrollment.currency })
    .from(schema.enrollment)
    .where(
      scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId))
    )
    .limit(1);
  let ventaSinPlan = 0;
  if (venta?.amount && cuotas.filter((c) => !c.canceledAt).length === 0 && hechos.fila.billingEnrollmentId === null) {
    const [pagado] = await getDb()
      .select({ total: sql<string>`coalesce(sum(${schema.payment.amount}), 0)` })
      .from(schema.payment)
      .where(
        scoped(
          schema.payment.organizationId,
          organizationId,
          inArray(schema.payment.enrollmentId, ids),
          isNull(schema.payment.voidedAt)
        )
      );
    ventaSinPlan = Math.max(0, venta.amount - Number(pagado?.total ?? 0));
  }
  return {
    ok: true,
    motivo: decision.motivo,
    modulos: hechos.hijas.length,
    currency: venta?.currency ?? "UYU",
    pendiente,
    ventaSinPlan,
  };
}

export type ReactivacionResult =
  | { ok: true; data: { cuotasRepuestas: number } }
  | { ok: false; status: 404 | 409; code: string; message: string };

/** Las cuotas anuladas por la baja llevan su misma marca de tiempo (± este margen). */
const MARGEN_MS = 1000;

/**
 * Deshace la baja: la inscripción vuelve a ser vigente (y sus módulos) y, si las
 * cuotas se habían anulado, se reponen las que anuló ESA baja. Los pagos
 * nunca se tocaron. Las licencias del grupo se vuelven a dar al sincronizar
 * (sin stock, queda el faltante visible: nunca bloquea).
 */
export async function reactivarInscripcion(
  organizationId: string,
  enrollmentId: string,
  _userId: string
): Promise<ReactivacionResult> {
  const db = getDb();
  const hechos = await leerYBloquear(organizationId, enrollmentId);
  if (!hechos) {
    return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  }
  const { fila, hijas } = hechos;
  if (fila.withdrawnAt === null) {
    return {
      ok: false,
      status: 409,
      code: "no_esta_de_baja",
      message: "Esta inscripción no está dada de baja.",
    };
  }
  const ids = [fila.id, ...hijas];
  const baja = fila.withdrawnAt;

  let repuestas = 0;
  if (fila.withdrawnDebt === "cancelled") {
    const anuladas = await db
      .select({ id: schema.installment.id, canceledAt: schema.installment.canceledAt })
      .from(schema.installment)
      .where(
        scoped(
          schema.installment.organizationId,
          organizationId,
          inArray(schema.installment.enrollmentId, ids),
          isNotNull(schema.installment.canceledAt)
        )
      );
    const deLaBaja = anuladas
      .filter((c) => c.canceledAt && Math.abs(c.canceledAt.getTime() - baja.getTime()) <= MARGEN_MS)
      .map((c) => c.id);
    if (deLaBaja.length > 0) {
      await db
        .update(schema.installment)
        .set({ canceledAt: null, updatedAt: new Date() })
        .where(
          scoped(schema.installment.organizationId, organizationId, inArray(schema.installment.id, deLaBaja))
        );
      repuestas = deLaBaja.length;
    }
  }

  await db
    .update(schema.enrollment)
    .set({
      withdrawnAt: null,
      withdrawnBy: null,
      withdrawnReason: null,
      withdrawnDebt: null,
      updatedAt: new Date(),
    })
    .where(scoped(schema.enrollment.organizationId, organizationId, inArray(schema.enrollment.id, ids)));

  await sincronizarLicenciasDelGrupo(organizationId, ids);

  return { ok: true, data: { cuotasRepuestas: repuestas } };
}
