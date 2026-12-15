import { asc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import {
  etapasSinCursar,
  planDeAsignacion,
  type HechosDeAsignacion,
  type PedidoDeAsignacion,
} from "@/lib/disciplinas";
import { planDeInscripcionAModulos, type HistoriaDeLaHija } from "@/lib/module-auto-enroll";
import { etapasDelPrograma } from "@/lib/program-order";
import { sincronizarLicenciasDelGrupo } from "@/server/group-licenses";
import { historiaDeLaHija, leerHechos, olvidarExclusion } from "@/server/module-enrollment";

/**
 * 2026-12-15 — Disciplinas (fase 2): asignar a cada alumno UNA rama de una
 * etapa con ramas de la especialización.
 *
 * Una bifurcación son módulos hermanos con la misma `cohort.position`. Ninguna
 * rama inscribe a nadie sola (`planDeInscripcionAModulos`): la asigna una
 * persona con `disciplinas.asignar`, y la hija se crea EXACTAMENTE como la de
 * `inscribirEnModulos` (sin monto, cuotas ni vendedor; licencias del grupo de
 * la rama). Mover de una rama a otra borra la hija vieja solo si no tiene
 * historia (`decidirSalidaDeModulo`), igual que "Sacar de un módulo".
 *
 * Reglas puras en `src/lib/disciplinas.ts`; acá se leen los hechos y se escribe.
 * Una escritura que falla LANZA (la transacción del pedido revierte): el lote
 * es todo o nada, y los errores de validación salen ANTES de escribir.
 */

export type ResultadoDeAsignacion =
  | { ok: true; creadas: number; movidas: number; sinCambios: number; licenciasLiberadas: number }
  | { ok: false; status: 404 | 409 | 422; code: string; message: string; indice?: number };

async function esEspecializacion(organizationId: string, cohortId: string): Promise<boolean> {
  const [fila] = await getDb()
    .select({ isSpecialization: schema.cohort.isSpecialization })
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, cohortId)))
    .limit(1);
  return fila?.isSpecialization === true;
}

/** Las hijas de las madres que pedimos tocar, en cualquier rama: lo único con lo que hay que pesar historia. */
function madresDelPedido(
  madres: HechosDeAsignacion["madres"],
  pedidos: readonly PedidoDeAsignacion[]
): Set<string> {
  const ids = new Set<string>();
  for (const p of pedidos) {
    for (const m of madres) {
      if (p.enrollmentId ? m.enrollmentId === p.enrollmentId : m.contactId === p.contactId) ids.add(m.enrollmentId);
    }
  }
  return ids;
}

/**
 * Asigna (o mueve) a una o varias personas a la rama que se pide, dentro de UNA
 * especialización. `null` = la especialización no existe (404 de la ruta).
 */
export async function asignarDisciplinas(
  organizationId: string,
  especializacionId: string,
  pedidos: readonly PedidoDeAsignacion[]
): Promise<ResultadoDeAsignacion | null> {
  if (!(await esEspecializacion(organizationId, especializacionId))) return null;
  const db = getDb();
  const { hechos, madrePorId } = await leerHechos(db, organizationId, especializacionId, {});

  const ramas = new Set(hechos.bifurcaciones?.flatMap((b) => b.cohortIds) ?? []);
  const madres = hechos.madres.map((m) => ({
    enrollmentId: m.enrollmentId,
    contactId: m.contactId,
    cohortId: especializacionId as string | null,
    enBaja: m.enBaja,
  }));
  const tocadas = madresDelPedido(madres, pedidos);

  // La historia solo se pesa para las hijas en ramas de las personas del pedido.
  const historias: Record<string, HistoriaDeLaHija> = {};
  for (const h of hechos.hijas) {
    if (h.parentEnrollmentId && tocadas.has(h.parentEnrollmentId) && h.cohortId && ramas.has(h.cohortId)) {
      historias[h.id] = await historiaDeLaHija(organizationId, h.id);
    }
  }

  const plan = planDeAsignacion(
    {
      madres,
      bifurcaciones: hechos.bifurcaciones ?? [],
      hijas: hechos.hijas,
      inscripcionesEnRamas: hechos.inscripcionesEnModulos
        .filter((i) => ramas.has(i.cohortId))
        .map((i) => ({ enrollmentId: "", contactId: i.contactId, cohortId: i.cohortId })),
      historias,
    },
    pedidos
  );
  if (!plan.ok) {
    const { status, code, message, indice } = plan.error;
    return { ok: false, status, code, message, indice: pedidos.length > 1 ? indice : undefined };
  }

  const ahora = new Date();
  let creadas = 0;
  let movidas = 0;
  let sinCambios = 0;
  let licenciasLiberadas = 0;
  const nuevas: string[] = [];

  for (const a of plan.acciones) {
    if (a.tipo === "sin_cambios") {
      sinCambios++;
      continue;
    }
    if (a.tipo === "mover") {
      await db
        .delete(schema.enrollment)
        .where(
          scoped(
            schema.enrollment.organizationId,
            organizationId,
            inArray(schema.enrollment.id, a.sacarEnrollmentIds),
            eq(schema.enrollment.parentEnrollmentId, a.parentEnrollmentId)
          )
        );
      movidas++;
      licenciasLiberadas += a.licenciasLiberadas;
    } else {
      creadas++;
    }
    const madre = madrePorId.get(a.parentEnrollmentId);
    if (!madre) throw new Error("Disciplinas — la madre del plan no está entre las leídas");
    const id = newId("enrollment");
    await db.insert(schema.enrollment).values({
      id,
      organizationId,
      contactId: a.contactId,
      cohortId: a.cohortId,
      parentEnrollmentId: a.parentEnrollmentId,
      stageId: madre.stageId,
      enrolledAt: madre.enrolledAt ?? ahora,
      nationalId: madre.nationalId,
      // Sin monto, sin cuotas, sin vendedor: la venta es la madre (FR-003 de 034).
      amount: null,
      installments: null,
      sellerId: null,
    });
    // Una exclusión vieja de esa rama ("lo sacó la coordinación") la pisa la decisión nueva.
    await olvidarExclusion(organizationId, a.parentEnrollmentId, a.cohortId);
    nuevas.push(id);
  }
  if (nuevas.length > 0) await sincronizarLicenciasDelGrupo(organizationId, nuevas);

  return { ok: true, creadas, movidas, sinCambios, licenciasLiberadas };
}

/**
 * Una sola persona, desde su inscripción en la especialización (la MADRE).
 * 404 si no existe, no es de esta organización o no es una madre.
 */
export async function asignarDisciplina(
  organizationId: string,
  madreEnrollmentId: string,
  branchCohortId: string
): Promise<ResultadoDeAsignacion> {
  const [madre] = await getDb()
    .select({
      id: schema.enrollment.id,
      cohortId: schema.enrollment.cohortId,
      parentEnrollmentId: schema.enrollment.parentEnrollmentId,
    })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, madreEnrollmentId)))
    .limit(1);
  const noEncontrada: ResultadoDeAsignacion = {
    ok: false,
    status: 404,
    code: "not_found",
    message: "Inscripción no encontrada",
  };
  if (!madre || !madre.cohortId || madre.parentEnrollmentId !== null) return noEncontrada;
  const r = await asignarDisciplinas(organizationId, madre.cohortId, [
    { enrollmentId: madreEnrollmentId, branchCohortId },
  ]);
  return r ?? noEncontrada;
}

/* ============================================================
 * La vista de cada bifurcación
 * ============================================================ */

export type VistaDeDisciplinasDto = {
  etapas: {
    etapa: number;
    position: number;
    ramas: {
      cohortId: string;
      name: string;
      courseName: string;
      startDate: string | null;
      alumnos: number;
    }[];
    /** Todas las personas activas de la especialización y la rama que cursan (si cursan alguna). */
    alumnos: { enrollmentId: string; contactId: string; name: string; ramaId: string | null }[];
    sinDisciplina: number;
  }[];
  /** Total de personas sin disciplina, sumando las etapas. */
  sinDisciplinaTotal: number;
};

/** `null` = no es una especialización. Sin bifurcaciones devuelve `etapas: []`. */
export async function vistaDeDisciplinas(
  organizationId: string,
  especializacionId: string
): Promise<VistaDeDisciplinasDto | null> {
  if (!(await esEspecializacion(organizationId, especializacionId))) return null;
  const db = getDb();
  const { hechos } = await leerHechos(db, organizationId, especializacionId, {});
  const plan = planDeInscripcionAModulos(hechos);
  if (plan.sinRama.length === 0) return { etapas: [], sinDisciplinaTotal: 0 };

  const cohortes = await db
    .select({
      id: schema.cohort.id,
      name: schema.cohort.name,
      startDate: schema.cohort.startDate,
      courseName: schema.course.name,
    })
    .from(schema.cohort)
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.parentCohortId, especializacionId)))
    .orderBy(asc(schema.cohort.startDate));
  const porId = new Map(cohortes.map((c) => [c.id, c]));

  const etapas = plan.sinRama.map((b) => {
    const activos = hechos.madres.filter((m) => !m.enBaja);
    const alumnos = activos.map((m) => {
      const hija = hechos.hijas.find(
        (h) => h.parentEnrollmentId === m.enrollmentId && h.cohortId !== null && b.cohortIds.includes(h.cohortId)
      );
      return {
        enrollmentId: m.enrollmentId,
        contactId: m.contactId,
        name: m.contactName,
        ramaId: hija?.cohortId ?? null,
      };
    });
    return {
      etapa: b.etapa,
      position: b.position,
      ramas: b.cohortIds.map((id) => {
        const c = porId.get(id);
        return {
          cohortId: id,
          name: c?.name ?? c?.courseName ?? id,
          courseName: c?.courseName ?? "",
          startDate: c?.startDate?.toISOString() ?? null,
          alumnos: alumnos.filter((a) => a.ramaId === id).length,
        };
      }),
      alumnos,
      sinDisciplina: b.alumnos.length,
    };
  });
  return { etapas, sinDisciplinaTotal: etapas.reduce((n, e) => n + e.sinDisciplina, 0) };
}

/* ============================================================
 * Etapas sin cursar, en lote (para los estados del programa)
 * ============================================================ */

/**
 * Por inscripción MADRE, cuántas etapas con ramas no cursa en ninguna. Solo
 * trae las madres con alguna: un programa sin posiciones compartidas no
 * aparece en el mapa (y por eso nada cambia para él).
 */
export async function etapasSinCursarPorMadre(
  organizationId: string,
  madres: readonly { enrollmentId: string; cohortId: string | null }[]
): Promise<Map<string, number>> {
  const salida = new Map<string, number>();
  const conCohorte = madres.filter((m): m is { enrollmentId: string; cohortId: string } => m.cohortId !== null);
  if (conCohorte.length === 0) return salida;
  const db = getDb();
  const especializaciones = [...new Set(conCohorte.map((m) => m.cohortId))];

  const modulos = await db
    .select({
      id: schema.cohort.id,
      parentCohortId: schema.cohort.parentCohortId,
      position: schema.cohort.position,
      startDate: schema.cohort.startDate,
      courseId: schema.cohort.courseId,
    })
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, inArray(schema.cohort.parentCohortId, especializaciones)));
  const conRamas = new Map<string, typeof modulos>();
  for (const m of modulos) {
    if (!m.parentCohortId) continue;
    conRamas.set(m.parentCohortId, [...(conRamas.get(m.parentCohortId) ?? []), m]);
  }
  for (const [id, lista] of conRamas) {
    if (!etapasDelPrograma(lista).some((e) => e.bifurca)) conRamas.delete(id);
  }
  const aMirar = conCohorte.filter((m) => conRamas.has(m.cohortId));
  if (aMirar.length === 0) return salida;

  const hijas = await db
    .select({
      parentEnrollmentId: schema.enrollment.parentEnrollmentId,
      cohortId: schema.enrollment.cohortId,
      courseId: schema.cohort.courseId,
    })
    .from(schema.enrollment)
    .leftJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        inArray(
          schema.enrollment.parentEnrollmentId,
          aMirar.map((m) => m.enrollmentId)
        )
      )
    );
  for (const m of aMirar) {
    const mias = hijas.filter((h) => h.parentEnrollmentId === m.enrollmentId);
    const n = etapasSinCursar(conRamas.get(m.cohortId) ?? [], mias).length;
    if (n > 0) salida.set(m.enrollmentId, n);
  }
  return salida;
}

/** Atajo para UNA madre. */
export async function etapasSinCursarDeMadre(
  organizationId: string,
  madre: { enrollmentId: string; cohortId: string | null }
): Promise<number> {
  return (await etapasSinCursarPorMadre(organizationId, [madre])).get(madre.enrollmentId) ?? 0;
}

/**
 * El NÚMERO DE ETAPA de cada módulo de los programas pedidos, por cohorte
 * (`cohorte:<id>`) y por curso (`curso:<id>`, para el módulo recursado con otra
 * camada). Las ramas de una bifurcación comparten número. Es el mismo ordinal
 * que `modulosConOrdinal`; el portal del alumno lo usa en lugar de contar sobre
 * SU lista (un alumno sin disciplina elegida no tiene el lugar que ocuparía).
 */
export async function ordinalesDeProgramas(
  organizationId: string,
  especializacionIds: readonly string[]
): Promise<Map<string, Map<string, number | null>>> {
  const salida = new Map<string, Map<string, number | null>>();
  const ids = [...new Set(especializacionIds)];
  if (ids.length === 0) return salida;
  const modulos = await getDb()
    .select({
      id: schema.cohort.id,
      parentCohortId: schema.cohort.parentCohortId,
      position: schema.cohort.position,
      startDate: schema.cohort.startDate,
      courseId: schema.cohort.courseId,
    })
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, inArray(schema.cohort.parentCohortId, ids)));
  for (const id of ids) {
    const mios = modulos.filter((m) => m.parentCohortId === id);
    const lugares = new Map<string, number | null>();
    for (const e of etapasDelPrograma(mios)) {
      for (const m of e.modulos) {
        lugares.set(`cohorte:${m.id}`, e.ordinal);
        if (!lugares.has(`curso:${m.courseId}`)) lugares.set(`curso:${m.courseId}`, e.ordinal);
      }
    }
    salida.set(id, lugares);
  }
  return salida;
}
