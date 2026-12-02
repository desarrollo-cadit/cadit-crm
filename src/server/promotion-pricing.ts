import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { Currency } from "@/lib/db/schema";
import { scoped } from "@/lib/db/tenant";
import { precioVigente, type CursoDePrecio, type PrecioVigente } from "@/lib/promociones";
import { resolveListPrice } from "@/server/courses";
import { promocionesVigentes } from "@/server/promotions";

/**
 * El precio de una inscripción con la promoción vigente. Vive aparte de
 * `promotions.ts` porque necesita `resolveListPrice` (`courses.ts`, que arrastra
 * medio servidor) y el catálogo público, que solo lee promociones, no tiene por
 * qué cargarlo.
 */

export type PrecioDeInscripcion = {
  /** Centésimos. */
  list: number;
  final: number;
  currency: Currency;
  saved: number;
  discountPct: number | null;
  promotion: { id: string; name: string; discountPct: number | null; endsOn: string } | null;
};

/**
 * El precio a cobrar por inscribir HOY en un grupo: costo del grupo (o precio de
 * lista del curso, `resolveListPrice`) con la mejor promoción vigente. `null` =
 * el grupo no tiene precio (no se sabe) o es un módulo suelto, que no se vende
 * con promoción.
 */
export async function precioDeInscripcion(
  organizationId: string,
  cohortId: string,
  ahora: Date = new Date()
): Promise<PrecioDeInscripcion | null> {
  const [fila] = await getDb()
    .select({
      cost: schema.cohort.cost,
      cohortCurrency: schema.cohort.currency,
      parentCohortId: schema.cohort.parentCohortId,
      courseId: schema.course.id,
      kind: schema.course.kind,
      categoryId: schema.course.categoryId,
      listPrice: schema.course.listPrice,
      listCurrency: schema.course.listCurrency,
    })
    .from(schema.cohort)
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, cohortId)))
    .limit(1);
  if (!fila || fila.parentCohortId !== null) return null;

  const base = resolveListPrice(
    { cost: fila.cost, currency: fila.cohortCurrency },
    { listPrice: fila.listPrice, listCurrency: fila.listCurrency }
  );
  if (!base) return null;

  const { hoy, promociones } = await promocionesVigentes(organizationId, ahora);
  const curso: CursoDePrecio = { id: fila.courseId, categoryId: fila.categoryId, kind: fila.kind };
  const precio = precioVigente({
    lista: base.price,
    moneda: base.currency as Currency,
    curso,
    promociones,
    hoy,
  });
  return precio ? aPrecioDeInscripcion(precio) : null;
}

function aPrecioDeInscripcion(p: PrecioVigente): PrecioDeInscripcion {
  return {
    list: p.list,
    final: p.final,
    currency: p.currency,
    saved: p.saved,
    discountPct: p.discountPct,
    promotion: p.promotion
      ? { id: p.promotion.id, name: p.promotion.name, discountPct: p.discountPct, endsOn: p.promotion.endDate }
      : null,
  };
}

/**
 * Para una venta: ¿esta promoción sigue valiendo hoy para este curso y deja el
 * monto en `amount`? Lo usa `createEnrollment` para decidir si guarda
 * `promotion_id` cuando el formulario manda el monto con descuento.
 */
export async function promocionCoincideConMonto(
  organizationId: string,
  cohortId: string,
  promotionId: string,
  amount: number,
  currency: Currency,
  ahora: Date = new Date()
): Promise<boolean> {
  const precio = await precioDeInscripcion(organizationId, cohortId, ahora);
  return (
    precio?.promotion?.id === promotionId && precio.final === amount && precio.currency === currency
  );
}
