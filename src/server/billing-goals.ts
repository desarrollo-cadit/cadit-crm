import { desc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { enLaVista } from "@/lib/facturacion";
import { FX_MONEDAS, type FxMoneda } from "@/lib/fx-tasas";
import {
  calcularProgreso,
  type FacturaParaObjetivo,
  type ProgresoDelObjetivo,
} from "@/lib/objetivo-facturacion";
import { hoyEnZona } from "@/lib/recordatorios";
import { cotizacionesGuardadas } from "@/server/fx";
import { organizationTimezone } from "@/server/finanzas-periodo";

/**
 * 2026-12-03 — Objetivo de facturación anual, en USD.
 *
 * El objetivo se guarda (uno por año); el AVANCE no: se calcula al leer con las
 * facturas de ese año y las cotizaciones guardadas (`src/lib/objetivo-facturacion.ts`),
 * así nunca queda desactualizado. «Facturado» es lo mismo que muestra la pestaña
 * Facturadas de Facturación: ventas de curso (no talleres), de alumnos que no se
 * dieron de baja, con número de factura y con monto mayor a cero. De una venta de
 * empresa cuenta solo la TITULAR (la que lleva el monto): las cubiertas repiten
 * el número de factura, y sumarlas contaría la misma plata varias veces.
 */

export type ObjetivoDto = { year: number; amount: number; updatedAt: string };

export async function listarObjetivos(organizationId: string): Promise<ObjetivoDto[]> {
  const g = schema.billingGoal;
  const filas = await getDb()
    .select({ year: g.year, amount: g.amount, updatedAt: g.updatedAt })
    .from(g)
    .where(scoped(g.organizationId, organizationId))
    .orderBy(desc(g.year));
  return filas.map((f) => ({ year: f.year, amount: f.amount, updatedAt: f.updatedAt.toISOString() }));
}

export async function objetivoDelAnio(organizationId: string, year: number): Promise<number | null> {
  const g = schema.billingGoal;
  const [fila] = await getDb()
    .select({ amount: g.amount })
    .from(g)
    .where(scoped(g.organizationId, organizationId, eq(g.year, year)))
    .limit(1);
  return fila?.amount ?? null;
}

export async function guardarObjetivo(
  organizationId: string,
  year: number,
  amount: number,
  userId: string
): Promise<ObjetivoDto> {
  const g = schema.billingGoal;
  const [fila] = await getDb()
    .insert(g)
    .values({ id: newId("billingGoal"), organizationId, year, amount, updatedBy: userId })
    .onConflictDoUpdate({
      target: [g.organizationId, g.year],
      set: { amount, updatedBy: userId, updatedAt: new Date() },
    })
    .returning({ year: g.year, amount: g.amount, updatedAt: g.updatedAt });
  return { year: fila!.year, amount: fila!.amount, updatedAt: fila!.updatedAt.toISOString() };
}

/** `true` si había uno y se borró. */
export async function borrarObjetivo(organizationId: string, year: number): Promise<boolean> {
  const g = schema.billingGoal;
  const borrados = await getDb()
    .delete(g)
    .where(scoped(g.organizationId, organizationId, eq(g.year, year)))
    .returning({ id: g.id });
  return borrados.length > 0;
}

/**
 * Las ventas facturadas, con el día de la factura: `invoice_date` y, en las
 * facturas anteriores a esa columna, el día en que se anotó el número (en la
 * zona de la organización). Sin ninguna de las dos, `dia` es `null`.
 */
async function facturasFacturadas(organizationId: string, zona: string): Promise<FacturaParaObjetivo[]> {
  const e = schema.enrollment;
  const filas = await getDb()
    .select({
      amount: e.amount,
      currency: e.currency,
      invoiceNumber: e.invoiceNumber,
      invoiceDate: e.invoiceDate,
      invoiceRecordedAt: e.invoiceRecordedAt,
      cohortId: e.cohortId,
      parentEnrollmentId: e.parentEnrollmentId,
      courseKind: schema.course.kind,
      archivedAt: schema.contact.archivedAt,
    })
    .from(e)
    .innerJoin(schema.contact, eq(e.contactId, schema.contact.id))
    .innerJoin(schema.cohort, eq(e.cohortId, schema.cohort.id))
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(
      scoped(
        e.organizationId,
        organizationId,
        isNull(e.parentEnrollmentId),
        // Las cubiertas por la venta de una empresa repiten la factura de la titular.
        isNull(e.billingEnrollmentId),
        isNotNull(e.invoiceNumber)
      )
    );

  const salida: FacturaParaObjetivo[] = [];
  for (const f of filas) {
    if (f.amount === null || f.amount <= 0) continue;
    const entra = enLaVista(
      {
        cohortId: f.cohortId,
        parentEnrollmentId: f.parentEnrollmentId,
        courseKind: f.courseKind,
        deBaja: f.archivedAt !== null,
        invoiceNumber: f.invoiceNumber,
        montoDeLaVenta: f.amount,
      },
      "facturadas"
    );
    if (!entra) continue;
    salida.push({
      dia: f.invoiceDate ?? (f.invoiceRecordedAt ? hoyEnZona(f.invoiceRecordedAt, zona) : null),
      amount: f.amount,
      currency: f.currency,
    });
  }
  return salida;
}

export type ProgresoConAvisos = ProgresoDelObjetivo & {
  /** Monedas con facturas del año cuya última cotización guardada tiene más de una semana (o no hay ninguna). */
  cotizacionesAtrasadas: FxMoneda[];
};

const DIAS_DE_GRACIA = 7;

export async function progresoDelObjetivo(
  organizationId: string,
  year: number,
  now: Date = new Date()
): Promise<ProgresoConAvisos> {
  const zona = await organizationTimezone(organizationId);
  const hoy = hoyEnZona(now, zona);
  const [objetivo, facturas, tasas] = await Promise.all([
    objetivoDelAnio(organizationId, year),
    facturasFacturadas(organizationId, zona),
    cotizacionesGuardadas(organizationId, `${year - 1}-12-01`, `${year}-12-31`),
  ]);
  const progreso = calcularProgreso({ year, objetivo, facturas, tasas, hoy });

  const limite = new Date(Date.parse(`${hoy}T00:00:00Z`) - DIAS_DE_GRACIA * 86_400_000).toISOString().slice(0, 10);
  const usadas = new Set(progreso.porMoneda.map((m) => m.currency));
  const cotizacionesAtrasadas = FX_MONEDAS.filter((moneda) => {
    if (!usadas.has(moneda) && progreso.sinCotizacion === 0) return false;
    // Un año pasado no "se atrasa": sus cotizaciones ya están todas.
    if (year < Number(hoy.slice(0, 4))) return false;
    const ultima = progreso.cotizaciones.find((c) => c.currency === moneda);
    return !ultima || ultima.fecha < limite;
  });
  return { ...progreso, cotizacionesAtrasadas };
}
