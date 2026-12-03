import { asc, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { Currency } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { resumenDeCostos, type CategoriaDeCosto, type CostoInput, type ResumenDeMoneda } from "@/lib/cohort-costs";

/**
 * 2026-12-03 — COSTOS de un grupo (pestaña «Costos»): lo que cuesta dictarlo, frente
 * a lo cobrado. Las reglas de qué es un costo válido viven en `src/lib/cohort-costs.ts`
 * (puras); acá solo se lee y se escribe, siempre dentro de la organización.
 *
 * Lo «cobrado» es lo MISMO que ya cuentan Facturación y Finanzas: los pagos no
 * anulados de las inscripciones del grupo, en la moneda de cada pago.
 */

export type CostoDto = {
  id: string;
  category: CategoriaDeCosto;
  teacherId: string | null;
  teacherName: string | null;
  supplier: string | null;
  detail: string | null;
  amount: number;
  currency: Currency;
  invoiceNumber: string | null;
  /** `AAAA-MM-DD`. */
  invoiceDate: string | null;
  paidOn: string | null;
  notes: string | null;
};

export type CostosDelGrupo = {
  costos: CostoDto[];
  resumen: ResumenDeMoneda[];
  /** Para elegir en el formulario: solo el nombre (el costo por hora NO viaja acá). */
  profesores: { id: string; name: string }[];
  /** El profesor asignado al grupo, para precargar el costo del profesor. */
  profesorDelGrupo: { id: string; name: string } | null;
};

type Falla = { ok: false; status: 404 | 422; code: string; message: string };

const e = schema.cohortCost;

function aDto(r: {
  id: string;
  category: string;
  teacherId: string | null;
  teacherName: string | null;
  supplier: string | null;
  detail: string | null;
  amount: number;
  currency: Currency;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  paidOn: string | null;
  notes: string | null;
}): CostoDto {
  return { ...r, category: r.category as CategoriaDeCosto };
}

const columnas = {
  id: e.id,
  category: e.category,
  teacherId: e.teacherId,
  teacherName: schema.teacher.name,
  supplier: e.supplier,
  detail: e.detail,
  amount: e.amount,
  currency: e.currency,
  invoiceNumber: e.invoiceNumber,
  invoiceDate: e.invoiceDate,
  paidOn: e.paidOn,
  notes: e.notes,
};

/** `null` = el grupo no existe en esta organización. */
export async function costosDelGrupo(organizationId: string, cohortId: string): Promise<CostosDelGrupo | null> {
  const db = getDb();
  const [grupo] = await db
    .select({ id: schema.cohort.id, teacherId: schema.cohort.teacherId, teacherName: schema.teacher.name })
    .from(schema.cohort)
    .leftJoin(schema.teacher, eq(schema.cohort.teacherId, schema.teacher.id))
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, cohortId)))
    .limit(1);
  if (!grupo) return null;

  const [filas, profesores, cobrado] = await Promise.all([
    db
      .select(columnas)
      .from(e)
      .leftJoin(schema.teacher, eq(e.teacherId, schema.teacher.id))
      .where(scoped(e.organizationId, organizationId, eq(e.cohortId, cohortId)))
      .orderBy(desc(e.invoiceDate), desc(e.createdAt)),
    db
      .select({ id: schema.teacher.id, name: schema.teacher.name })
      .from(schema.teacher)
      .where(scoped(schema.teacher.organizationId, organizationId))
      .orderBy(asc(schema.teacher.name)),
    db
      .select({
        currency: schema.payment.currency,
        amount: sql<number>`coalesce(sum(${schema.payment.amount}), 0)`.mapWith(Number),
      })
      .from(schema.payment)
      .innerJoin(schema.enrollment, eq(schema.payment.enrollmentId, schema.enrollment.id))
      .where(
        scoped(schema.payment.organizationId, organizationId, eq(schema.enrollment.cohortId, cohortId), isNull(schema.payment.voidedAt))
      )
      .groupBy(schema.payment.currency),
  ]);

  const costos = filas.map(aDto);
  return {
    costos,
    resumen: resumenDeCostos(costos, cobrado),
    profesores,
    profesorDelGrupo: grupo.teacherId && grupo.teacherName ? { id: grupo.teacherId, name: grupo.teacherName } : null,
  };
}

/** El profesor, si viene, tiene que ser de esta organización. */
async function profesorValido(organizationId: string, teacherId: string | null): Promise<Falla | null> {
  if (!teacherId) return null;
  const [t] = await getDb()
    .select({ id: schema.teacher.id })
    .from(schema.teacher)
    .where(scoped(schema.teacher.organizationId, organizationId, eq(schema.teacher.id, teacherId)))
    .limit(1);
  return t ? null : { ok: false, status: 422, code: "profesor_invalido", message: "Ese profesor no existe." };
}

export async function crearCosto(
  organizationId: string,
  cohortId: string,
  input: CostoInput,
  userId: string
): Promise<{ ok: true; id: string } | Falla> {
  const db = getDb();
  const [grupo] = await db
    .select({ id: schema.cohort.id })
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, cohortId)))
    .limit(1);
  if (!grupo) return { ok: false, status: 404, code: "not_found", message: "Grupo no encontrado." };
  const malProfesor = await profesorValido(organizationId, input.teacherId);
  if (malProfesor) return malProfesor;

  const id = newId("cohortCost");
  await db.insert(e).values({ id, organizationId, cohortId, ...input, createdBy: userId });
  return { ok: true, id };
}

export async function actualizarCosto(
  organizationId: string,
  costId: string,
  input: CostoInput
): Promise<{ ok: true } | Falla> {
  const malProfesor = await profesorValido(organizationId, input.teacherId);
  if (malProfesor) return malProfesor;
  const filas = await getDb()
    .update(e)
    .set({ ...input, updatedAt: new Date() })
    .where(scoped(e.organizationId, organizationId, eq(e.id, costId)))
    .returning({ id: e.id });
  return filas.length > 0 ? { ok: true } : { ok: false, status: 404, code: "not_found", message: "Costo no encontrado." };
}

export async function borrarCosto(organizationId: string, costId: string): Promise<{ ok: true } | Falla> {
  const filas = await getDb()
    .delete(e)
    .where(scoped(e.organizationId, organizationId, eq(e.id, costId)))
    .returning({ id: e.id });
  return filas.length > 0 ? { ok: true } : { ok: false, status: 404, code: "not_found", message: "Costo no encontrado." };
}
