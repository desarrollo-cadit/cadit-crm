import { and, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { licenciaOcupada } from "@/lib/license-rules";
import { planMarcarLicenciaPropia } from "@/lib/terminos-licencia";
import {
  cuentaParaLicenciasDelGrupo,
  mensajeFaltanLicencias,
  planAsignarAlGrupo,
  planQuitarDelGrupo,
  planSincronizarInscripcion,
  type LicenciaExistente,
} from "@/lib/group-licenses";
import { claveDeStock, MENSAJE_EQUIPO_ARCHIVADO, MENSAJE_EQUIPO_INEXISTENTE } from "@/lib/license-team";
import {
  availableLicenses,
  bloquearStock,
  buscarEquipo,
  softwareDelGrupo,
} from "@/server/licenses";

/**
 * 035 (US1, FR-001..FR-007) — Licencias para todo el grupo de una cohorte:
 * las consultas y las escrituras.
 *
 * Las decisiones (qué convertir, reactivar, insertar o liberar; todo o nada)
 * son PURAS y viven en `src/lib/group-licenses.ts`. Acá se leen los hechos y
 * se escribe lo que el plan dice.
 *
 * Toda validación corre ANTES de escribir: devolver un error no revierte la
 * transacción del pedido, así que un grupo a medio asignar tiene que ser
 * imposible por construcción, no por rollback.
 *
 * Quién es "el grupo": las inscripciones cuyo `cohort_id` es la cohorte y
 * cuyo contacto no está de baja (`archived_at` null). En una especialización
 * eso es el paquete (las madres apuntan a la especialización) y en un módulo,
 * sus hijas (FR-007): no hace falta distinguir.
 */

export type GroupLicenseDto = {
  softwareId: string;
  name: string;
  /** 0089 — El equipo de licencias del que salen las del grupo. */
  teamId: string;
  teamName: string;
  expiresAt: string | null;
  /** Miembros activos del grupo CON la licencia asignada. */
  asignadas: number;
  /** FR-004/FR-016 — Miembros activos SIN ella (se inscribieron sin stock). */
  faltan: number;
};

type Db = ReturnType<typeof getDb>;

async function cohorteConFechas(db: Db, organizationId: string, cohortId: string) {
  const [row] = await db
    .select({
      id: schema.cohort.id,
      startDate: schema.cohort.startDate,
      endDate: schema.cohort.endDate,
    })
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, cohortId)))
    .limit(1);
  return row ?? null;
}

/**
 * Las inscripciones activas del grupo (contacto no dado de baja).
 *
 * 2026-10-23 — Tampoco quien trajo su propia licencia, ni la hija de un
 * módulo cuya madre la trajo (`cuentaParaLicenciasDelGrupo`): asignar al
 * grupo los saltea en vez de fallar, y no figuran como faltantes.
 */
async function miembrosActivos(db: Db, organizationId: string, cohortId: string): Promise<string[]> {
  const madre = alias(schema.enrollment, "madre_del_grupo");
  const rows = await db
    .select({
      id: schema.enrollment.id,
      hadOwnLicense: schema.enrollment.hadOwnLicense,
      parentHadOwnLicense: madre.hadOwnLicense,
    })
    .from(schema.enrollment)
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .leftJoin(madre, eq(madre.id, schema.enrollment.parentEnrollmentId))
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.cohortId, cohortId),
        isNull(schema.contact.archivedAt),
        // Una baja no ocupa lugar en el grupo (ni licencia).
        isNull(schema.enrollment.withdrawnAt)
      )
    );
  return rows
    .filter((r) =>
      cuentaParaLicenciasDelGrupo({
        archived: false,
        hadOwnLicense: r.hadOwnLicense,
        parentHadOwnLicense: Boolean(r.parentHadOwnLicense),
      })
    )
    .map((r) => r.id);
}

/** 2026-10-23 — La inscripción y sus hijas de módulo (si es una madre). */
async function recorrido(db: Db, organizationId: string, enrollmentId: string): Promise<string[]> {
  const hijas = await db
    .select({ id: schema.enrollment.id })
    .from(schema.enrollment)
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.parentEnrollmentId, enrollmentId)
      )
    );
  return [enrollmentId, ...hijas.map((h) => h.id)];
}

/**
 * 2026-10-23 — ¿Se puede marcar "Tenía licencia propia"? Mira las licencias
 * de la inscripción y de sus módulos (`planMarcarLicenciaPropia`): con una
 * individual asignada, no. Las del grupo las libera `sincronizarRecorrido`
 * después de escribir la marca.
 */
export async function verificarMarcaDeLicenciaPropia(
  organizationId: string,
  enrollmentId: string
): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  const db = getDb();
  const ids = await recorrido(db, organizationId, enrollmentId);
  const plan = planMarcarLicenciaPropia(await licenciasDe(db, organizationId, ids));
  return plan.ok ? { ok: true } : { ok: false, mensaje: plan.mensaje };
}

/**
 * 2026-10-23 — Sincroniza las licencias del grupo de la inscripción y de sus
 * módulos. Lo llama el checklist al cambiar "Tenía licencia propia".
 */
export async function sincronizarRecorrido(
  organizationId: string,
  enrollmentId: string
): Promise<{ sinStock: { enrollmentId: string; softwareId: string }[] }> {
  return sincronizarLicenciasDelGrupo(
    organizationId,
    await recorrido(getDb(), organizationId, enrollmentId)
  );
}

/** Las filas de `license` de estas inscripciones, con la ocupación de HOY. */
async function licenciasDe(
  db: Db,
  organizationId: string,
  enrollmentIds: readonly string[],
  softwareId?: string
): Promise<(LicenciaExistente & { enrollmentId: string })[]> {
  if (enrollmentIds.length === 0) return [];
  const rows = await db
    .select({
      id: schema.license.id,
      enrollmentId: schema.license.enrollmentId,
      softwareId: schema.license.softwareId,
      teamId: schema.license.teamId,
      assigned: schema.license.assigned,
      source: schema.license.source,
      expiresAt: schema.license.expiresAt,
      startDate: schema.cohort.startDate,
      endDate: schema.cohort.endDate,
    })
    .from(schema.license)
    .innerJoin(schema.enrollment, eq(schema.license.enrollmentId, schema.enrollment.id))
    .leftJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .where(
      scoped(
        schema.license.organizationId,
        organizationId,
        inArray(schema.license.enrollmentId, [...enrollmentIds]),
        softwareId ? eq(schema.license.softwareId, softwareId) : undefined
      )
    );
  const ahora = new Date();
  // 0090 — El join con la inscripción deja afuera las licencias de profesores
  // (las del grupo solo conocen inscripciones); el flatMap lo dice al tipo.
  return rows.flatMap((r) => (r.enrollmentId ? [{ ...r, enrollmentId: r.enrollmentId }] : [])).map((r) => ({
    id: r.id,
    enrollmentId: r.enrollmentId,
    softwareId: r.softwareId,
    teamId: r.teamId,
    assigned: r.assigned,
    source: r.source,
    ocupa: licenciaOcupada(
      { assigned: r.assigned, expiresAt: r.expiresAt },
      { startDate: r.startDate, endDate: r.endDate },
      ahora
    ),
  }));
}

/** ¿Una licencia nueva de esta cohorte, con este vencimiento, ocuparía stock? */
function descuentaStock(
  cohorte: { startDate: Date | null; endDate: Date | null },
  expiresAt: Date | null
): boolean {
  return licenciaOcupada({ assigned: true, expiresAt }, cohorte);
}

/* ============================================================
 * Lectura — para la cohorte
 * ============================================================ */

/** Los programas del grupo con cuántos los tienen y cuántos no; `null` → 404. */
export async function listarProgramasDelGrupo(
  organizationId: string,
  cohortId: string
): Promise<GroupLicenseDto[] | null> {
  const db = getDb();
  if (!(await cohorteConFechas(db, organizationId, cohortId))) return null;
  const grupo = await softwareDelGrupo(organizationId, [cohortId]);
  if (grupo.length === 0) return [];
  const miembros = await miembrosActivos(db, organizationId, cohortId);
  const licencias = await licenciasDe(db, organizationId, miembros);
  return grupo.map((g) => {
    const asignadas = new Set(
      licencias.filter((l) => l.softwareId === g.softwareId && l.assigned).map((l) => l.enrollmentId)
    ).size;
    return {
      softwareId: g.softwareId,
      name: g.name,
      teamId: g.teamId,
      teamName: g.teamName,
      expiresAt: g.expiresAt?.toISOString() ?? null,
      asignadas,
      faltan: miembros.length - asignadas,
    };
  });
}

/* ============================================================
 * Escritura — asignar y quitar del grupo
 * ============================================================ */

export type GroupLicenseResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      status: 404 | 409 | 422;
      code: "not_found" | "invalid_body" | "ya_en_el_grupo" | "no_stock";
      message: string;
    };

/**
 * FR-001/FR-002/FR-010 — Asigna `softwareId` a todo el grupo: una licencia
 * por miembro activo, todo o nada. Las individuales que ya ocupan pasan a ser
 * del grupo sin descontar otra vez.
 *
 * 0089 — `teamId` es el equipo del que salen TODAS las del grupo: se elige una
 * vez acá, queda en `cohort_group_software.team_id` y lo reusan las altas
 * posteriores, los módulos automáticos y «Mudar». Una individual que ocupaba
 * un asiento de otro equipo pasa a este y pide stock acá.
 */
export async function asignarAlGrupo(
  organizationId: string,
  cohortId: string,
  softwareId: string,
  teamId: string,
  expiresAt: Date | null,
  userId: string
): Promise<GroupLicenseResult<{ asignadas: number; convertidas: number }>> {
  const db = getDb();
  const cohorte = await cohorteConFechas(db, organizationId, cohortId);
  if (!cohorte) {
    return { ok: false, status: 404, code: "not_found", message: "Grupo no encontrado" };
  }
  const equipo = await buscarEquipo(organizationId, teamId);
  if (!equipo || equipo.archived) {
    return {
      ok: false,
      status: 422,
      code: "invalid_body",
      message: equipo ? MENSAJE_EQUIPO_ARCHIVADO : MENSAJE_EQUIPO_INEXISTENTE,
    };
  }
  // En fila con cualquier otra asignación del mismo programa en ese equipo,
  // ANTES de leer el stock y de mirar si ya está: dos clics seguidos no
  // asignan dos veces.
  await bloquearStock(organizationId, [{ teamId, softwareId }]);
  const yaEsta = await softwareDelGrupo(organizationId, [cohortId]);
  if (yaEsta.some((g) => g.softwareId === softwareId)) {
    return {
      ok: false,
      status: 409,
      code: "ya_en_el_grupo",
      message: "Ese programa ya está asignado a este grupo",
    };
  }

  const disponibilidad = await availableLicenses(organizationId, softwareId, teamId);
  if (!disponibilidad) {
    return { ok: false, status: 422, code: "invalid_body", message: "Software inexistente" };
  }

  const miembros = await miembrosActivos(db, organizationId, cohortId);
  const licencias = await licenciasDe(db, organizationId, miembros, softwareId);
  const plan = planAsignarAlGrupo({
    softwareId,
    teamId,
    miembros: miembros.map((enrollmentId) => ({
      enrollmentId,
      licencias: licencias.filter((l) => l.enrollmentId === enrollmentId),
    })),
    disponibles: disponibilidad.available,
    descuentaStock: descuentaStock(cohorte, expiresAt),
  });
  if (!plan.ok) {
    return {
      ok: false,
      status: 409,
      code: "no_stock",
      message: mensajeFaltanLicencias(`${disponibilidad.softwareName} (${equipo.name})`, plan),
    };
  }

  // Desde acá sólo se escribe: todo lo que podía fallar ya se validó.
  const ahora = new Date();
  await db.insert(schema.cohortGroupSoftware).values({
    id: newId("cohortGroupSoftware"),
    organizationId,
    cohortId,
    softwareId,
    teamId,
    expiresAt,
    createdBy: userId,
  });
  if (plan.convertir.length > 0) {
    // FR-010 — La misma fila, ahora del grupo: no se duplica ni se descuenta.
    // El vencimiento del grupo vale para todos (edge case de la spec).
    await db
      .update(schema.license)
      .set({ source: "grupo", expiresAt })
      .where(
        scoped(schema.license.organizationId, organizationId, inArray(schema.license.id, plan.convertir))
      );
  }
  if (plan.reactivar.length > 0) {
    await db
      .update(schema.license)
      .set({ assigned: true, assignedAt: ahora, source: "grupo", expiresAt, teamId })
      .where(
        scoped(schema.license.organizationId, organizationId, inArray(schema.license.id, plan.reactivar))
      );
  }
  if (plan.insertar.length > 0) {
    await db.insert(schema.license).values(
      plan.insertar.map((enrollmentId) => ({
        id: newId("license"),
        organizationId,
        enrollmentId,
        softwareId,
        teamId,
        assigned: true,
        assignedAt: ahora,
        expiresAt,
        source: "grupo" as const,
      }))
    );
  }

  return {
    ok: true,
    data: { asignadas: miembros.length, convertidas: plan.convertir.length },
  };
}

/**
 * FR-005 — Quita el programa del grupo y libera las licencias DEL GRUPO de
 * ese programa en la cohorte (también las de quien esté de baja, y las
 * vencidas). Las individuales no se tocan.
 */
export async function quitarDelGrupo(
  organizationId: string,
  cohortId: string,
  softwareId: string
): Promise<GroupLicenseResult<{ liberadas: number }>> {
  const db = getDb();
  const grupo = await softwareDelGrupo(organizationId, [cohortId]);
  if (!grupo.some((g) => g.softwareId === softwareId)) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Ese programa no está asignado a este grupo",
    };
  }

  const inscripciones = await db
    .select({ id: schema.enrollment.id })
    .from(schema.enrollment)
    .where(
      scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.cohortId, cohortId))
    );
  const licencias = await licenciasDe(
    db,
    organizationId,
    inscripciones.map((i) => i.id),
    softwareId
  );
  const liberar = planQuitarDelGrupo(licencias, softwareId);

  if (liberar.length > 0) {
    await db
      .update(schema.license)
      .set({ assigned: false, assignedAt: null, expiresAt: null })
      .where(scoped(schema.license.organizationId, organizationId, inArray(schema.license.id, liberar)));
  }
  await db
    .delete(schema.cohortGroupSoftware)
    .where(
      scoped(
        schema.cohortGroupSoftware.organizationId,
        organizationId,
        and(
          eq(schema.cohortGroupSoftware.cohortId, cohortId),
          eq(schema.cohortGroupSoftware.softwareId, softwareId)
        )
      )
    );
  return { ok: true, data: { liberadas: liberar.length } };
}

/* ============================================================
 * Sincronización — altas, "Mudar" y bajas
 * ============================================================ */

/**
 * FR-004/FR-006/FR-007 — Lleva las licencias del grupo de cada inscripción a
 * lo que dice su cohorte HOY. Las cuatro puertas que cambian quién está en un
 * grupo la llaman después de escribir:
 *
 * - `createEnrollment` — el alta normal.
 * - `inscribirEnModulos` (034) — las hijas que se crean solas.
 * - `moverModuloDeRecorrido` ("Mudar") — pierde las del grupo viejo y recibe
 *   las del nuevo.
 * - `archiveOrDeleteContact` (la baja) — un contacto de baja no es del grupo,
 *   así que sus licencias del grupo se liberan.
 *
 * Nunca bloquea: sin stock, la inscripción queda igual y el faltante se ve en
 * la cohorte y en la vista de Licencias. Devuelve qué no se pudo dar.
 */
export async function sincronizarLicenciasDelGrupo(
  organizationId: string,
  enrollmentIds: readonly string[]
): Promise<{ sinStock: { enrollmentId: string; softwareId: string }[] }> {
  if (enrollmentIds.length === 0) return { sinStock: [] };
  const db = getDb();
  const madre = alias(schema.enrollment, "madre_a_sincronizar");
  const filas = await db
    .select({
      id: schema.enrollment.id,
      cohortId: schema.enrollment.cohortId,
      archivedAt: schema.contact.archivedAt,
      withdrawnAt: schema.enrollment.withdrawnAt,
      hadOwnLicense: schema.enrollment.hadOwnLicense,
      parentHadOwnLicense: madre.hadOwnLicense,
      startDate: schema.cohort.startDate,
      endDate: schema.cohort.endDate,
    })
    .from(schema.enrollment)
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .leftJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .leftJoin(madre, eq(madre.id, schema.enrollment.parentEnrollmentId))
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        inArray(schema.enrollment.id, [...enrollmentIds])
      )
    );
  if (filas.length === 0) return { sinStock: [] };
  // 2026-10-23 — Quien trajo su licencia queda fuera del grupo igual que una
  // baja (`cuentaParaLicenciasDelGrupo`): sus licencias del grupo se liberan.
  const inscripciones = filas.map((f) => ({
    ...f,
    fueraDelGrupo: !cuentaParaLicenciasDelGrupo({
      archived: f.archivedAt !== null,
      withdrawn: f.withdrawnAt !== null,
      hadOwnLicense: f.hadOwnLicense,
      parentHadOwnLicense: Boolean(f.parentHadOwnLicense),
    }),
  }));

  const cohortIds = [
    ...new Set(inscripciones.flatMap((i) => (i.cohortId && !i.fueraDelGrupo ? [i.cohortId] : []))),
  ];
  const [grupos, licencias] = await Promise.all([
    softwareDelGrupo(organizationId, cohortIds),
    licenciasDe(
      db,
      organizationId,
      inscripciones.map((i) => i.id)
    ),
  ]);
  // Nada del grupo de nadie y nada del grupo que liberar: no hay qué hacer.
  if (grupos.length === 0 && !licencias.some((l) => l.source === "grupo" && l.assigned)) {
    return { sinStock: [] };
  }

  // 0089 — El stock es del equipo de cada programa del grupo: dos cohortes
  // pueden usar el mismo programa desde equipos distintos.
  const stocks = [
    ...new Map(
      grupos.map((g) => [claveDeStock(g.teamId, g.softwareId), { teamId: g.teamId, softwareId: g.softwareId }])
    ).values(),
  ];
  await bloquearStock(organizationId, stocks);
  const libres = new Map<string, number>();
  for (const s of stocks) {
    libres.set(
      claveDeStock(s.teamId, s.softwareId),
      (await availableLicenses(organizationId, s.softwareId, s.teamId))?.available ?? 0
    );
  }

  const sinStock: { enrollmentId: string; softwareId: string }[] = [];
  const ahora = new Date();
  for (const i of inscripciones) {
    const suyo = i.fueraDelGrupo || !i.cohortId ? [] : grupos.filter((g) => g.cohortId === i.cohortId);
    const fechas = { startDate: i.startDate, endDate: i.endDate };
    const grupo = suyo.map((g) => ({
      softwareId: g.softwareId,
      teamId: g.teamId,
      descuentaStock: descuentaStock(fechas, g.expiresAt),
      expiresAt: g.expiresAt,
    }));
    const equipoDe = (softwareId: string) => grupo.find((g) => g.softwareId === softwareId)?.teamId;
    const plan = planSincronizarInscripcion({
      grupo,
      licencias: licencias.filter((l) => l.enrollmentId === i.id),
      disponibles: libres,
    });
    const vence = (softwareId: string) => grupo.find((g) => g.softwareId === softwareId)?.expiresAt ?? null;

    if (plan.liberar.length > 0) {
      await db
        .update(schema.license)
        .set({ assigned: false, assignedAt: null, expiresAt: null })
        .where(
          scoped(schema.license.organizationId, organizationId, inArray(schema.license.id, plan.liberar))
        );
    }
    for (const c of plan.convertir) {
      await db
        .update(schema.license)
        .set({ source: "grupo", expiresAt: vence(c.softwareId) })
        .where(scoped(schema.license.organizationId, organizationId, eq(schema.license.id, c.id)));
    }
    for (const r of plan.reactivar) {
      await db
        .update(schema.license)
        .set({
          assigned: true,
          assignedAt: ahora,
          source: "grupo",
          expiresAt: vence(r.softwareId),
          teamId: equipoDe(r.softwareId),
        })
        .where(scoped(schema.license.organizationId, organizationId, eq(schema.license.id, r.id)));
    }
    if (plan.insertar.length > 0) {
      await db.insert(schema.license).values(
        plan.insertar.map((softwareId) => ({
          id: newId("license"),
          organizationId,
          enrollmentId: i.id,
          softwareId,
          teamId: equipoDe(softwareId)!,
          assigned: true,
          assignedAt: ahora,
          expiresAt: vence(softwareId),
          source: "grupo" as const,
        }))
      );
    }
    // El stock que esta inscripción tomó ya no está para la siguiente.
    for (const g of grupo) {
      const tomo =
        g.descuentaStock &&
        (plan.insertar.includes(g.softwareId) ||
          plan.reactivar.some((r) => r.softwareId === g.softwareId));
      if (tomo) {
        const clave = claveDeStock(g.teamId, g.softwareId);
        libres.set(clave, (libres.get(clave) ?? 0) - 1);
      }
    }
    for (const softwareId of plan.sinStock) sinStock.push({ enrollmentId: i.id, softwareId });
  }
  return { sinStock };
}
