import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import { getEnv } from "@/lib/env";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { withOrganizationScope } from "@/lib/db/with-tenant";
import {
  armarAvisoDisciplinas,
  avisoDeDisciplinasQueToca,
  DIAS_DE_AVISO_DE_DISCIPLINAS,
  inicioDeLaBifurcacion,
  sujetoDisciplinas,
} from "@/lib/avisos-disciplinas";
import { correosConCapacidad } from "@/lib/avisos-sin-confirmar";
import { planDeInscripcionAModulos } from "@/lib/module-auto-enroll";
import { puedeReclamar } from "@/lib/staff-notices";
import { organizationTimezone } from "@/server/finanzas-periodo";
import { leerHechos } from "@/server/module-enrollment";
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
 * Aviso a T-7 de las personas SIN DISCIPLINA de una etapa con ramas, a quienes
 * pueden asignarlas (`disciplinas.asignar`). Las reglas son puras
 * (`src/lib/avisos-disciplinas.ts`); acá se lee la base y se manda con la MISMA
 * maquinaria de 039:
 *
 *  - se RECLAMA en `staff_notice` (compare-and-swap) en un alcance corto,
 *  - se manda FUERA de toda transacción (`mandarAviso`),
 *  - nunca lanza: sin destinatarios se OMITE y se registra.
 *
 * Corre en la misma periódica (`runInternalNoticesForOrg`, `STAFF_NOTICES_INTERVAL_MIN`).
 * Sin nadie sin disciplina no se reclama ni se manda nada.
 */

const DIA_MS = 24 * 60 * 60_000;

type Candidato = {
  especializacionId: string;
  curso: string;
  cohorte: string | null;
  etapa: number;
  position: number;
  inicio: Date;
  alumnos: string[];
};

/** Las etapas con ramas de UNA especialización a las que HOY les toca el aviso. */
async function candidatosDeEspecializacion(
  organizationId: string,
  especializacionId: string,
  now: Date,
  timeZone: string
): Promise<Candidato[]> {
  const db = getDb();
  const [especializacion] = await db
    .select({ name: schema.cohort.name, courseName: schema.course.name })
    .from(schema.cohort)
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, especializacionId)))
    .limit(1);
  if (!especializacion) return [];

  const { hechos } = await leerHechos(db, organizationId, especializacionId, {});
  const plan = planDeInscripcionAModulos(hechos);
  if (plan.sinRama.length === 0) return [];

  const modulos = await db
    .select({ id: schema.cohort.id, startDate: schema.cohort.startDate })
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.parentCohortId, especializacionId)));
  const inicioDe = new Map(modulos.map((m) => [m.id, m.startDate]));

  const out: Candidato[] = [];
  for (const b of plan.sinRama) {
    const inicio = inicioDeLaBifurcacion(b.cohortIds.map((id) => ({ startDate: inicioDe.get(id) ?? null })));
    if (!inicio || !avisoDeDisciplinasQueToca(inicio, b.alumnos.length, now, timeZone)) continue;
    out.push({
      especializacionId,
      curso: especializacion.courseName,
      cohorte: especializacion.name,
      etapa: b.etapa,
      position: b.position,
      inicio,
      alumnos: b.alumnos.map((a) => a.contactName),
    });
  }
  return out;
}

/** Quiénes tienen `disciplinas.asignar` (por capacidad, nunca por nombre de rol). */
async function correosDeQuienesAsignan(organizationId: string): Promise<string[]> {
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
  return correosConCapacidad(miembros, roles, "disciplinas.asignar");
}

async function prepararEnvio(
  organizationId: string,
  especializacionId: string,
  position: number,
  now: Date
): Promise<Envio | ResultadoAviso> {
  return withOrganizationScope(organizationId, ACTOR_AVISOS, async () => {
    const timeZone = await organizationTimezone(organizationId);
    // Se vuelve a decidir dentro del alcance: si ya los asignaron, no sale.
    const candidato = (await candidatosDeEspecializacion(organizationId, especializacionId, now, timeZone)).find(
      (c) => c.position === position
    );
    if (!candidato) return "no_corresponde";

    const sujeto = sujetoDisciplinas(especializacionId, position, candidato.inicio);
    const previo = await leerRegistroDeAviso(organizationId, sujeto);
    if (!puedeReclamar(previo, now, { reintentarOmitido: false })) return "no_corresponde";
    const id = await reclamarAviso(organizationId, sujeto, previo, now);
    if (!id) return "no_corresponde";

    const to = await correosDeQuienesAsignan(organizationId);
    if (to.length === 0) {
      await cerrarAviso(organizationId, id, now, { status: "skipped", detail: "sin_destinatarios" });
      return "skipped";
    }
    const destinatarios = { to, cc: [] };
    const correo = armarAvisoDisciplinas({
      curso: candidato.curso,
      cohorte: candidato.cohorte,
      etapa: candidato.etapa,
      inicio: candidato.inicio,
      alumnos: candidato.alumnos,
      url: `${getEnv().APP_BASE_URL.replace(/\/+$/, "")}/cohorts/${especializacionId}?tab=recorrido`,
    });

    await getDb()
      .update(schema.staffNotice)
      .set({ recipients: destinatarios, subject: correo.subject, updatedAt: now })
      .where(scoped(schema.staffNotice.organizationId, organizationId, eq(schema.staffNotice.id, id)));
    return { id, claimedAt: now, destinatarios, ...correo };
  });
}

/** Manda UN aviso de disciplinas sin asignar, si corresponde. Nunca lanza. */
export async function enviarAvisoDeDisciplinas(
  organizationId: string,
  especializacionId: string,
  position: number,
  now = new Date()
): Promise<ResultadoAviso> {
  let envio: Envio | ResultadoAviso;
  try {
    envio = await prepararEnvio(organizationId, especializacionId, position, now);
  } catch (err) {
    console.error(
      `[avisos] disciplinas ${especializacionId}: no se pudo preparar (${err instanceof Error ? err.name : "error"})`
    );
    return "no_corresponde";
  }
  if (typeof envio === "string") return envio;
  return mandarAviso(organizationId, envio, `disciplinas_sin_asignar ${especializacionId}`);
}

/**
 * Las etapas que tocan AHORA: especializaciones con módulos que empiezan entre
 * ayer y dentro de 9 días (margen para cualquier zona).
 */
export async function avisosDeDisciplinasPendientesEnOrg(
  organizationId: string,
  now = new Date()
): Promise<{ especializacionId: string; position: number }[]> {
  return withOrganizationScope(organizationId, ACTOR_AVISOS, async () => {
    const timeZone = await organizationTimezone(organizationId);
    const modulos = await getDb()
      .select({ parentCohortId: schema.cohort.parentCohortId })
      .from(schema.cohort)
      .where(
        scoped(
          schema.cohort.organizationId,
          organizationId,
          isNotNull(schema.cohort.parentCohortId),
          and(
            gte(schema.cohort.startDate, new Date(now.getTime() - 2 * DIA_MS)),
            lte(schema.cohort.startDate, new Date(now.getTime() + (DIAS_DE_AVISO_DE_DISCIPLINAS + 2) * DIA_MS))
          )
        )
      );
    const especializaciones = [...new Set(modulos.flatMap((m) => (m.parentCohortId ? [m.parentCohortId] : [])))];
    const out: { especializacionId: string; position: number }[] = [];
    for (const id of especializaciones) {
      for (const c of await candidatosDeEspecializacion(organizationId, id, now, timeZone)) {
        const previo = await leerRegistroDeAviso(organizationId, sujetoDisciplinas(id, c.position, c.inicio));
        if (puedeReclamar(previo, now, { reintentarOmitido: false })) {
          out.push({ especializacionId: id, position: c.position });
        }
      }
    }
    return out;
  });
}

export async function runDisciplinasNoticesForOrg(organizationId: string, now = new Date()): Promise<number> {
  const pendientes = await avisosDeDisciplinasPendientesEnOrg(organizationId, now);
  // Uno por uno, cada uno en sus alcances cortos: un fallo no frena al siguiente.
  for (const p of pendientes) await enviarAvisoDeDisciplinas(organizationId, p.especializacionId, p.position, now);
  return pendientes.length;
}
