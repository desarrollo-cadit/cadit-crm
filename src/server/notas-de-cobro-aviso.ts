import { eq, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { withOrganizationScope } from "@/lib/db/with-tenant";
import { getEnv } from "@/lib/env";
import { correosConCapacidad } from "@/lib/avisos-sin-confirmar";
import { armarAvisoNota, notaIdDe, sujetoDeNota } from "@/lib/notas-de-cobro";
import { hoyEnZona } from "@/lib/recordatorios";
import { recordatorioQueToca } from "@/lib/recordatorios-aviso";
import { claveDeAviso, puedeReclamar, type SujetoDeAviso } from "@/lib/staff-notices";
import { organizationTimezone } from "@/server/finanzas-periodo";
import {
  ACTOR_AVISOS,
  cerrarAviso,
  leerRegistroDeAviso,
  mandarAviso,
  reclamarAviso,
  type Envio,
  type ResultadoAviso,
} from "@/server/staff-notices";

/**
 * El correo del día de una promesa de pago (una nota de cobranza con fecha): a
 * las 08:00 de la zona de la organización, a quienes tienen `cobranza.avisos`
 * (Administración, que es quien cobra). Mismo motor que los demás avisos
 * internos (`src/server/staff-notices.ts`): reclamo compare-and-swap en
 * `staff_notice` (una llave por nota y día), correo FUERA de toda transacción,
 * resultado registrado solo si el reclamo sigue siendo el mismo. Nunca lanza, y
 * un fallo jamás toca la nota. Lo dispara la periódica (`runInternalNoticesForOrg`).
 *
 * Se omite (`skipped`, sin reintento): nadie con la capacidad, o nota resuelta,
 * borrada o de un alumno archivado antes de mandar.
 */

type SujetoNota = Extract<SujetoDeAviso, { kind: "nota_de_cobro" }>;

async function leerNota(organizationId: string, id: string) {
  const [fila] = await getDb()
    .select({
      id: schema.billingNote.id,
      enrollmentId: schema.billingNote.enrollmentId,
      body: schema.billingNote.body,
      dueDate: schema.billingNote.dueDate,
      doneAt: schema.billingNote.doneAt,
      firstName: schema.contact.firstName,
      lastName: schema.contact.lastName,
      archivedAt: schema.contact.archivedAt,
      curso: schema.course.name,
      cohorte: schema.cohort.name,
      autor: schema.user.name,
    })
    .from(schema.billingNote)
    .innerJoin(schema.enrollment, eq(schema.billingNote.enrollmentId, schema.enrollment.id))
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .leftJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .leftJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .leftJoin(schema.user, eq(schema.billingNote.authorUserId, schema.user.id))
    .where(scoped(schema.billingNote.organizationId, organizationId, eq(schema.billingNote.id, id)))
    .limit(1);
  return fila ?? null;
}

/** Quiénes tienen `cobranza.avisos` (por capacidad, nunca por nombre de rol). */
async function correosDeCobranza(organizationId: string): Promise<string[]> {
  const db = getDb();
  // `member` y `role` están fuera de RLS a propósito (responden "¿de quién es esto?").
  const [miembros, roles] = await Promise.all([
    db
      .select({
        email: schema.user.email,
        role: schema.member.role,
        receivesInternalNotices: schema.member.receivesInternalNotices,
      })
      .from(schema.member)
      .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
      .where(eq(schema.member.organizationId, organizationId)),
    db
      .select({ key: schema.role.key, capabilities: schema.role.capabilities })
      .from(schema.role)
      .where(eq(schema.role.organizationId, organizationId)),
  ]);
  return correosConCapacidad(miembros, roles, "cobranza.avisos");
}

async function prepararEnvio(
  organizationId: string,
  sujeto: SujetoNota,
  now: Date
): Promise<Envio | ResultadoAviso> {
  return withOrganizationScope(organizationId, ACTOR_AVISOS, async () => {
    const notaId = notaIdDe(sujeto);
    if (!notaId) return "no_corresponde";
    const previo = await leerRegistroDeAviso(organizationId, sujeto);
    if (!puedeReclamar(previo, now, { reintentarOmitido: false })) return "no_corresponde";
    const id = await reclamarAviso(organizationId, sujeto, previo, now);
    if (!id) return "no_corresponde";

    const omitir = async (detail: string): Promise<ResultadoAviso> => {
      await cerrarAviso(organizationId, id, now, { status: "skipped", detail });
      return "skipped";
    };

    const n = await leerNota(organizationId, notaId);
    if (!n || n.doneAt || n.archivedAt || !n.dueDate) return omitir("ya_no_corresponde");

    const to = await correosDeCobranza(organizationId);
    if (to.length === 0) return omitir("sin_destinatarios");

    const correo = armarAvisoNota({
      alumno: [n.firstName, n.lastName].filter(Boolean).join(" ").trim(),
      curso: n.curso,
      cohorte: n.cohorte,
      nota: n.body,
      dueDate: n.dueDate,
      autor: n.autor,
      baseUrl: getEnv().APP_BASE_URL,
    });
    const destinatarios = { to, cc: [] as string[] };
    await getDb()
      .update(schema.staffNotice)
      .set({ recipients: destinatarios, subject: correo.subject, updatedAt: now })
      .where(scoped(schema.staffNotice.organizationId, organizationId, eq(schema.staffNotice.id, id)));
    return { id, claimedAt: now, destinatarios, ...correo };
  });
}

/**
 * Manda UN aviso de promesa, si corresponde. Nunca lanza: devuelve en qué quedó
 * (`no_corresponde` si ya salió o lo tomó otro proceso).
 */
export async function enviarAvisoDeNota(
  organizationId: string,
  sujeto: SujetoNota,
  now = new Date()
): Promise<ResultadoAviso> {
  const etiqueta = claveDeAviso(sujeto);
  let envio: Envio | ResultadoAviso;
  try {
    envio = await prepararEnvio(organizationId, sujeto, now);
  } catch (err) {
    console.error(`[avisos] ${etiqueta}: no se pudo preparar (${err instanceof Error ? err.name : "error"})`);
    return "no_corresponde";
  }
  if (typeof envio === "string") return envio;
  return mandarAviso(organizationId, envio, etiqueta);
}

/**
 * Las promesas que tocan AHORA: pendientes que vencen hoy (zona de la
 * organización), ya pasadas las 08:00, de alumnos sin archivar y cuyo aviso de
 * hoy todavía no salió.
 */
export async function avisosDeNotasPendientes(organizationId: string, now = new Date()): Promise<SujetoNota[]> {
  return withOrganizationScope(organizationId, ACTOR_AVISOS, async () => {
    const timeZone = await organizationTimezone(organizationId);
    const hoy = hoyEnZona(now, timeZone);
    const filas = await getDb()
      .select({
        id: schema.billingNote.id,
        enrollmentId: schema.billingNote.enrollmentId,
        dueDate: schema.billingNote.dueDate,
        doneAt: schema.billingNote.doneAt,
        createdAt: schema.billingNote.createdAt,
      })
      .from(schema.billingNote)
      .innerJoin(schema.enrollment, eq(schema.billingNote.enrollmentId, schema.enrollment.id))
      .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
      .where(
        scoped(
          schema.billingNote.organizationId,
          organizationId,
          isNotNull(schema.billingNote.dueDate),
          isNull(schema.billingNote.doneAt),
          isNull(schema.contact.archivedAt),
          eq(schema.billingNote.dueDate, hoy)
        )
      );

    const out: SujetoNota[] = [];
    for (const f of filas) {
      if (!f.dueDate || !recordatorioQueToca({ dueDate: f.dueDate, doneAt: f.doneAt, createdAt: f.createdAt }, now, timeZone)) {
        continue;
      }
      const sujeto = sujetoDeNota(f.enrollmentId, f.id, f.dueDate);
      const previo = await leerRegistroDeAviso(organizationId, sujeto);
      if (puedeReclamar(previo, now, { reintentarOmitido: false })) out.push(sujeto);
    }
    return out;
  });
}

export async function runNotaNoticesForOrg(organizationId: string, now = new Date()): Promise<number> {
  const pendientes = await avisosDeNotasPendientes(organizationId, now);
  // Uno por uno, cada uno en sus alcances cortos: un fallo no frena al siguiente.
  for (const s of pendientes) await enviarAvisoDeNota(organizationId, s, now);
  return pendientes.length;
}
