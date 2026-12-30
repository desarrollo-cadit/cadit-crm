import { avisaACoordinacion } from "@/lib/aviso-inscripcion-comercial";
import { z } from "zod";
import { contactoNuevoSchema, correoNullable } from "@/lib/contact-identity";
import { respuestaDeDuplicado } from "@/server/contact-duplicates";
import { minorAmount, positiveMinorAmount } from "@/lib/money-schema";
import { MEDIOS_DE_PAGO_ELEGIBLES } from "@/lib/medios-de-pago";
import { sessionCapabilities } from "@/lib/capabilities";
import { CURRENCIES } from "@/lib/db/schema";
import { apiError, parseBody, requireCapability } from "@/lib/api";
import { createEnrollment } from "@/server/enrollments";

export const dynamic = "force-dynamic";

// 2026-10-21 — Teléfono O correo, al menos uno (`contactoNuevoSchema`).
const contactSchema = contactoNuevoSchema;

const createSchema = z.object({
  cohortId: z.string().min(1),
  contactId: z.string().min(1).optional(),
  contact: contactSchema.optional(),
  /** En centésimos (DV-008, `src/lib/money.ts`). */
  amount: minorAmount.nullable().optional(),
  // 007 — moneda del importe (UYU por defecto; PYG para los alumnos de Paraguay).
  currency: z.enum(CURRENCIES).optional(),
  /**
   * La promoción con la que el formulario precargó `amount`. El servidor solo la
   * guarda si sigue vigente hoy y el monto es exactamente su precio.
   */
  promotionId: z.string().min(1).nullable().optional(),
  installments: z.number().int().nullable().optional(),
  paymentNotes: z.string().max(4000).nullable().optional(),
  invoiceNumber: z.string().max(60).nullable().optional(),
  /** La empresa PROPIA que emitió la factura: obligatoria si viene `invoiceNumber`. */
  issuingCompanyId: z.string().min(1).nullable().optional(),
  /** El día en que se emitió la factura (AAAA-MM-DD): obligatorio con un número. */
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha de la factura tiene que ser AAAA-MM-DD").nullable().optional(),
  receiptNumber: z.string().max(60).nullable().optional(),
  sellerId: z.string().min(1).nullable().optional(),
  companyId: z.string().min(1).nullable().optional(),
  /**
   * 2026-11-06 — Sumar al alumno a la venta de la empresa que ya hay en el grupo
   * (sin monto propio). Si no hay, queda como titular y lleva el total.
   */
  sumarAVentaDeEmpresa: z.boolean().optional(),
  /** 2026-10-21 — Correo para la licencia (en minúsculas), si no es el del alumno. */
  licenseEmail: correoNullable,
  /**
   * 028 fase 4 (US4, regla 4) — La RECURSADA tras reprobar.
   *
   * Con `parentEnrollmentId` esta alta crea la inscripción **hija** de un
   * módulo contra la cohorte de otra camada, con su propio `amount` y su
   * propio plan de cuotas: es el pago por módulo suelto del camino de
   * recuperación. El intento anterior no se toca — quedó reprobado y esa es la
   * evidencia de por qué hay que recursar (FR-021).
   *
   * No hace falta ningún endpoint nuevo ni ninguna categoría de cobro: una
   * hija es una inscripción como cualquier otra, así que las cuotas de 008 y
   * la Caja del mes de la 026 la toman tal cual (FR-011, SC-006).
   *
   * Quién puede ser madre de quién lo decide `verificarVinculoDeInscripcion`
   * (fase 1), que ya corre dentro de `createEnrollment`: acá sólo se valida la
   * forma.
   */
  parentEnrollmentId: z.string().min(1).nullable().optional(),
  /** The student already paid: also needs `cobranza.registrar`. */
  payment: z
    .object({
      /** Minor units, at least one. */
      amount: positiveMinorAmount,
      paidAt: z.coerce.date(),
      method: z.enum(MEDIOS_DE_PAGO_ELEGIBLES),
      bank: z.string().max(120).nullable().optional(),
      receiptNumber: z.string().max(60).nullable().optional(),
    })
    .nullable()
    .optional(),
});

// 005 (T019, US2, contracts/enrollments.md) — alta comercial de una
// inscripción; acepta monto/cuotas/factura/vendedor, por eso
// `inscripciones.editar` (FR-016) igual que el PATCH en [id]/route.ts —
// soporte no debe poder fijar datos financieros ni al crear ni al editar
// (hallazgo del reviewer, iteración 6).
export const POST = requireCapability(
  "inscripciones.editar",
  async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  const { payment, ...data } = body.data;
  if (payment && !sessionCapabilities(session).includes("cobranza.registrar")) {
    return apiError(403, "forbidden", "No tenés permiso para registrar pagos.");
  }

  const result = await createEnrollment(
    session.organizationId,
    { ...data, payment: payment ? { ...payment, recordedBy: session.userId } : null },
    { comercial: avisaACoordinacion(sessionCapabilities(session)) ? session.userId : null }
  );
  if (!result.ok) {
    // 2026-10-21 — 409 con el contacto existente: la pantalla ofrece usarlo.
    if (result.status === 409) return respuestaDeDuplicado(result.duplicado);
    return apiError(result.status, result.code, result.message);
  }

  return Response.json({ enrollment: result.enrollment }, { status: 201 });
});
