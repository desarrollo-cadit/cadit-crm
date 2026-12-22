import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { hoyEnZona } from "@/lib/recordatorios";
import { reglaDeNotaDeCredito, type NotaDeCreditoDto, type NotaDeCreditoInput } from "@/lib/notas-de-credito";
import { organizationTimezone } from "@/server/finanzas-periodo";

/**
 * Notas de crédito (anulan una factura). Quién puede emitir o leer lo decide la
 * ruta (`facturacion.editar` / `cobranza.ver`), no este módulo.
 *
 * Emitir hace dos cosas en la MISMA transacción del pedido: guarda la nota con
 * los datos de la factura que anula y deja la venta sin factura (número, emisora
 * y fecha vacíos), así que vuelve a Pendientes. En una venta de empresa la
 * factura es una sola para todos los alumnos del grupo: se anula en todos.
 */

type Fallo = { ok: false; status: number; code: string; message: string };

const autor = alias(schema.user, "nc_autor");

export async function emitirNotaDeCredito(
  organizationId: string,
  enrollmentId: string,
  input: NotaDeCreditoInput,
  actorId: string
): Promise<{ ok: true; nota: NotaDeCreditoDto; alumnosLiberados: number } | Fallo> {
  const db = getDb();
  const [e] = await db
    .select({
      id: schema.enrollment.id,
      cohortId: schema.enrollment.cohortId,
      companyId: schema.enrollment.companyId,
      parentEnrollmentId: schema.enrollment.parentEnrollmentId,
      invoiceNumber: schema.enrollment.invoiceNumber,
      invoiceDate: schema.enrollment.invoiceDate,
      issuingCompanyId: schema.enrollment.issuingCompanyId,
    })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId)))
    .limit(1);
  if (!e) return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  if (e.parentEnrollmentId) {
    return {
      ok: false,
      status: 422,
      code: "factura_en_la_madre",
      message: "Esta inscripción es de un módulo: la factura se anula en la inscripción principal.",
    };
  }

  const hoy = hoyEnZona(new Date(), await organizationTimezone(organizationId));
  const regla = reglaDeNotaDeCredito({
    invoiceNumber: e.invoiceNumber,
    invoiceDate: e.invoiceDate,
    issuedOn: input.issuedOn,
    hoy,
  });
  if (!regla.ok) return { ok: false, status: 422, code: regla.code, message: regla.message };

  const numeroFactura = e.invoiceNumber!.trim();
  const ahora = new Date();

  // La misma factura puede cubrir a varios alumnos de una empresa en el grupo.
  const mismas = e.companyId && e.cohortId
    ? await db
        .select({ id: schema.enrollment.id })
        .from(schema.enrollment)
        .where(
          scoped(
            schema.enrollment.organizationId,
            organizationId,
            eq(schema.enrollment.cohortId, e.cohortId),
            eq(schema.enrollment.companyId, e.companyId),
            sql`lower(btrim(${schema.enrollment.invoiceNumber})) = lower(${numeroFactura})`
          )
        )
    : [];
  const ids = [...new Set([e.id, ...mismas.map((m) => m.id)])];

  const id = newId("creditNote");
  const [fila] = await db
    .insert(schema.creditNote)
    .values({
      id,
      organizationId,
      enrollmentId,
      number: input.number.trim(),
      issuedOn: input.issuedOn,
      reason: input.reason?.trim() ? input.reason.trim() : null,
      invoiceNumber: numeroFactura,
      invoiceDate: e.invoiceDate,
      issuingCompanyId: e.issuingCompanyId,
      createdBy: actorId,
    })
    .returning();
  if (!fila) throw new Error("nota de crédito: no se pudo guardar");

  for (const eid of ids) {
    await db
      .update(schema.enrollment)
      .set({
        invoiceNumber: null,
        issuingCompanyId: null,
        invoiceDate: null,
        invoiceRecordedAt: ahora,
        invoiceRecordedBy: actorId,
        updatedAt: ahora,
      })
      .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, eid)));
  }

  const [lista] = await notasDeCreditoDeLaVenta(organizationId, enrollmentId, id);
  if (!lista) throw new Error("nota de crédito: no se pudo leer");
  return { ok: true, nota: lista, alumnosLiberados: ids.length };
}

/** Las notas de una venta, la más reciente primero (o solo `soloId`). */
export async function notasDeCreditoDeLaVenta(
  organizationId: string,
  enrollmentId: string,
  soloId?: string
): Promise<NotaDeCreditoDto[]> {
  const n = schema.creditNote;
  const filas = await getDb()
    .select({
      n,
      emisora: schema.issuingCompany.legalName,
      authorName: autor.name,
    })
    .from(n)
    .leftJoin(schema.issuingCompany, eq(n.issuingCompanyId, schema.issuingCompany.id))
    .leftJoin(autor, eq(n.createdBy, autor.id))
    .where(
      scoped(
        n.organizationId,
        organizationId,
        and(eq(n.enrollmentId, enrollmentId), soloId ? eq(n.id, soloId) : undefined)
      )
    )
    .orderBy(desc(n.createdAt));
  return filas.map(({ n: x, emisora, authorName }) => ({
    id: x.id,
    enrollmentId: x.enrollmentId,
    number: x.number,
    issuedOn: x.issuedOn,
    reason: x.reason,
    invoiceNumber: x.invoiceNumber,
    invoiceDate: x.invoiceDate,
    emisora: emisora ?? null,
    createdAt: x.createdAt.toISOString(),
    authorName: authorName ?? null,
  }));
}
