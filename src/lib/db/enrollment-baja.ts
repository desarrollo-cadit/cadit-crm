import { and, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import { schema } from "@/lib/db";

/**
 * Filtros SQL de la baja de una inscripción (`enrollment.withdrawn_at`).
 *
 * `inscripcionVigente`: para listas de cursada (asistencia, notas, cupos,
 * certificados, portales). `conDeudaPorBaja`: baja cuyas cuotas se anularon,
 * para sacarla de las deudas (Cobros, morosidad, Facturación); una baja con
 * las cuotas dejadas pendientes NO matchea y sigue cobrándose.
 */
export const inscripcionVigente = () => isNull(schema.enrollment.withdrawnAt);

export const conDeudaPorBaja = () =>
  and(isNotNull(schema.enrollment.withdrawnAt), eq(schema.enrollment.withdrawnDebt, "cancelled"))!;

/**
 * Lo opuesto de `conDeudaPorBaja`, escrito sin negar (un `NOT` sobre un `AND`
 * con NULL descartaría filas): vigente, o baja con las cuotas dejadas pendientes.
 * Es el filtro de las ventas que SIGUEN siendo cobrables.
 */
export const deudaVigente = () =>
  or(isNull(schema.enrollment.withdrawnAt), ne(schema.enrollment.withdrawnDebt, "cancelled"))!;
