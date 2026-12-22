import { asc, eq, gt, gte, inArray, isNotNull, isNull, lt, sql, sum } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { CURRENCIES, type Currency } from "@/lib/db/schema";
import { etiquetaDeMedio, type MedioDePago } from "@/lib/medios-de-pago";
import { newId } from "@/lib/db/ids";
import { minorFromDb, splitMinor } from "@/lib/money";
import { deudaVigente } from "@/lib/db/enrollment-baja";
import { scoped } from "@/lib/db/tenant";
import {
  FUENTE_MANUAL,
  acreditadoCoincide,
  cotizacionImplicita,
  validarCobroEnOtraMoneda,
} from "@/lib/cobro-moneda";
import { avisarAAdministracion } from "@/server/billing-notices-queue";
import { MENSAJE_CUBIERTA, estaCubierta, vencimientoDeVentaSinPlan } from "@/lib/venta-empresa";

/**
 * 008 — Cobranza: plan de cuotas y registro de pagos.
 *
 * El estado de una cuota NO se persiste (DV-003): se deriva de sus pagos y de
 * la fecha. Persistirlo obliga a un job nocturno que se desincroniza, y una
 * cuota marcada "al día" que en realidad venció es peor que no tener el dato.
 */

export type InstallmentStatus = "pagada" | "parcial" | "vencida" | "pendiente";

export type InstallmentDto = {
  id: string;
  number: number;
  dueDate: string;
  amount: number;
  currency: Currency;
  /** Suma de pagos NO anulados imputados a esta cuota. */
  paid: number;
  balance: number;
  status: InstallmentStatus;
  canceledAt: string | null;
  notes: string | null;
};

/**
 * 2026-12-18 — Lo que ENTRÓ cuando se pagó en otra moneda y la cotización
 * congelada con que se convirtió (`amount`/`currency` del pago son lo
 * acreditado). `null` en el pago = se pagó en la moneda de la venta.
 */
export type RecibidoDto = {
  currency: Currency;
  amount: number;
  /** Unidades de `currency` por 1 unidad de la moneda acreditada. */
  fxRate: number;
  fxRateDate: string | null;
  /** `bcu` | `bcp` | `bcp+bcu` | `manual`. */
  fxSource: string;
};

export type PaymentDto = {
  id: string;
  installmentId: string | null;
  amount: number;
  currency: Currency;
  received: RecibidoDto | null;
  paidAt: string;
  method: MedioDePago;
  receiptNumber: string | null;
  bank: string | null;
  notes: string | null;
  voidedAt: string | null;
  voidReason: string | null;
};

/* ============================================================
 * Funciones puras — el criterio, sin base de datos
 * ============================================================ */

/**
 * Reparte `amount` (CENTÉSIMOS, DV-008) en `count` cuotas mensuales desde
 * `firstDueDate`.
 *
 * El resto de la división entera va a la PRIMERA cuota, no a la última: si
 * $10.000 (1000000 centésimos) se divide en 3, el alumno paga $3.333,34 +
 * $3.333,33 + $3.333,33. Cargar el
 * resto al final haría que la última cuota —la que más se demora— sea la
 * distinta, y es la que peor se explica por teléfono.
 *
 * La suma SIEMPRE da exactamente `amount` (regla de integridad 1 del
 * data-model): sin eso, un plan de cuotas puede cobrar de menos sin que nadie
 * lo note.
 */
export function buildInstallmentPlan(
  amount: number,
  count: number,
  firstDueDate: Date
): { number: number; amount: number; dueDate: Date }[] {
  if (count < 1) throw new Error("El plan necesita al menos una cuota");
  if (amount < 0) throw new Error("El monto no puede ser negativo");
  if (!Number.isInteger(amount)) throw new Error("El monto va en centésimos enteros");

  const partes = splitMinor(amount, count);

  return Array.from({ length: count }, (_, i) => {
    const dueDate = new Date(firstDueDate);
    dueDate.setMonth(dueDate.getMonth() + i);
    return {
      number: i + 1,
      amount: partes[i]!,
      dueDate,
    };
  });
}

/**
 * Estado derivado de una cuota. `now` se inyecta para poder probar el
 * vencimiento sin depender del reloj de la máquina.
 */
export function installmentStatus(
  amount: number,
  paid: number,
  dueDate: Date,
  now: Date = new Date()
): InstallmentStatus {
  if (paid >= amount) return "pagada";
  if (dueDate < now) return "vencida";
  if (paid > 0) return "parcial";
  return "pendiente";
}

/** Total adeudado: cuotas vigentes menos lo efectivamente pagado. */
export function outstandingBalance(
  installments: { amount: number; paid: number; canceledAt: Date | null }[]
): number {
  return installments
    .filter((i) => !i.canceledAt)
    .reduce((sum, i) => sum + Math.max(0, i.amount - i.paid), 0);
}

/* ============================================================
 * Operaciones sobre la base
 * ============================================================ */

export type BillingResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 404 | 409 | 422; code: string; message: string };

/**
 * 2026-11-06 — Una inscripción cubierta por la venta de su empresa no tiene
 * cuotas ni pagos propios: se gestionan en la titular. Se rechaza ANTES de
 * escribir, para que no vuelva a registrarse plata "por persona".
 */
function cubiertaPorEmpresa(): { ok: false; status: 422; code: string; message: string } {
  return { ok: false, status: 422, code: "cubierta_por_empresa", message: MENSAJE_CUBIERTA };
}

/**
 * Genera el plan de cuotas de una inscripción.
 *
 * Si ya hay cuotas vigentes, se rechaza en vez de pisarlas: rearmar un plan
 * es una decisión comercial (una refinanciación), no un efecto colateral de
 * volver a apretar un botón.
 */
export async function generateInstallmentPlan(
  organizationId: string,
  enrollmentId: string,
  input: { count: number; firstDueDate: Date }
): Promise<BillingResult<InstallmentDto[]>> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.enrollment.id,
      amount: schema.enrollment.amount,
      currency: schema.enrollment.currency,
      billingEnrollmentId: schema.enrollment.billingEnrollmentId,
    })
    .from(schema.enrollment)
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.id, enrollmentId)
      )
    )
    .limit(1);
  const enrollment = rows[0];
  if (!enrollment) {
    return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  }
  if (estaCubierta(enrollment)) return cubiertaPorEmpresa();
  if (enrollment.amount === null) {
    return {
      ok: false,
      status: 422,
      code: "no_amount",
      message: "La inscripción no tiene monto cargado: no hay qué repartir en cuotas",
    };
  }

  const existing = await db
    .select({ id: schema.installment.id })
    .from(schema.installment)
    .where(
      scoped(
        schema.installment.organizationId,
        organizationId,
        eq(schema.installment.enrollmentId, enrollmentId)
      )
    );
  if (existing.length > 0) {
    return {
      ok: false,
      status: 409,
      code: "plan_exists",
      message: "Esta inscripción ya tiene un plan de cuotas. Para armar uno nuevo, primero hay que anular el actual.",
    };
  }

  const plan = buildInstallmentPlan(enrollment.amount, input.count, input.firstDueDate);
  await db.insert(schema.installment).values(
    plan.map((p) => ({
      id: newId("installment"),
      organizationId,
      enrollmentId,
      number: p.number,
      dueDate: p.dueDate,
      amount: p.amount,
      currency: enrollment.currency,
    }))
  );

  const listed = await listInstallments(organizationId, enrollmentId);
  return { ok: true, data: listed };
}

/**
 * 033 (FR-015) — Agrega UNA cuota vigente a una inscripción, numerada a
 * continuación de las que ya tiene (las anuladas incluidas: el número no se
 * reusa, igual que al rearmar un plan).
 *
 * Existe para el pago único de un taller. No pasa por
 * `generateInstallmentPlan` porque aquel rechaza cualquier plan previo —con
 * razón: rearmar un plan de curso es una refinanciación—, y un inscripto a
 * taller que canceló sin pagar y vuelve a anotarse necesita su cuota de
 * nuevo sin que nadie tenga que "refinanciar" nada.
 */
export async function addSingleInstallment(
  organizationId: string,
  enrollmentId: string,
  input: { amount: number; currency: Currency; dueDate: Date; notes?: string | null }
): Promise<void> {
  if (input.amount <= 0) throw new Error("El monto de la cuota debe ser mayor a cero");
  const db = getDb();
  const existing = await db
    .select({ number: schema.installment.number })
    .from(schema.installment)
    .where(
      scoped(
        schema.installment.organizationId,
        organizationId,
        eq(schema.installment.enrollmentId, enrollmentId)
      )
    );
  const next = existing.reduce((max, i) => Math.max(max, i.number), 0) + 1;
  await db.insert(schema.installment).values({
    id: newId("installment"),
    organizationId,
    enrollmentId,
    number: next,
    dueDate: input.dueDate,
    amount: input.amount,
    currency: input.currency,
    notes: input.notes ?? null,
  });
}

/** Cuotas de una inscripción con su saldo y estado ya derivados. */
export async function listInstallments(
  organizationId: string,
  enrollmentId: string,
  now: Date = new Date()
): Promise<InstallmentDto[]> {
  const db = getDb();

  const [installments, payments] = await Promise.all([
    db
      .select()
      .from(schema.installment)
      .where(
        scoped(
          schema.installment.organizationId,
          organizationId,
          eq(schema.installment.enrollmentId, enrollmentId)
        )
      )
      .orderBy(asc(schema.installment.number)),
    db
      .select()
      .from(schema.payment)
      .where(
        scoped(
          schema.payment.organizationId,
          organizationId,
          eq(schema.payment.enrollmentId, enrollmentId)
        )
      ),
  ]);

  // Un pago anulado no cuenta para ningún saldo (regla de integridad 4).
  const paidByInstallment = new Map<string, number>();
  for (const p of payments) {
    if (p.voidedAt || !p.installmentId) continue;
    paidByInstallment.set(
      p.installmentId,
      (paidByInstallment.get(p.installmentId) ?? 0) + p.amount
    );
  }

  return installments.map((i) => {
    const paid = paidByInstallment.get(i.id) ?? 0;
    return {
      id: i.id,
      number: i.number,
      dueDate: i.dueDate.toISOString(),
      amount: i.amount,
      currency: i.currency,
      paid,
      balance: Math.max(0, i.amount - paid),
      status: i.canceledAt
        ? "pagada" // una cuota anulada no debe nada; no ensucia la morosidad
        : installmentStatus(i.amount, paid, i.dueDate, now),
      canceledAt: i.canceledAt?.toISOString() ?? null,
      notes: i.notes,
    };
  });
}

export type RecordPaymentInput = {
  installmentId?: string | null;
  amount: number;
  paidAt: Date;
  method: MedioDePago;
  receiptNumber?: string | null;
  bank?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
  recordedBy?: string | null;
  /**
   * 2026-12-18 — La persona pagó en otra moneda. `amount` es lo que se ACREDITA
   * en la moneda de la venta; esto es lo que entró y la cotización usada, que
   * queda congelada en el pago. Con `saldar`, lo acreditado manda y la
   * cotización guardada es la implícita (cifra redonda que cierra la deuda).
   */
  foreign?: {
    receivedCurrency: Currency;
    receivedAmount: number;
    fxRate: number;
    fxRateDate: string | null;
    fxSource: string;
    saldar?: boolean;
  } | null;
  /**
   * 041 — `false` en la carga en bloque ("ya cobrada"): es plata que ya entró
   * antes, y un correo por alumno no le dice nada nuevo a Administración.
   */
  avisoInterno?: boolean;
};

/**
 * Registra un pago. Acepta el pago PARCIAL (DV-002): la caja de una academia
 * recibe lo que el alumno trae, y rechazar el parcial empuja al equipo de
 * vuelta al Excel justo en el caso incómodo.
 */
export async function recordPayment(
  organizationId: string,
  enrollmentId: string,
  input: RecordPaymentInput
): Promise<BillingResult<PaymentDto>> {
  const db = getDb();

  if (input.amount <= 0) {
    return { ok: false, status: 422, code: "invalid_amount", message: "El monto debe ser mayor a cero" };
  }

  // Idempotencia (FR-011): el mismo intento no crea dos pagos.
  if (input.idempotencyKey) {
    const dup = await db
      .select()
      .from(schema.payment)
      .where(
        scoped(
          schema.payment.organizationId,
          organizationId,
          eq(schema.payment.idempotencyKey, input.idempotencyKey)
        )
      )
      .limit(1);
    if (dup[0]) return { ok: true, data: serializePayment(dup[0]) };
  }

  const enrollmentRows = await db
    .select({
      id: schema.enrollment.id,
      currency: schema.enrollment.currency,
      billingEnrollmentId: schema.enrollment.billingEnrollmentId,
    })
    .from(schema.enrollment)
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.id, enrollmentId)
      )
    )
    .limit(1);
  const enrollment = enrollmentRows[0];
  if (!enrollment) {
    return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  }
  if (estaCubierta(enrollment)) return cubiertaPorEmpresa();

  let currency: Currency = enrollment.currency;

  if (input.installmentId) {
    const instRows = await db
      .select()
      .from(schema.installment)
      .where(
        scoped(
          schema.installment.organizationId,
          organizationId,
          eq(schema.installment.id, input.installmentId)
        )
      )
      .limit(1);
    const inst = instRows[0];
    if (!inst || inst.enrollmentId !== enrollmentId) {
      return {
        ok: false,
        status: 422,
        code: "invalid_installment",
        message: "La cuota no pertenece a esta inscripción",
      };
    }
    // FR-004: un pago va en la moneda de su cuota. Un cambio de moneda se
    // modela como plan nuevo, no como un pago suelto en otra divisa.
    currency = inst.currency;
  }

  // 2026-12-18 — Cobro en otra moneda: se valida y se CONGELA la cotización.
  let otraMoneda: {
    receivedAmount: number;
    receivedCurrency: Currency;
    fxRate: string;
    fxRateDate: string | null;
    fxSource: string;
  } | null = null;
  if (input.foreign) {
    const f = input.foreign;
    const error = validarCobroEnOtraMoneda({ amount: input.amount, currency }, f, { saldar: f.saldar });
    if (error) return { ok: false, status: 422, code: error.code, message: error.message };
    let { fxRate, fxRateDate, fxSource } = f;
    if (f.saldar && !acreditadoCoincide(input.amount, f.receivedAmount, f.fxRate)) {
      // Saldó con una cifra redonda: la cotización real es la que resulta, no la oficial.
      fxRate = cotizacionImplicita(f.receivedAmount, input.amount) ?? f.fxRate;
      fxRateDate = null;
      fxSource = FUENTE_MANUAL;
    }
    otraMoneda = {
      receivedAmount: f.receivedAmount,
      receivedCurrency: f.receivedCurrency,
      fxRate: fxRate.toFixed(8),
      fxRateDate,
      fxSource,
    };
  }

  const inserted = await db
    .insert(schema.payment)
    .values({
      id: newId("payment"),
      organizationId,
      enrollmentId,
      installmentId: input.installmentId ?? null,
      amount: input.amount,
      currency,
      receivedAmount: otraMoneda?.receivedAmount ?? null,
      receivedCurrency: otraMoneda?.receivedCurrency ?? null,
      fxRate: otraMoneda?.fxRate ?? null,
      fxRateDate: otraMoneda?.fxRateDate ?? null,
      fxSource: otraMoneda?.fxSource ?? null,
      paidAt: input.paidAt,
      method: input.method,
      receiptNumber: input.receiptNumber ?? null,
      bank: input.bank?.trim() || null,
      notes: input.notes ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      recordedBy: input.recordedBy ?? null,
    })
    .returning();
  const pago = inserted[0]!;

  // 041 — Aviso a Administración: encolado acá, mandado tras el commit. Un
  // reintento idempotente (misma llave) volvió arriba y no avisa dos veces.
  if (input.avisoInterno !== false) {
    await avisarAAdministracion(organizationId, {
      kind: "pago_registrado",
      enrollmentId,
      paymentId: pago.id,
    });
  }

  return { ok: true, data: serializePayment(pago) };
}

/**
 * Anula un pago. NO lo borra (FR-006): un pago mal cargado que desaparece
 * deja la caja del mes sin explicación. Queda con su motivo y deja de contar.
 */
export async function voidPayment(
  organizationId: string,
  paymentId: string,
  input: { reason: string; voidedBy?: string | null }
): Promise<BillingResult<PaymentDto>> {
  const db = getDb();

  const rows = await db
    .select()
    .from(schema.payment)
    .where(
      scoped(schema.payment.organizationId, organizationId, eq(schema.payment.id, paymentId))
    )
    .limit(1);
  const existing = rows[0];
  if (!existing) {
    return { ok: false, status: 404, code: "not_found", message: "Pago no encontrado" };
  }
  if (existing.voidedAt) {
    return { ok: false, status: 409, code: "already_voided", message: "El pago ya estaba anulado" };
  }

  const updated = await db
    .update(schema.payment)
    .set({
      voidedAt: new Date(),
      voidedBy: input.voidedBy ?? null,
      voidReason: input.reason,
    })
    .where(
      scoped(schema.payment.organizationId, organizationId, eq(schema.payment.id, paymentId))
    )
    .returning();

  return { ok: true, data: serializePayment(updated[0]!) };
}

/**
 * 2026-12-22 — Corrige CÓMO se pagó: el medio y el banco. Nada más: monto,
 * fecha, cuota y moneda quedan como estaban (cambiarlos es anular y volver a
 * cargar). La corrección no se pierde: se anota en las notas del pago con el
 * valor anterior, quién y cuándo, para que la caja del mes siga explicándose.
 */
export async function corregirMedioDePago(
  organizationId: string,
  paymentId: string,
  input: { method: MedioDePago; bank: string | null; correctedBy: string }
): Promise<BillingResult<PaymentDto>> {
  const db = getDb();
  const where = scoped(schema.payment.organizationId, organizationId, eq(schema.payment.id, paymentId));

  const rows = await db.select().from(schema.payment).where(where).limit(1);
  const existing = rows[0];
  if (!existing) {
    return { ok: false, status: 404, code: "not_found", message: "Pago no encontrado" };
  }
  if (existing.voidedAt) {
    return { ok: false, status: 409, code: "already_voided", message: "El pago está anulado" };
  }

  const bank = input.bank?.trim() || null;
  if (existing.method === input.method && (existing.bank ?? null) === bank) {
    return { ok: true, data: serializePayment(existing) };
  }

  const quien = await db
    .select({ name: schema.user.name })
    .from(schema.user)
    .where(eq(schema.user.id, input.correctedBy))
    .limit(1);
  const antes = [etiquetaDeMedio(existing.method), existing.bank].filter(Boolean).join(" · ");
  const despues = [etiquetaDeMedio(input.method), bank].filter(Boolean).join(" · ");
  const dia = new Date().toISOString().slice(0, 10);
  const linea = `Medio corregido el ${dia} por ${quien[0]?.name ?? "alguien del equipo"}: ${antes} → ${despues}`;

  const updated = await db
    .update(schema.payment)
    .set({
      method: input.method,
      bank,
      notes: existing.notes ? `${existing.notes}\n${linea}` : linea,
    })
    .where(where)
    .returning();

  return { ok: true, data: serializePayment(updated[0]!) };
}

export async function listPayments(
  organizationId: string,
  enrollmentId: string
): Promise<PaymentDto[]> {
  const rows = await getDb()
    .select()
    .from(schema.payment)
    .where(
      scoped(
        schema.payment.organizationId,
        organizationId,
        eq(schema.payment.enrollmentId, enrollmentId)
      )
    )
    .orderBy(asc(schema.payment.paidAt));
  return rows.map(serializePayment);
}

/**
 * 008 (T009) — Rearma el plan de cuotas: la refinanciación.
 *
 * Las cuotas viejas NO se borran, se ANULAN (`canceled_at`). Borrarlas haría
 * desaparecer la evidencia de lo que se había pactado antes, que es
 * justamente lo que se quiere poder mostrar cuando el alumno pregunta por qué
 * cambió su cuota.
 *
 * `409` si ya hay pagos imputados: los pagos apuntan a cuotas concretas, y
 * anular una cuota que ya recibió plata dejaría ese pago colgado de una
 * obligación que dejó de existir. Refinanciar con pagos hechos es una
 * operación contable distinta y no se resuelve apretando un botón.
 */
export async function replaceInstallmentPlan(
  organizationId: string,
  enrollmentId: string,
  input: { count: number; firstDueDate: Date }
): Promise<BillingResult<InstallmentDto[]>> {
  const db = getDb();

  const current = await listInstallments(organizationId, enrollmentId);
  const vigentes = current.filter((i) => !i.canceledAt);
  if (vigentes.length === 0) {
    return generateInstallmentPlan(organizationId, enrollmentId, input);
  }

  const conPagos = vigentes.filter((i) => i.paid > 0);
  if (conPagos.length > 0) {
    return {
      ok: false,
      status: 409,
      code: "plan_has_payments",
      message: `No se puede rearmar el plan: la cuota #${conPagos[0]!.number} ya tiene pagos registrados. Anulá los pagos primero si fue un error.`,
    };
  }

  const rows = await db
    .select({ amount: schema.enrollment.amount, currency: schema.enrollment.currency })
    .from(schema.enrollment)
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.id, enrollmentId)
      )
    )
    .limit(1);
  const enrollment = rows[0];
  if (!enrollment || enrollment.amount === null) {
    return {
      ok: false,
      status: 422,
      code: "no_amount",
      message: "La inscripción no tiene monto cargado",
    };
  }

  const now = new Date();
  await db
    .update(schema.installment)
    .set({ canceledAt: now, updatedAt: now })
    .where(
      scoped(
        schema.installment.organizationId,
        organizationId,
        eq(schema.installment.enrollmentId, enrollmentId),
        isNull(schema.installment.canceledAt)
      )
    );

  // El número sigue la numeración anterior: #1..#3 anuladas, #4..#9 vigentes.
  // Reiniciar en 1 chocaría con el índice único y, peor, haría que dos filas
  // distintas se llamen "cuota 1" en el historial del alumno.
  const offset = current.reduce((max, i) => Math.max(max, i.number), 0);
  const plan = buildInstallmentPlan(enrollment.amount, input.count, input.firstDueDate);
  await db.insert(schema.installment).values(
    plan.map((p) => ({
      id: newId("installment"),
      organizationId,
      enrollmentId,
      number: offset + p.number,
      dueDate: p.dueDate,
      amount: p.amount,
      currency: enrollment.currency,
      notes: `Refinanciación del ${now.toLocaleDateString("es-UY")}`,
    }))
  );

  return { ok: true, data: await listInstallments(organizationId, enrollmentId) };
}

/* ============================================================
 * Morosidad y caja cobrada (T020-T026)
 * ============================================================ */

export type OverdueRow = {
  enrollmentId: string;
  contact: { id: string; name: string };
  /** 2026-12-09 — La empresa a la que se le facturó, si la venta es de una empresa; la deuda es suya. */
  company: { id: string; name: string } | null;
  cohort: { id: string; name: string };
  overdueCount: number;
  overdueAmount: number;
  currency: Currency;
  oldestDueDate: string;
  daysOverdue: number;
};

export type OverdueDashboard = {
  asOf: string;
  byCurrency: { currency: Currency; overdueTotal: number; enrollments: number }[];
  rows: OverdueRow[];
};

const DAY_MS = 86_400_000;

/**
 * 008 (T020) — Quién debe y desde cuándo.
 *
 * Los totales van SIEMPRE separados por moneda: sumar $57.000 uruguayos con
 * 10.000.000 de guaraníes da un número que no significa nada, y convertir
 * exigiría un tipo de cambio que el CRM no tiene ni debe inventar.
 *
 * Una inscripción aparece una sola vez, con sus cuotas vencidas agregadas:
 * la pregunta operativa es "a quién llamo", no "qué cuota está vencida".
 */
export async function listOverdue(
  organizationId: string,
  filters: { cohortId?: string | null; minDaysOverdue?: number | null } = {},
  now: Date = new Date()
): Promise<OverdueDashboard> {
  const db = getDb();

  const rows = await db
    .select({
      installment: schema.installment,
      enrollmentId: schema.enrollment.id,
      cohortId: schema.cohort.id,
      cohortName: schema.cohort.name,
      courseName: schema.course.name,
      contactId: schema.contact.id,
      firstName: schema.contact.firstName,
      lastName: schema.contact.lastName,
      companyId: schema.company.id,
      companyName: schema.company.legalName,
    })
    .from(schema.installment)
    .innerJoin(schema.enrollment, eq(schema.installment.enrollmentId, schema.enrollment.id))
    .innerJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .leftJoin(schema.company, eq(schema.enrollment.companyId, schema.company.id))
    .where(
      scoped(
        schema.installment.organizationId,
        organizationId,
        isNull(schema.installment.canceledAt),
        lt(schema.installment.dueDate, now),
        filters.cohortId ? eq(schema.cohort.id, filters.cohortId) : undefined
      )
    );

  // Pagos no anulados de esas inscripciones, para descontar del vencido.
  const paidByInstallment = new Map<string, number>();
  if (rows.length > 0) {
    const payments = await db
      .select({ installmentId: schema.payment.installmentId, amount: schema.payment.amount })
      .from(schema.payment)
      .where(
        scoped(
          schema.payment.organizationId,
          organizationId,
          isNull(schema.payment.voidedAt)
        )
      );
    for (const p of payments) {
      if (!p.installmentId) continue;
      paidByInstallment.set(
        p.installmentId,
        (paidByInstallment.get(p.installmentId) ?? 0) + p.amount
      );
    }
  }

  const byEnrollment = new Map<string, OverdueRow>();
  for (const r of rows) {
    const balance = r.installment.amount - (paidByInstallment.get(r.installment.id) ?? 0);
    if (balance <= 0) continue; // vencida pero ya saldada: no es morosidad

    const existing = byEnrollment.get(r.enrollmentId);
    const oldest =
      existing && new Date(existing.oldestDueDate) < r.installment.dueDate
        ? new Date(existing.oldestDueDate)
        : r.installment.dueDate;

    byEnrollment.set(r.enrollmentId, {
      enrollmentId: r.enrollmentId,
      contact: {
        id: r.contactId,
        name: [r.firstName, r.lastName].filter(Boolean).join(" "),
      },
      company: r.companyId && r.companyName ? { id: r.companyId, name: r.companyName } : null,
      cohort: { id: r.cohortId, name: r.cohortName ?? r.courseName },
      overdueCount: (existing?.overdueCount ?? 0) + 1,
      overdueAmount: (existing?.overdueAmount ?? 0) + balance,
      currency: r.installment.currency,
      oldestDueDate: oldest.toISOString(),
      daysOverdue: Math.floor((now.getTime() - oldest.getTime()) / DAY_MS),
    });
  }

  /**
   * 2026-12-09 — Ventas de EMPRESA facturadas, sin plan de cuotas y con saldo. No
   * tienen cuota que venza, así que antes no figuraban nunca: el vencimiento es el
   * día de la factura más el plazo de la empresa (`vencimientoDeVentaSinPlan`). Las
   * cubiertas no entran: la venta es de la titular. Y es la empresa la que debe.
   */
  const sinPlan = await db
    .select({
      enrollmentId: schema.enrollment.id,
      amount: schema.enrollment.amount,
      currency: schema.enrollment.currency,
      invoiceDate: schema.enrollment.invoiceDate,
      invoiceRecordedAt: schema.enrollment.invoiceRecordedAt,
      contactId: schema.contact.id,
      firstName: schema.contact.firstName,
      lastName: schema.contact.lastName,
      cohortId: schema.cohort.id,
      cohortName: schema.cohort.name,
      courseName: schema.course.name,
      companyId: schema.company.id,
      companyName: schema.company.legalName,
      terms: schema.company.paymentTerms,
      termDays: schema.company.paymentTermDays,
    })
    .from(schema.enrollment)
    .innerJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .innerJoin(schema.company, eq(schema.enrollment.companyId, schema.company.id))
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        isNull(schema.enrollment.parentEnrollmentId),
        isNull(schema.enrollment.billingEnrollmentId),
        isNull(schema.contact.archivedAt),
        // Baja con las cuotas ANULADAS: no debe nada (sin este filtro, al no
        // quedar cuotas vigentes pasaría por "venta sin plan" y figuraría vencida).
        // Baja con las cuotas dejadas pendientes: se sigue cobrando.
        deudaVigente(),
        gt(schema.enrollment.amount, 0),
        isNotNull(schema.enrollment.invoiceNumber),
        sql`btrim(${schema.enrollment.invoiceNumber}) <> ''`,
        sql`not exists (select 1 from ${schema.installment} where ${schema.installment.enrollmentId} = ${schema.enrollment.id} and ${schema.installment.canceledAt} is null)`,
        filters.cohortId ? eq(schema.cohort.id, filters.cohortId) : undefined
      )
    );
  if (sinPlan.length > 0) {
    const pagos = await db
      .select({ enrollmentId: schema.payment.enrollmentId, total: sum(schema.payment.amount) })
      .from(schema.payment)
      .where(
        scoped(
          schema.payment.organizationId,
          organizationId,
          isNull(schema.payment.voidedAt),
          inArray(
            schema.payment.enrollmentId,
            sinPlan.map((v) => v.enrollmentId)
          )
        )
      )
      .groupBy(schema.payment.enrollmentId);
    const pagadoPorVenta = new Map(pagos.map((p) => [p.enrollmentId, minorFromDb(p.total)] as const));
    for (const v of sinPlan) {
      const saldo = (v.amount ?? 0) - (pagadoPorVenta.get(v.enrollmentId) ?? 0);
      const vence = vencimientoDeVentaSinPlan({
        invoiceDate: v.invoiceDate,
        invoiceRecordedAt: v.invoiceRecordedAt,
        terms: v.terms,
        days: v.termDays,
      });
      if (saldo <= 0 || !vence || vence >= now) continue;
      byEnrollment.set(v.enrollmentId, {
        enrollmentId: v.enrollmentId,
        contact: { id: v.contactId, name: [v.firstName, v.lastName].filter(Boolean).join(" ") },
        company: { id: v.companyId, name: v.companyName },
        cohort: { id: v.cohortId, name: v.cohortName ?? v.courseName },
        overdueCount: 1,
        overdueAmount: saldo,
        currency: v.currency,
        oldestDueDate: vence.toISOString(),
        daysOverdue: Math.floor((now.getTime() - vence.getTime()) / DAY_MS),
      });
    }
  }

  const min = filters.minDaysOverdue ?? 0;
  const result = [...byEnrollment.values()]
    .filter((r) => r.daysOverdue >= min)
    .sort((a, b) => b.daysOverdue - a.daysOverdue);

  const byCurrency = CURRENCIES.map((currency) => {
    const of = result.filter((r) => r.currency === currency);
    return {
      currency,
      overdueTotal: of.reduce((s, r) => s + r.overdueAmount, 0),
      enrollments: of.length,
    };
  });

  return { asOf: now.toISOString(), byCurrency, rows: result };
}

/**
 * 008 (T024) — Cuánto ENTRÓ en un rango, por moneda.
 *
 * Mira `payment.paid_at` y no `created_at`: la caja de agosto es la plata que
 * entró en agosto, aunque se haya cargado en septiembre. Los pagos anulados
 * no cuentan.
 */
export async function collectedByCurrency(
  organizationId: string,
  start: Date,
  end: Date
): Promise<{ currency: Currency; total: number }[]> {
  const rows = await getDb()
    .select({ currency: schema.payment.currency, total: sum(schema.payment.amount) })
    .from(schema.payment)
    .where(
      scoped(
        schema.payment.organizationId,
        organizationId,
        isNull(schema.payment.voidedAt),
        gte(schema.payment.paidAt, start),
        lt(schema.payment.paidAt, end)
      )
    )
    .groupBy(schema.payment.currency);

  const byCurrency = new Map(rows.map((r) => [r.currency, minorFromDb(r.total)]));
  return CURRENCIES.map((currency) => ({
    currency,
    total: byCurrency.get(currency) ?? 0,
  }));
}

function serializePayment(p: typeof schema.payment.$inferSelect): PaymentDto {
  return {
    id: p.id,
    installmentId: p.installmentId,
    amount: p.amount,
    currency: p.currency,
    received:
      p.receivedAmount !== null && p.receivedCurrency && p.fxRate !== null && p.fxSource
        ? {
            currency: p.receivedCurrency,
            amount: p.receivedAmount,
            fxRate: Number(p.fxRate),
            fxRateDate: p.fxRateDate,
            fxSource: p.fxSource,
          }
        : null,
    paidAt: p.paidAt.toISOString(),
    method: p.method,
    receiptNumber: p.receiptNumber,
    bank: p.bank,
    notes: p.notes,
    voidedAt: p.voidedAt?.toISOString() ?? null,
    voidReason: p.voidReason,
  };
}
