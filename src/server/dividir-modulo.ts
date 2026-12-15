import { count, eq, inArray } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import {
  planDeDivision,
  type ErrorDeDivision,
  type InscripcionDelModulo,
  type ModuloADividir,
  type PedidoDeDivision,
  type PlanDeDivision,
} from "@/lib/dividir-modulo";
import { createCourse } from "@/server/courses";
import { copyAssessments, listAssessments } from "@/server/grading";
import { sincronizarLicenciasDelGrupo } from "@/server/group-licenses";

/**
 * 2026-12-15 — Disciplinas (fase 3): dividir un módulo YA en curso en N ramas.
 * Las reglas (qué se crea, mueve y copia, y qué se rehúsa) viven en
 * `src/lib/dividir-modulo.ts`; acá se lee el módulo, se arma el plan y, si no
 * es un ensayo, se escribe.
 *
 * - `dryRun` devuelve el plan y NO escribe nada (ni los cursos).
 * - La ejecución real es TODO O NADA dentro de la transacción del pedido: ante
 *   cualquier falla LANZA (devolver una `Response` de error no revierte).
 * - Los cursos nuevos (kind `modulo`) pasan por `createCourse`; las
 *   evaluaciones, por `copyAssessments` (el único camino de copia).
 * - Las cohortes nuevas se insertan directo, copiando la fila de la original,
 *   y NO por `createCohort`: ese inscribiría solo a todos los alumnos de la
 *   especialización en el módulo nuevo.
 * - Rastro de auditoría: la respuesta lleva `auditoria` (quién, cuándo, qué
 *   ids) y se deja una línea de log estructurada; no hay tabla de auditoría
 *   general en el repositorio.
 */

export type ResultadoDeDivision =
  | {
      ok: true;
      dryRun: boolean;
      plan: Extract<PlanDeDivision, { ok: true }>;
      aplicado?: {
        ramas: { key: string; cohortId: string; courseId: string; creada: boolean }[];
        auditoria: { actor: string; at: string; moduloOriginalId: string; ramas: string[] };
      };
    }
  | { ok: false; status: ErrorDeDivision["status"]; code: string; message: string; errores: ErrorDeDivision[] };

async function contarPorInscripcion(
  organizationId: string,
  tabla:
    | typeof schema.assessmentResult
    | typeof schema.submission
    | typeof schema.correction
    | typeof schema.assessmentExtension
    | typeof schema.assessmentExtensionRequest
    | typeof schema.certificate,
  enrollmentIds: string[]
): Promise<Map<string, number>> {
  if (enrollmentIds.length === 0) return new Map();
  const filas = await getDb()
    .select({ id: tabla.enrollmentId, n: count() })
    .from(tabla)
    .where(scoped(tabla.organizationId, organizationId, inArray(tabla.enrollmentId, enrollmentIds)))
    .groupBy(tabla.enrollmentId);
  return new Map(filas.map((f) => [f.id, Number(f.n)]));
}

async function contar(
  organizationId: string,
  tabla: PgTable & { organizationId: PgColumn },
  donde: Parameters<typeof scoped>[2]
): Promise<number> {
  const [f] = await getDb()
    .select({ n: count() })
    .from(tabla)
    .where(scoped(tabla.organizationId, organizationId, donde));
  return Number(f?.n ?? 0);
}

/** Lee todo lo que el plan necesita. `null` = el módulo no existe en esta organización. */
export async function leerModuloADividir(
  organizationId: string,
  moduleCohortId: string
): Promise<{ modulo: ModuloADividir; original: typeof schema.cohort.$inferSelect } | null> {
  const db = getDb();
  const [original] = await db
    .select()
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, moduleCohortId)))
    .limit(1);
  if (!original) return null;

  let parentIsSpecialization = false;
  let hermanosEnLaPosicion = 0;
  if (original.parentCohortId) {
    const [padre] = await db
      .select({ isSpecialization: schema.cohort.isSpecialization })
      .from(schema.cohort)
      .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, original.parentCohortId)))
      .limit(1);
    parentIsSpecialization = padre?.isSpecialization === true;
    if (original.position !== null) {
      const hermanos = await db
        .select({ id: schema.cohort.id })
        .from(schema.cohort)
        .where(
          scoped(
            schema.cohort.organizationId,
            organizationId,
            eq(schema.cohort.parentCohortId, original.parentCohortId),
            eq(schema.cohort.position, original.position)
          )
        );
      hermanosEnLaPosicion = hermanos.filter((h) => h.id !== original.id).length;
    }
  }

  const clases = await db
    .select()
    .from(schema.classSession)
    .where(scoped(schema.classSession.organizationId, organizationId, eq(schema.classSession.cohortId, moduleCohortId)));
  const claseIds = new Set(clases.map((c) => c.id));

  const inscripciones = await db
    .select({
      id: schema.enrollment.id,
      contactId: schema.enrollment.contactId,
      firstName: schema.contact.firstName,
      lastName: schema.contact.lastName,
      archivedAt: schema.contact.archivedAt,
    })
    .from(schema.enrollment)
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.cohortId, moduleCohortId)));
  const ids = inscripciones.map((i) => i.id);

  const marcas =
    ids.length === 0
      ? []
      : await db
          .select({ enrollmentId: schema.attendance.enrollmentId, classSessionId: schema.attendance.classSessionId })
          .from(schema.attendance)
          .where(scoped(schema.attendance.organizationId, organizationId, inArray(schema.attendance.enrollmentId, ids)));

  const [resultados, entregas, correcciones, prorrogas, pedidos, certificados] = await Promise.all([
    contarPorInscripcion(organizationId, schema.assessmentResult, ids),
    contarPorInscripcion(organizationId, schema.submission, ids),
    contarPorInscripcion(organizationId, schema.correction, ids),
    contarPorInscripcion(organizationId, schema.assessmentExtension, ids),
    contarPorInscripcion(organizationId, schema.assessmentExtensionRequest, ids),
    contarPorInscripcion(organizationId, schema.certificate, ids),
  ]);

  const enrollments: InscripcionDelModulo[] = inscripciones.map((i) => ({
    id: i.id,
    contactId: i.contactId,
    name: `${i.firstName} ${i.lastName ?? ""}`.trim(),
    enBaja: i.archivedAt !== null,
    marcasEnClases: marcas.filter((m) => m.enrollmentId === i.id && claseIds.has(m.classSessionId)).map((m) => m.classSessionId),
    datosDeEvaluacion:
      (resultados.get(i.id) ?? 0) +
      (entregas.get(i.id) ?? 0) +
      (correcciones.get(i.id) ?? 0) +
      (prorrogas.get(i.id) ?? 0) +
      (pedidos.get(i.id) ?? 0),
    certificados: certificados.get(i.id) ?? 0,
  }));

  const [assessmentsCount, exclusiones, accesosOffline, recursos, avisos, costos] = await Promise.all([
    contar(organizationId, schema.assessment, eq(schema.assessment.cohortId, moduleCohortId)),
    contar(organizationId, schema.moduleExclusion, eq(schema.moduleExclusion.moduleCohortId, moduleCohortId)),
    contar(organizationId, schema.offlineCourseAccess, eq(schema.offlineCourseAccess.cohortId, moduleCohortId)),
    contar(organizationId, schema.resource, eq(schema.resource.cohortId, moduleCohortId)),
    contar(organizationId, schema.announcement, eq(schema.announcement.cohortId, moduleCohortId)),
    contar(organizationId, schema.cohortCost, eq(schema.cohortCost.cohortId, moduleCohortId)),
  ]);

  return {
    original,
    modulo: {
      cohortId: moduleCohortId,
      parentCohortId: original.parentCohortId,
      parentIsSpecialization,
      position: original.position,
      hermanosEnLaPosicion,
      classes: clases.map((c) => ({
        id: c.id,
        number: c.number,
        date: c.date.toISOString(),
        canceled: c.canceledAt !== null,
        hasRecording: c.recordingUrl !== null,
        teacherId: c.teacherId,
      })),
      enrollments,
      assessmentsCount,
      exclusiones,
      accesosOffline,
      materialDelGrupo: recursos + avisos,
      costos,
    },
  };
}

function fallo(errores: ErrorDeDivision[]): ResultadoDeDivision {
  const primero = errores[0]!;
  return { ok: false, status: primero.status, code: primero.code, message: primero.message, errores };
}

/** Los cursos que ya existen: de esta organización y de tipo módulo. */
async function validarCursos(organizationId: string, pedido: PedidoDeDivision): Promise<ErrorDeDivision[]> {
  const ids = pedido.branches.flatMap((b) => ("id" in b.course ? [b.course.id] : []));
  const errores: ErrorDeDivision[] = [];
  if (ids.length > 0) {
    const filas = await getDb()
      .select({ id: schema.course.id, kind: schema.course.kind })
      .from(schema.course)
      .where(scoped(schema.course.organizationId, organizationId, inArray(schema.course.id, ids)));
    const porId = new Map(filas.map((f) => [f.id, f]));
    for (const id of ids) {
      const c = porId.get(id);
      if (!c) errores.push({ status: 404, code: "curso_no_encontrado", message: `El curso ${id} no existe.` });
      else if (c.kind !== "modulo") {
        errores.push({ status: 422, code: "curso_no_es_modulo", message: `El curso ${id} no es de tipo módulo.` });
      }
    }
  }
  const profesores = pedido.branches.flatMap((b) => (b.teacherId ? [b.teacherId] : []));
  if (profesores.length > 0) {
    const filas = await getDb()
      .select({ id: schema.teacher.id })
      .from(schema.teacher)
      .where(scoped(schema.teacher.organizationId, organizationId, inArray(schema.teacher.id, profesores)));
    const hay = new Set(filas.map((f) => f.id));
    for (const id of profesores) {
      if (!hay.has(id)) errores.push({ status: 404, code: "profesor_no_encontrado", message: `El profesor ${id} no existe.` });
    }
  }
  return errores;
}

/**
 * `null` = el módulo no existe (404 de la ruta). Con `dryRun` (default de la
 * ruta) no escribe nada. Una escritura que falla LANZA.
 */
export async function dividirModuloEnDisciplinas(
  organizationId: string,
  moduleCohortId: string,
  spec: PedidoDeDivision,
  opciones: { dryRun: boolean; actor?: string }
): Promise<ResultadoDeDivision | null> {
  const leido = await leerModuloADividir(organizationId, moduleCohortId);
  if (!leido) return null;
  const { modulo, original } = leido;

  const plan = planDeDivision(modulo, spec);
  if (!plan.ok) return fallo(plan.errores);
  const erroresDeCatalogo = await validarCursos(organizationId, spec);
  if (erroresDeCatalogo.length > 0) return fallo(erroresDeCatalogo);
  if (opciones.dryRun) return { ok: true, dryRun: true, plan };

  const db = getDb();
  const ahora = new Date();

  // ---- 1. Los cursos (solo los que no existen) ----
  const [cursoOriginal] = await db
    .select()
    .from(schema.course)
    .where(scoped(schema.course.organizationId, organizationId, eq(schema.course.id, original.courseId)))
    .limit(1);
  const cursoDeRama = new Map<string, string>();
  for (const r of plan.ramas) {
    if (r.courseId) {
      cursoDeRama.set(r.key, r.courseId);
      continue;
    }
    const creado = await createCourse(organizationId, {
      name: r.cursoNuevo!,
      kind: "modulo",
      categoryId: cursoOriginal?.categoryId ?? null,
      level: cursoOriginal?.level ?? null,
      modality: cursoOriginal?.modality ?? null,
      published: cursoOriginal?.published ?? true,
      grantsCertificate: cursoOriginal?.grantsCertificate ?? true,
      minAttendancePct: cursoOriginal?.minAttendancePct ?? null,
    });
    if (!creado.ok) throw new Error(`Dividir módulo — no se pudo crear el curso "${r.cursoNuevo}": ${creado.message}`);
    cursoDeRama.set(r.key, creado.id);
  }

  // ---- 2. La original pasa a ser la primera rama ----
  const [primera, ...nuevas] = plan.ramas;
  if (!primera) throw new Error("Dividir módulo — el plan no tiene ramas");
  await db
    .update(schema.cohort)
    .set({
      name: primera.name,
      courseId: cursoDeRama.get(primera.key)!,
      ...(primera.teacherId !== undefined ? { teacherId: primera.teacherId } : {}),
      updatedAt: ahora,
    })
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, moduleCohortId)));

  // Lo que se copia a cada rama nueva.
  const clases = await db
    .select()
    .from(schema.classSession)
    .where(scoped(schema.classSession.organizationId, organizationId, eq(schema.classSession.cohortId, moduleCohortId)));
  const softwareDeLaOriginal = await db
    .select()
    .from(schema.cohortSoftware)
    .where(scoped(schema.cohortSoftware.organizationId, organizationId, eq(schema.cohortSoftware.cohortId, moduleCohortId)));
  const licenciasDelGrupo = await db
    .select()
    .from(schema.cohortGroupSoftware)
    .where(scoped(schema.cohortGroupSoftware.organizationId, organizationId, eq(schema.cohortGroupSoftware.cohortId, moduleCohortId)));
  const recesos = await db
    .select()
    .from(schema.recess)
    .where(scoped(schema.recess.organizationId, organizationId, eq(schema.recess.cohortId, moduleCohortId)));
  const evaluaciones = nuevas.some((r) => r.copiaEvaluaciones) ? await listAssessments(organizationId, moduleCohortId) : [];
  const plazos = new Map(evaluaciones.map((a) => [a.id, a.dueAt ?? null]));

  const aplicadas: { key: string; cohortId: string; courseId: string; creada: boolean }[] = [
    { key: primera.key, cohortId: moduleCohortId, courseId: cursoDeRama.get(primera.key)!, creada: false },
  ];
  const inscripcionesMovidas: string[] = [];

  for (const r of nuevas) {
    const cohortId = newId("cohort");
    const courseId = cursoDeRama.get(r.key)!;
    await db.insert(schema.cohort).values({
      ...original,
      id: cohortId,
      courseId,
      name: r.name,
      teacherId: r.teacherId ?? null,
      // Del grupo original; cada disciplina arma el suyo.
      whatsappGroupLink: null,
      autodeskId: null,
      createdAt: ahora,
      updatedAt: ahora,
    });
    if (softwareDeLaOriginal.length > 0) {
      await db.insert(schema.cohortSoftware).values(
        softwareDeLaOriginal.map((s) => ({ organizationId, cohortId, softwareId: s.softwareId }))
      );
    }
    for (const g of licenciasDelGrupo) {
      await db.insert(schema.cohortGroupSoftware).values({ ...g, id: newId("cohortGroupSoftware"), cohortId, createdAt: ahora });
    }
    for (const rc of recesos) {
      await db.insert(schema.recess).values({ ...rc, id: newId("recess"), cohortId, createdAt: ahora });
    }

    // Las clases: copia exacta (número, fecha, horario, tema, estado), sin profesor suplente. La
    // grabación viaja como enlace MANUAL: la clase era común, así que quien la veía sigue viéndola, y
    // un enlace manual nunca lo pisa la sincronización con Zoom (la adjudicación de Zoom no se duplica).
    const claseNueva = new Map<string, string>();
    for (const c of clases) {
      const id = newId("classSession");
      claseNueva.set(c.id, id);
      await db.insert(schema.classSession).values({
        ...c,
        id,
        cohortId,
        teacherId: null,
        recordingUrl: c.recordingUrl,
        recordingSource: c.recordingUrl ? "manual" : null,
        rescheduledFromId: null,
        createdAt: ahora,
        updatedAt: ahora,
      });
    }
    for (const c of clases) {
      if (c.rescheduledFromId && claseNueva.has(c.rescheduledFromId)) {
        await db
          .update(schema.classSession)
          .set({ rescheduledFromId: claseNueva.get(c.rescheduledFromId)! })
          .where(scoped(schema.classSession.organizationId, organizationId, eq(schema.classSession.id, claseNueva.get(c.id)!)));
      }
    }

    // Las inscripciones se re-apuntan (mismo id, misma madre) y llevan su asistencia a la copia.
    await db
      .update(schema.enrollment)
      .set({ cohortId })
      .where(scoped(schema.enrollment.organizationId, organizationId, inArray(schema.enrollment.id, r.enrollmentIds)));
    inscripcionesMovidas.push(...r.enrollmentIds);

    const porClase = new Map<string, string[]>();
    for (const m of r.marcasAMover) porClase.set(m.claseId, [...(porClase.get(m.claseId) ?? []), m.enrollmentId]);
    for (const [claseId, enrollmentIds] of porClase) {
      const destino = claseNueva.get(claseId);
      if (!destino) throw new Error(`Dividir módulo — la clase ${claseId} no tiene copia`);
      await db
        .update(schema.attendance)
        .set({ classSessionId: destino })
        .where(
          scoped(
            schema.attendance.organizationId,
            organizationId,
            eq(schema.attendance.classSessionId, claseId),
            inArray(schema.attendance.enrollmentId, enrollmentIds)
          )
        );
    }

    if (r.copiaEvaluaciones) {
      const copia = await copyAssessments(organizationId, moduleCohortId, cohortId, { plazos });
      if (!copia.ok) throw new Error(`Dividir módulo — no se pudieron copiar las evaluaciones: ${copia.message}`);
    }
    aplicadas.push({ key: r.key, cohortId, courseId, creada: true });
  }

  // ---- 3. Verificación final: nada de lo mudado queda en la original ----
  if (inscripcionesMovidas.length > 0) {
    const [resto] = await db
      .select({ n: count() })
      .from(schema.attendance)
      .innerJoin(schema.classSession, eq(schema.attendance.classSessionId, schema.classSession.id))
      .where(
        scoped(
          schema.attendance.organizationId,
          organizationId,
          eq(schema.classSession.cohortId, moduleCohortId),
          inArray(schema.attendance.enrollmentId, inscripcionesMovidas)
        )
      );
    if (Number(resto?.n ?? 0) > 0) throw new Error("Dividir módulo — quedaron marcas de asistencia de personas mudadas en la cohorte original");
  }
  await sincronizarLicenciasDelGrupo(organizationId, inscripcionesMovidas);

  const auditoria = {
    actor: opciones.actor ?? "desconocido",
    at: ahora.toISOString(),
    moduloOriginalId: moduleCohortId,
    ramas: aplicadas.map((a) => a.cohortId),
  };
  console.info("[dividir-modulo]", JSON.stringify({ organizationId, ...auditoria }));
  return { ok: true, dryRun: false, plan, aplicado: { ramas: aplicadas, auditoria } };
}
