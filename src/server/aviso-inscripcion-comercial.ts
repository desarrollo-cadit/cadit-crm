import { asc, eq, gte, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { withOrganizationScope } from "@/lib/db/with-tenant";
import { getEnv } from "@/lib/env";
import { armarAvisoComercial } from "@/lib/aviso-inscripcion-comercial";
import { correosConCapacidad } from "@/lib/avisos-sin-confirmar";
import { reintentoDeEventoQueToca } from "@/lib/billing-notices";
import { claveDeAviso, puedeReclamar, sujetoDeRegistro, type SujetoDeAviso } from "@/lib/staff-notices";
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
 * El correo de una inscripción cargada por comercial, a quienes tienen
 * `inscripciones.avisos`. Mismo motor que los demás avisos internos: reclamo en
 * `staff_notice`, envío fuera de transacción, nunca lanza.
 */

type Sujeto = Extract<SujetoDeAviso, { kind: "inscripcion_comercial" }>;

/** Un aviso fallado o sin mandar se reintenta durante una semana. */
const HORIZONTE_MS = 7 * 24 * 60 * 60 * 1000;

async function correosDeCoordinacion(organizationId: string): Promise<string[]> {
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
  return correosConCapacidad(miembros, roles, "inscripciones.avisos");
}

async function leerInscripcion(organizationId: string, id: string) {
  const [fila] = await getDb()
    .select({
      firstName: schema.contact.firstName,
      lastName: schema.contact.lastName,
      cohortId: schema.enrollment.cohortId,
      curso: schema.course.name,
      cohorte: schema.cohort.name,
    })
    .from(schema.enrollment)
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .innerJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, id)))
    .limit(1);
  return fila ?? null;
}

async function prepararEnvio(organizationId: string, sujeto: Sujeto, now: Date): Promise<Envio | ResultadoAviso> {
  return withOrganizationScope(organizationId, ACTOR_AVISOS, async () => {
    const previo = await leerRegistroDeAviso(organizationId, sujeto);
    if (!puedeReclamar(previo, now, { reintentarOmitido: false })) return "no_corresponde";
    const id = await reclamarAviso(organizationId, sujeto, previo, now);
    if (!id) return "no_corresponde";

    const omitir = async (detail: string): Promise<ResultadoAviso> => {
      await cerrarAviso(organizationId, id, now, { status: "skipped", detail });
      return "skipped";
    };

    const inscripcion = await leerInscripcion(organizationId, sujeto.enrollmentId);
    if (!inscripcion) return omitir("ya_no_corresponde");

    const to = await correosDeCoordinacion(organizationId);
    if (to.length === 0) return omitir("sin_destinatarios");

    const [autor] = await getDb()
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, sujeto.autor))
      .limit(1);
    const correo = armarAvisoComercial({
      alumno: [inscripcion.firstName, inscripcion.lastName].filter(Boolean).join(" ").trim(),
      curso: inscripcion.curso,
      cohorte: inscripcion.cohorte,
      autor: autor?.name ?? null,
      url: `${getEnv().APP_BASE_URL.replace(/\/$/, "")}/cohorts/${inscripcion.cohortId}`,
    });
    const destinatarios = { to, cc: [] as string[] };
    await getDb()
      .update(schema.staffNotice)
      .set({ recipients: destinatarios, subject: correo.subject, updatedAt: now })
      .where(scoped(schema.staffNotice.organizationId, organizationId, eq(schema.staffNotice.id, id)));
    return { id, claimedAt: now, destinatarios, ...correo };
  });
}

/** Manda UN aviso, si corresponde. Nunca lanza. */
export async function enviarAvisoComercial(
  organizationId: string,
  sujeto: Sujeto,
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

/** La periódica: lo encolado o fallado de la última semana. */
export async function runComercialNoticesForOrg(organizationId: string, now = new Date()): Promise<number> {
  const pendientes = await withOrganizationScope(organizationId, ACTOR_AVISOS, async () => {
    const filas = await getDb()
      .select({
        kind: schema.staffNotice.kind,
        status: schema.staffNotice.status,
        attempts: schema.staffNotice.attempts,
        claimedAt: schema.staffNotice.claimedAt,
        createdAt: schema.staffNotice.createdAt,
        dedupKey: schema.staffNotice.dedupKey,
        cohortId: schema.staffNotice.cohortId,
        enrollmentId: schema.staffNotice.enrollmentId,
        paymentId: schema.staffNotice.paymentId,
        periodKey: schema.staffNotice.periodKey,
      })
      .from(schema.staffNotice)
      .where(
        scoped(
          schema.staffNotice.organizationId,
          organizationId,
          inArray(schema.staffNotice.kind, ["inscripcion_comercial"]),
          inArray(schema.staffNotice.status, ["pending", "failed"]),
          gte(schema.staffNotice.createdAt, new Date(now.getTime() - HORIZONTE_MS))
        )
      )
      .orderBy(asc(schema.staffNotice.createdAt));
    return filas.flatMap((f) => {
      if (!reintentoDeEventoQueToca(f, now)) return [];
      const sujeto = sujetoDeRegistro(f);
      return sujeto?.kind === "inscripcion_comercial" ? [sujeto] : [];
    });
  });
  for (const s of pendientes) await enviarAvisoComercial(organizationId, s, now);
  return pendientes.length;
}
