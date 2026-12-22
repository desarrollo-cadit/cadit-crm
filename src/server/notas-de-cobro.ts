import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { ordenarNotas, type NotaDeCobroDto } from "@/lib/notas-de-cobro";
import { fechaEnElPasado, hoyEnZona, type RecordatorioAccion } from "@/lib/recordatorios";
import { organizationTimezone } from "@/server/finanzas-periodo";

/**
 * Notas de cobranza de una venta (lectura y escritura). Las reglas son puras y
 * viven en `src/lib/notas-de-cobro.ts`; acá solo se juntan y escriben filas.
 * Quién puede leer o escribir lo decide la ruta (`cobranza.ver` /
 * `facturacion.notas`), no este módulo.
 */

/** Cuántas promesas YA resueltas viajan (las pendientes y las notas sin fecha viajan todas). */
const RESUELTAS_VISIBLES = 20;

const autor = alias(schema.user, "nota_autor");
const resolvio = alias(schema.user, "nota_resolvio");

type Fila = {
  n: typeof schema.billingNote.$inferSelect;
  authorName: string | null;
  doneByName: string | null;
};

function aDto({ n, authorName, doneByName }: Fila): NotaDeCobroDto {
  return {
    id: n.id,
    enrollmentId: n.enrollmentId,
    body: n.body,
    dueDate: n.dueDate,
    createdAt: n.createdAt.toISOString(),
    authorName: authorName ?? null,
    doneAt: n.doneAt?.toISOString() ?? null,
    doneByName: doneByName ?? null,
  };
}

function base() {
  return getDb()
    .select({ n: schema.billingNote, authorName: autor.name, doneByName: resolvio.name })
    .from(schema.billingNote)
    .leftJoin(autor, eq(schema.billingNote.authorUserId, autor.id))
    .leftJoin(resolvio, eq(schema.billingNote.doneByUserId, resolvio.id));
}

async function ventaExiste(organizationId: string, enrollmentId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: schema.enrollment.id })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId)))
    .limit(1);
  return !!row;
}

/**
 * Las notas de la venta y `hoy` (el día de la organización, para marcar las
 * promesas vencidas sin que el cliente adivine la zona). `null` si la venta no
 * es de la organización.
 */
export async function notasDeLaVenta(
  organizationId: string,
  enrollmentId: string,
  now: Date = new Date()
): Promise<{ notes: NotaDeCobroDto[]; today: string } | null> {
  if (!(await ventaExiste(organizationId, enrollmentId))) return null;
  const today = hoyEnZona(now, await organizationTimezone(organizationId));
  const filas = await base().where(
    scoped(schema.billingNote.organizationId, organizationId, eq(schema.billingNote.enrollmentId, enrollmentId))
  );
  const todas = ordenarNotas(filas.map(aDto));
  const vigentes = todas.filter((n) => n.dueDate === null || n.doneAt === null);
  const resueltas = todas.filter((n) => n.dueDate !== null && n.doneAt !== null).slice(0, RESUELTAS_VISIBLES);
  return { notes: ordenarNotas([...vigentes, ...resueltas]), today };
}

async function leerUna(organizationId: string, id: string): Promise<NotaDeCobroDto | null> {
  const [fila] = await base()
    .where(scoped(schema.billingNote.organizationId, organizationId, eq(schema.billingNote.id, id)))
    .limit(1);
  return fila ? aDto(fila) : null;
}

export type ResultadoDeCrearNota =
  | { ok: true; nota: NotaDeCobroDto }
  | { ok: false; error: "not_found" | "fecha_en_el_pasado" };

export async function crearNota(
  organizationId: string,
  enrollmentId: string,
  authorUserId: string,
  body: { body: string; dueDate?: string | null },
  now: Date = new Date()
): Promise<ResultadoDeCrearNota> {
  if (!(await ventaExiste(organizationId, enrollmentId))) return { ok: false, error: "not_found" };
  if (body.dueDate) {
    const timeZone = await organizationTimezone(organizationId);
    if (fechaEnElPasado(body.dueDate, now, timeZone)) return { ok: false, error: "fecha_en_el_pasado" };
  }
  const id = newId("billingNote");
  await getDb().insert(schema.billingNote).values({
    id,
    organizationId,
    enrollmentId,
    authorUserId,
    body: body.body,
    dueDate: body.dueDate ?? null,
    createdAt: now,
  });
  const nota = await leerUna(organizationId, id);
  return nota ? { ok: true, nota } : { ok: false, error: "not_found" };
}

export type ResultadoDeCambiarNota =
  | { ok: true; nota: NotaDeCobroDto | null }
  | { ok: false; error: "not_found" };

/**
 * Dar la promesa por cumplida, reabrirla o borrar la nota. Quien resuelve queda
 * en `done_by_user_id`. Devuelve `nota: null` al borrar.
 */
export async function cambiarNota(
  organizationId: string,
  id: string,
  userId: string,
  accion: RecordatorioAccion,
  now: Date = new Date()
): Promise<ResultadoDeCambiarNota> {
  const db = getDb();
  const donde = scoped(schema.billingNote.organizationId, organizationId, eq(schema.billingNote.id, id));
  if (accion === "eliminar") {
    const borradas = await db.delete(schema.billingNote).where(donde).returning({ id: schema.billingNote.id });
    return borradas.length > 0 ? { ok: true, nota: null } : { ok: false, error: "not_found" };
  }
  const cambios = accion === "hecho" ? { doneAt: now, doneByUserId: userId } : { doneAt: null, doneByUserId: null };
  const tocadas = await db.update(schema.billingNote).set(cambios).where(donde).returning({ id: schema.billingNote.id });
  if (tocadas.length === 0) return { ok: false, error: "not_found" };
  return { ok: true, nota: await leerUna(organizationId, id) };
}
