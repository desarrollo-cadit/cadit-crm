import { asc, count, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { Currency } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { toMajor } from "@/lib/money";
import { hoyEnZona, vigenteEn, type Promocion, type PromocionInput } from "@/lib/promociones";
import { classInstant } from "@/lib/schedule-time";
import { sniffImageMime } from "@/server/course-image";
import { MEDIA_LIMITS, deleteMediaFile, readMediaFile, saveMediaFile } from "@/server/whatsapp/media";

/**
 * Promociones: lectura y escritura. Las reglas (vigencia inclusiva, qué gana,
 * alcance) viven en `src/lib/promociones.ts`; acá solo hay base de datos.
 *
 * La imagen del popup vive en el volumen local (`MEDIA_DIR`), igual que la
 * portada de un curso: sin S3/R2 (constitución II).
 */

type Row = typeof schema.promotion.$inferSelect;

const assetId = (promotionId: string) => `promo-image-${promotionId}`;

/** La zona de la organización; sin dato, la de la academia. */
async function zonaDeLaOrganizacion(organizationId: string): Promise<string> {
  const rows = await getDb()
    .select({ timezone: schema.organization.timezone })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  return rows[0]?.timezone ?? "America/Montevideo";
}

/** URL pública de la imagen del popup; el `?v=` cambia con cada subida. */
export function promotionImagePublicUrl(promotionId: string, version: number): string {
  const base = getEnv().APP_BASE_URL.replace(/\/+$/, "");
  return `${base}/api/public/promotions/${encodeURIComponent(promotionId)}/image?v=${version}`;
}

/* ============================================================
 * Lectura para la regla de precio
 * ============================================================ */

function aRegla(row: Row, courseIds: string[]): Promocion {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    discountPct: row.discountPct,
    discountAmount: row.discountAmount,
    currency: row.currency,
    scope: row.scope,
    categoryId: row.categoryId,
    courseIds,
    startDate: row.startDate,
    endDate: row.endDate,
    active: row.active,
  };
}

async function cursosDe(organizationId: string, promotionIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (promotionIds.length === 0) return map;
  const rows = await getDb()
    .select({ promotionId: schema.promotionCourse.promotionId, courseId: schema.promotionCourse.courseId })
    .from(schema.promotionCourse)
    .where(scoped(schema.promotionCourse.organizationId, organizationId, inArray(schema.promotionCourse.promotionId, promotionIds)));
  for (const r of rows) {
    const list = map.get(r.promotionId) ?? [];
    list.push(r.courseId);
    map.set(r.promotionId, list);
  }
  return map;
}

/**
 * Las promociones VIGENTES hoy (activas y con `hoy` dentro de [inicio, fin],
 * ambos inclusivos), con el día calculado en la zona de la organización.
 */
export async function promocionesVigentes(
  organizationId: string,
  ahora: Date = new Date()
): Promise<{ hoy: string; timeZone: string; promociones: Promocion[]; filas: Row[] }> {
  const timeZone = await zonaDeLaOrganizacion(organizationId);
  const hoy = hoyEnZona(ahora, timeZone);
  const filas = await getDb()
    .select()
    .from(schema.promotion)
    .where(
      scoped(
        schema.promotion.organizationId,
        organizationId,
        eq(schema.promotion.active, true),
        lte(schema.promotion.startDate, hoy),
        gte(schema.promotion.endDate, hoy)
      )
    )
    .orderBy(asc(schema.promotion.endDate), asc(schema.promotion.id));
  const cursos = await cursosDe(
    organizationId,
    filas.filter((f) => f.scope === "courses").map((f) => f.id)
  );
  return { hoy, timeZone, promociones: filas.map((f) => aRegla(f, cursos.get(f.id) ?? [])), filas };
}

/* ============================================================
 * Pantalla de Configuración (staff)
 * ============================================================ */

export type PromotionDto = PromocionInput & {
  id: string;
  /** NULL = sin imagen. Cambia con cada subida. */
  imageVersion: number | null;
  /** Inscripciones cobradas con esta promoción: si hay, no se puede borrar. */
  salesCount: number;
  /** vigente = en fecha y activa; programada = empieza después; vencida = ya pasó; inactiva = apagada. */
  status: "vigente" | "programada" | "vencida" | "inactiva";
  createdAt: string;
};

function estadoDe(row: Row, hoy: string): PromotionDto["status"] {
  if (!row.active) return "inactiva";
  if (vigenteEn(row, hoy)) return "vigente";
  return row.startDate > hoy ? "programada" : "vencida";
}

export async function listPromotions(
  organizationId: string,
  ahora: Date = new Date()
): Promise<{ today: string; promotions: PromotionDto[] }> {
  const db = getDb();
  const today = hoyEnZona(ahora, await zonaDeLaOrganizacion(organizationId));
  const rows = await db
    .select()
    .from(schema.promotion)
    .where(scoped(schema.promotion.organizationId, organizationId))
    .orderBy(asc(schema.promotion.startDate), asc(schema.promotion.id));
  const cursos = await cursosDe(
    organizationId,
    rows.filter((r) => r.scope === "courses").map((r) => r.id)
  );
  const ids = rows.map((r) => r.id);
  const ventas =
    ids.length === 0
      ? []
      : await db
          .select({ promotionId: schema.enrollment.promotionId, n: count() })
          .from(schema.enrollment)
          .where(scoped(schema.enrollment.organizationId, organizationId, inArray(schema.enrollment.promotionId, ids)))
          .groupBy(schema.enrollment.promotionId);
  const ventasPorPromo = new Map(ventas.map((v) => [v.promotionId, Number(v.n)]));

  return {
    today,
    promotions: rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      discountPct: r.discountPct,
      discountAmount: r.discountAmount,
      currency: r.currency,
      scope: r.scope,
      categoryId: r.categoryId,
      courseIds: cursos.get(r.id) ?? [],
      startDate: r.startDate,
      endDate: r.endDate,
      active: r.active,
      popupTitle: r.popupTitle,
      ctaUrl: r.ctaUrl,
      ctaLabel: r.ctaLabel,
      imageVersion: r.imageVersion,
      salesCount: ventasPorPromo.get(r.id) ?? 0,
      status: estadoDe(r, today),
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

type Fallo = { ok: false; status: 404 | 409 | 422; code: string; message: string };
export type PromotionResult = { ok: true; id: string } | Fallo;

/** Que la categoría y los cursos elegidos existan en ESTA organización. */
async function verificarAlcance(organizationId: string, input: PromocionInput): Promise<Fallo | null> {
  const db = getDb();
  if (input.scope === "category" && input.categoryId) {
    const [c] = await db
      .select({ id: schema.courseCategory.id })
      .from(schema.courseCategory)
      .where(scoped(schema.courseCategory.organizationId, organizationId, eq(schema.courseCategory.id, input.categoryId)))
      .limit(1);
    if (!c) return { ok: false, status: 422, code: "invalid_body", message: "Esa categoría no existe." };
  }
  if (input.scope === "courses" && input.courseIds.length > 0) {
    const encontrados = await db
      .select({ id: schema.course.id })
      .from(schema.course)
      .where(scoped(schema.course.organizationId, organizationId, inArray(schema.course.id, input.courseIds)));
    if (encontrados.length !== input.courseIds.length) {
      return { ok: false, status: 422, code: "invalid_body", message: "Alguno de los cursos elegidos no existe." };
    }
  }
  return null;
}

function valores(input: PromocionInput) {
  return {
    name: input.name,
    kind: input.kind,
    discountPct: input.discountPct,
    discountAmount: input.discountAmount,
    currency: input.currency,
    scope: input.scope,
    categoryId: input.categoryId,
    startDate: input.startDate,
    endDate: input.endDate,
    active: input.active,
    popupTitle: input.popupTitle,
    ctaUrl: input.ctaUrl,
    ctaLabel: input.ctaLabel,
  };
}

async function reemplazarCursos(organizationId: string, promotionId: string, courseIds: string[]) {
  const db = getDb();
  await db
    .delete(schema.promotionCourse)
    .where(scoped(schema.promotionCourse.organizationId, organizationId, eq(schema.promotionCourse.promotionId, promotionId)));
  if (courseIds.length > 0) {
    await db
      .insert(schema.promotionCourse)
      .values(courseIds.map((courseId) => ({ organizationId, promotionId, courseId })));
  }
}

export async function createPromotion(organizationId: string, input: PromocionInput): Promise<PromotionResult> {
  const fallo = await verificarAlcance(organizationId, input);
  if (fallo) return fallo;
  const id = newId("promotion");
  await getDb()
    .insert(schema.promotion)
    .values({ id, organizationId, ...valores(input) });
  await reemplazarCursos(organizationId, id, input.courseIds);
  return { ok: true, id };
}

export async function updatePromotion(
  organizationId: string,
  id: string,
  input: PromocionInput
): Promise<PromotionResult> {
  const fallo = await verificarAlcance(organizationId, input);
  if (fallo) return fallo;
  const [row] = await getDb()
    .update(schema.promotion)
    .set({ ...valores(input), updatedAt: new Date() })
    .where(scoped(schema.promotion.organizationId, organizationId, eq(schema.promotion.id, id)))
    .returning({ id: schema.promotion.id });
  if (!row) return { ok: false, status: 404, code: "not_found", message: "Promoción no encontrada" };
  await reemplazarCursos(organizationId, id, input.courseIds);
  return { ok: true, id };
}

export async function setPromotionActive(
  organizationId: string,
  id: string,
  active: boolean
): Promise<PromotionResult> {
  const [row] = await getDb()
    .update(schema.promotion)
    .set({ active, updatedAt: new Date() })
    .where(scoped(schema.promotion.organizationId, organizationId, eq(schema.promotion.id, id)))
    .returning({ id: schema.promotion.id });
  if (!row) return { ok: false, status: 404, code: "not_found", message: "Promoción no encontrada" };
  return { ok: true, id };
}

/** Borra una promoción SIN ventas; con ventas se desactiva (409). */
export async function deletePromotion(organizationId: string, id: string): Promise<PromotionResult> {
  const db = getDb();
  const [existente] = await db
    .select({ id: schema.promotion.id })
    .from(schema.promotion)
    .where(scoped(schema.promotion.organizationId, organizationId, eq(schema.promotion.id, id)))
    .limit(1);
  if (!existente) return { ok: false, status: 404, code: "not_found", message: "Promoción no encontrada" };

  const [ventas] = await db
    .select({ n: count() })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.promotionId, id)));
  if (Number(ventas?.n ?? 0) > 0) {
    return {
      ok: false,
      status: 409,
      code: "promocion_con_ventas",
      message: "Esta promoción ya tiene inscripciones cobradas con su descuento: no se puede borrar. Podés desactivarla.",
    };
  }
  await db
    .delete(schema.promotion)
    .where(scoped(schema.promotion.organizationId, organizationId, eq(schema.promotion.id, id)));
  await deleteMediaFile(organizationId, assetId(id)).catch(() => undefined);
  return { ok: true, id };
}

/* ============================================================
 * Imagen del popup
 * ============================================================ */

export type SavePromotionImageResult =
  | { ok: true; imageVersion: number }
  | { ok: false; status: 404 | 422; code: "not_found" | "invalid_body"; message: string };

export async function savePromotionImage(
  organizationId: string,
  id: string,
  file: { mimeType: string; sizeBytes: number; data: Buffer }
): Promise<SavePromotionImageResult> {
  const limit = MEDIA_LIMITS.image;
  if (!limit.mimes.test(file.mimeType) || file.sizeBytes > limit.maxBytes) {
    return { ok: false, status: 422, code: "invalid_body", message: `Se espera ${limit.label}` };
  }
  // El tipo declarado no alcanza: se mira el contenido real del archivo.
  if (!sniffImageMime(file.data)) {
    return { ok: false, status: 422, code: "invalid_body", message: `Se espera ${limit.label}` };
  }
  const db = getDb();
  const where = scoped(schema.promotion.organizationId, organizationId, eq(schema.promotion.id, id));
  const [row] = await db.select({ id: schema.promotion.id }).from(schema.promotion).where(where).limit(1);
  if (!row) return { ok: false, status: 404, code: "not_found", message: "Promoción no encontrada" };

  await saveMediaFile(organizationId, assetId(id), file.data);
  const imageVersion = Date.now();
  await db.update(schema.promotion).set({ imageVersion, updatedAt: new Date() }).where(where);
  return { ok: true, imageVersion };
}

export async function removePromotionImage(organizationId: string, id: string): Promise<PromotionResult> {
  const where = scoped(schema.promotion.organizationId, organizationId, eq(schema.promotion.id, id));
  const [row] = await getDb()
    .update(schema.promotion)
    .set({ imageVersion: null, updatedAt: new Date() })
    .where(where)
    .returning({ id: schema.promotion.id });
  if (!row) return { ok: false, status: 404, code: "not_found", message: "Promoción no encontrada" };
  await deleteMediaFile(organizationId, assetId(id)).catch(() => undefined);
  return { ok: true, id };
}

/** `null` si la promoción no es de la organización o no tiene imagen. */
export async function readPromotionImage(
  organizationId: string,
  id: string
): Promise<{ data: Buffer; mimeType: string } | null> {
  if (!/^[\w.-]+$/.test(id)) return null;
  const [row] = await getDb()
    .select({ imageVersion: schema.promotion.imageVersion })
    .from(schema.promotion)
    .where(scoped(schema.promotion.organizationId, organizationId, eq(schema.promotion.id, id)))
    .limit(1);
  if (!row || row.imageVersion === null) return null;
  const data = await readMediaFile(organizationId, assetId(id)).catch(() => null);
  if (!data) return null;
  const mimeType = sniffImageMime(data);
  return mimeType ? { data, mimeType } : null;
}

/* ============================================================
 * Superficie pública (la web)
 * ============================================================ */

/**
 * Lo que la web necesita para el popup. Nunca viaja nada interno: ni ventas, ni
 * cuántos cursos, ni quién la cargó.
 */
export type PublicPromotionDto = {
  id: string;
  name: string;
  /** Título del popup (si no se cargó, el nombre de la promoción). */
  title: string;
  /** URL ABSOLUTA de la imagen (con `?v=`); el popup solo sale si hay imagen. */
  imageUrl: string;
  ctaUrl: string | null;
  ctaLabel: string | null;
  /** Primer día, `AAAA-MM-DD`. */
  startsOn: string;
  /** ÚLTIMO día en que vale (inclusivo), `AAAA-MM-DD`. */
  endsOn: string;
  /** Fin real de la promoción: 23:59 de `endsOn`, hora de la academia (ISO 8601). */
  endsAt: string | null;
  discount: {
    kind: "percent" | "fixed";
    /** Porcentaje entero (solo `percent`). */
    pct: number | null;
    /** Monto en unidades MAYORES (solo `fixed`). */
    amount: number | null;
    currency: Currency | null;
  };
  scope: "all" | "category" | "courses";
};

/**
 * La promoción que la web anuncia hoy: la VIGENTE que tiene imagen y vence
 * primero (la más urgente). `null` = no hay popup para mostrar.
 */
export async function popupActivo(
  organizationId: string,
  ahora: Date = new Date()
): Promise<PublicPromotionDto | null> {
  const { timeZone, filas } = await promocionesVigentes(organizationId, ahora);
  const fila = filas.find((f) => f.imageVersion !== null);
  if (!fila || fila.imageVersion === null) return null;
  const finDelDia = classInstant(new Date(`${fila.endDate}T00:00:00Z`), "23:59", timeZone);
  return {
    id: fila.id,
    name: fila.name,
    title: fila.popupTitle ?? fila.name,
    imageUrl: promotionImagePublicUrl(fila.id, fila.imageVersion),
    ctaUrl: fila.ctaUrl,
    ctaLabel: fila.ctaLabel,
    startsOn: fila.startDate,
    endsOn: fila.endDate,
    endsAt: finDelDia ? finDelDia.toISOString() : null,
    discount: {
      kind: fila.kind,
      pct: fila.discountPct,
      amount: fila.discountAmount === null ? null : toMajor(fila.discountAmount),
      currency: fila.currency,
    },
    scope: fila.scope,
  };
}
