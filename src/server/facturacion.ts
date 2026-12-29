import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { deudaVigente } from "@/lib/db/enrollment-baja";
import { scoped } from "@/lib/db/tenant";
import { montoDeLaVenta } from "@/lib/facturacion-regla";
import {
  avisoDeFacturaRepetida,
  condicionDePago,
  enLaVista,
  normalizarNumero,
  ordenarNotasDeFila,
  promesaVencida,
  resumenDeCobro,
  type EstadoFacturacion,
  type NotaDeFila,
  type FilaFacturacion,
  type VentaDeEmpresaDeFila,
} from "@/lib/facturacion";
import { emisoraDeRecibo, reglaDeEmisora, type EmisoraDeFila } from "@/lib/emisoras";
import { verificarEmisoraParaFactura, type FalloDeEmisora } from "@/server/issuing-companies";
import { necesitaZona, reglaDeFechaFactura } from "@/lib/fecha-factura";
import { hoyEnZona } from "@/lib/recordatorios";
import { organizationTimezone } from "@/server/finanzas-periodo";

/**
 * 042 — Facturación: la pantalla de lo que falta facturar y las DOS únicas
 * escrituras de `facturacion.editar`.
 *
 * Las escrituras tocan columnas de documento y nada más: el número, la empresa
 * emisora y quién y cuándo lo anotó. No reusan `updateEnrollmentCommercial` a propósito: esa
 * función cambia montos, y una ruta que la llama "solo con el número" está a
 * un campo de body de cambiar el precio (`tests/unit/facturacion-servidor.test.ts`
 * fija las columnas exactas del `set`).
 */

type Fallo = { ok: false; status: 404 | 409 | 422; code: string; message: string };

/**
 * Las reglas del DOCUMENTO de una factura (la empresa emisora y la fecha de
 * factura) con su verificación contra la base: las comparten TODAS las
 * escrituras de `invoiceNumber` (`registrarFactura`, la edición comercial y el
 * alta de una inscripción). `reglaDeEmisora` y `reglaDeFechaFactura` deciden;
 * acá solo se comprueba que la emisora elegida exista y esté activa cuando
 * cambia, y se averigua "hoy" en la zona de la organización solo si la fecha
 * pedida podría ser futura.
 */
export async function resolverDocumentoDeFactura(
  organizationId: string,
  input: {
    numeroNuevo: string | null;
    numeroActual: string | null;
    emisoraActual: string | null;
    emisoraPedida: string | null | undefined;
    fechaActual: string | null;
    fechaPedida: string | null | undefined;
  }
): Promise<
  | { ok: true; emisoraId: string | null; fecha: string | null; cambiaDocumento: boolean }
  | FalloDeEmisora
  | { ok: false; status: 422; code: "fecha_factura_requerida" | "fecha_factura_invalida"; message: string }
> {
  const regla = reglaDeEmisora(input);
  if (!regla.ok) return { ok: false, status: 422, code: regla.code, message: regla.message };

  const ahora = new Date();
  const hoy =
    typeof input.fechaPedida === "string" && necesitaZona(input.fechaPedida, ahora)
      ? hoyEnZona(ahora, await organizationTimezone(organizationId))
      : ahora.toISOString().slice(0, 10);
  const fecha = reglaDeFechaFactura({
    numeroNuevo: input.numeroNuevo,
    numeroActual: input.numeroActual,
    fechaActual: input.fechaActual,
    fechaPedida: input.fechaPedida,
    hoy,
  });
  if (!fecha.ok) return { ok: false, status: 422, code: fecha.code, message: fecha.message };

  if (regla.verificar && regla.emisoraId) {
    const rechazo = await verificarEmisoraParaFactura(organizationId, regla.emisoraId);
    if (rechazo) return rechazo;
  }
  return {
    ok: true,
    emisoraId: regla.emisoraId,
    fecha: fecha.fecha,
    cambiaDocumento: regla.cambiaDocumento || fecha.cambia,
  };
}

function nombre(firstName: string | null, lastName: string | null): string {
  return [firstName, lastName].filter((s) => s && s.trim()).join(" ").trim() || "Sin nombre";
}

/* ============================================================
 * La pantalla
 * ============================================================ */

/** La emisora de la factura de una fila, solo si la fila tiene número (sin él no hay emisora). */
function emisoraDeFila(r: {
  invoiceNumber: string | null;
  emisoraId: string | null;
  emisoraNombre: string | null;
  emisoraPais: EmisoraDeFila["pais"] | null;
  emisoraArchivadaAt: Date | null;
}): EmisoraDeFila | null {
  if (normalizarNumero(r.invoiceNumber) === null || !r.emisoraId || !r.emisoraNombre || !r.emisoraPais) return null;
  return { id: r.emisoraId, nombre: r.emisoraNombre, pais: r.emisoraPais, archivada: r.emisoraArchivadaAt !== null };
}

/**
 * Las ventas de la pestaña pedida, ya con lo que hace falta para facturar.
 *
 * El SQL acota lo barato (madres con cohorte); la decisión de quién va en la
 * pestaña la toma `enLaVista`, la misma regla del correo de T-7/T-2. Los
 * filtros (cohorte, fechas, confirmadas, empresa) se aplican en la pantalla
 * con `filtrarFacturacion`, para que el CSV sea exactamente lo que se ve.
 */
export async function listarFacturacion(
  organizationId: string,
  estado: EstadoFacturacion,
  /** `contactos.ver`: sin ella cédula y celular no se leen ni viajan. */
  conContacto = false
): Promise<FilaFacturacion[]> {
  const rows = await getDb()
    .select({
      enrollmentId: schema.enrollment.id,
      enrollmentNationalId: schema.enrollment.nationalId,
      contactNationalId: schema.contact.nationalId,
      contactPhone: schema.contact.phone,
      contactId: schema.enrollment.contactId,
      cohortId: schema.enrollment.cohortId,
      parentEnrollmentId: schema.enrollment.parentEnrollmentId,
      billingEnrollmentId: schema.enrollment.billingEnrollmentId,
      amount: schema.enrollment.amount,
      currency: schema.enrollment.currency,
      invoiceNumber: schema.enrollment.invoiceNumber,
      invoiceRecordedAt: schema.enrollment.invoiceRecordedAt,
      invoiceDate: schema.enrollment.invoiceDate,
      emisoraId: schema.issuingCompany.id,
      emisoraNombre: schema.issuingCompany.legalName,
      emisoraPais: schema.issuingCompany.country,
      emisoraArchivadaAt: schema.issuingCompany.archivedAt,
      firstName: schema.contact.firstName,
      lastName: schema.contact.lastName,
      archivedAt: schema.contact.archivedAt,
      cohortName: schema.cohort.name,
      startDate: schema.cohort.startDate,
      confirmedAt: schema.cohort.confirmedAt,
      courseName: schema.course.name,
      courseKind: schema.course.kind,
      sellerName: schema.seller.name,
      companyId: schema.company.id,
      legalName: schema.company.legalName,
      taxId: schema.company.taxId,
      billingEmail: schema.company.billingEmail,
      paymentTerms: schema.company.paymentTerms,
      paymentTermDays: schema.company.paymentTermDays,
    })
    .from(schema.enrollment)
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .innerJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .leftJoin(schema.seller, eq(schema.enrollment.sellerId, schema.seller.id))
    .leftJoin(schema.company, eq(schema.enrollment.companyId, schema.company.id))
    .leftJoin(schema.issuingCompany, eq(schema.enrollment.issuingCompanyId, schema.issuingCompany.id))
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        isNull(schema.enrollment.parentEnrollmentId),
        // Baja con las cuotas anuladas: no hay nada que facturar ni cobrar, y
        // Cobros se arma desde esta misma lista. Con las cuotas pendientes sigue
        // acá: es plata a cobrar (y a facturar). Sus pagos y facturas ya cargados
        // no se tocan, solo la venta sale de la vista.
        deudaVigente()
      )
    )
    .orderBy(asc(schema.cohort.startDate), asc(schema.contact.firstName), asc(schema.contact.lastName));

  // El titular de una venta de empresa es madre y del mismo grupo: su monto está en `rows`.
  const montoDe = new Map(rows.map((r) => [r.enrollmentId, r.amount] as const));
  const montoDeVenta = (r: (typeof rows)[number]) =>
    montoDeLaVenta(r, r.billingEnrollmentId ? montoDe.get(r.billingEnrollmentId) : undefined);

  const enVista = rows.filter((r) =>
    enLaVista(
      {
        montoDeLaVenta: montoDeVenta(r),
        cohortId: r.cohortId,
        parentEnrollmentId: r.parentEnrollmentId,
        courseKind: r.courseKind,
        deBaja: r.archivedAt !== null,
        invoiceNumber: r.invoiceNumber,
      },
      estado
    )
  );

  /**
   * Venta de empresa: las titulares a las que apuntan las filas de la vista (que
   * pueden estar en la otra pestaña) y las filas de la vista que SON titulares
   * de alguien. De cada titular sale el monto y el cobro de la venta.
   */
  const titularesIds = [...new Set(enVista.flatMap((r) => (r.billingEnrollmentId ? [r.billingEnrollmentId] : [])))];
  const enVistaIds = enVista.map((r) => r.enrollmentId);
  const conCubiertas =
    enVistaIds.length === 0
      ? []
      : await getDb()
          .select({ titularId: schema.enrollment.billingEnrollmentId })
          .from(schema.enrollment)
          .where(
            scoped(
              schema.enrollment.organizationId,
              organizationId,
              inArray(schema.enrollment.billingEnrollmentId, enVistaIds)
            )
          );
  const titularesConCubiertas = new Set(conCubiertas.map((c) => c.titularId));
  const titularesFuera = titularesIds.filter((id) => !enVistaIds.includes(id));
  const titularesDatos =
    titularesFuera.length === 0
      ? []
      : await getDb()
          .select({
            id: schema.enrollment.id,
            amount: schema.enrollment.amount,
            currency: schema.enrollment.currency,
          })
          .from(schema.enrollment)
          .where(scoped(schema.enrollment.organizationId, organizationId, inArray(schema.enrollment.id, titularesFuera)));
  const datosDeTitular = new Map<string, { amount: number | null; currency: (typeof enVista)[number]["currency"] }>([
    ...enVista.map((r) => [r.enrollmentId, { amount: r.amount, currency: r.currency }] as const),
    ...titularesDatos.map((t) => [t.id, { amount: t.amount, currency: t.currency }] as const),
  ]);

  // El cobro sale de las MISMAS cuotas y pagos de Cobranza (no hay otro registro).
  const ids = [...new Set([...enVistaIds, ...titularesIds])];
  const [cuotas, pagos] =
    ids.length === 0
      ? [[], []]
      : await Promise.all([
          getDb()
            .select({
              id: schema.installment.id,
              enrollmentId: schema.installment.enrollmentId,
              amount: schema.installment.amount,
              dueDate: schema.installment.dueDate,
              canceledAt: schema.installment.canceledAt,
            })
            .from(schema.installment)
            .where(scoped(schema.installment.organizationId, organizationId, inArray(schema.installment.enrollmentId, ids))),
          getDb()
            .select({
              enrollmentId: schema.payment.enrollmentId,
              installmentId: schema.payment.installmentId,
              amount: schema.payment.amount,
              voidedAt: schema.payment.voidedAt,
            })
            .from(schema.payment)
            .where(scoped(schema.payment.organizationId, organizationId, inArray(schema.payment.enrollmentId, ids))),
        ]);
  const cuotasDe = Map.groupBy(cuotas, (c) => c.enrollmentId);
  const pagosDe = Map.groupBy(pagos, (p) => p.enrollmentId);
  const ahora = new Date();

  // Notas de cobranza: una consulta en lote para toda la lista. Cuelgan de la
  // inscripción que se ve en la fila (la titular, en una venta de empresa).
  const notasRows =
    ids.length === 0
      ? []
      : await getDb()
          .select({
            enrollmentId: schema.billingNote.enrollmentId,
            body: schema.billingNote.body,
            dueDate: schema.billingNote.dueDate,
            createdAt: schema.billingNote.createdAt,
            doneAt: schema.billingNote.doneAt,
            authorName: schema.user.name,
          })
          .from(schema.billingNote)
          .leftJoin(schema.user, eq(schema.billingNote.authorUserId, schema.user.id))
          .where(scoped(schema.billingNote.organizationId, organizationId, inArray(schema.billingNote.enrollmentId, ids)));
  const hoy = notasRows.length === 0 ? "" : hoyEnZona(ahora, await organizationTimezone(organizationId));
  const notasDe = new Map<string, NotaDeFila[]>();
  for (const n of notasRows) {
    const lista = notasDe.get(n.enrollmentId) ?? [];
    lista.push({
      body: n.body,
      dueDate: n.dueDate,
      createdAt: n.createdAt.toISOString(),
      authorName: n.authorName ?? null,
      cumplida: n.doneAt !== null,
      vencida: promesaVencida(n.dueDate, n.doneAt !== null, hoy),
    });
    notasDe.set(n.enrollmentId, lista);
  }
  const notasDeFila = (r: (typeof enVista)[number]) =>
    ordenarNotasDeFila(notasDe.get(r.billingEnrollmentId ?? r.enrollmentId) ?? []);
  const cobroDe = (id: string, pactado: number | null) =>
    resumenDeCobro(
      { pactado, cuotas: cuotasDe.get(id) ?? [], pagos: pagosDe.get(id) ?? [] },
      ahora
    );

  /** La venta de empresa de una fila: la titular de alguien o una cubierta; si no, `null`. */
  const ventaDe = (r: (typeof enVista)[number]): VentaDeEmpresaDeFila | null => {
    const titularId = r.billingEnrollmentId ?? (titularesConCubiertas.has(r.enrollmentId) ? r.enrollmentId : null);
    if (!titularId) return null;
    const datos = datosDeTitular.get(titularId);
    return {
      titularId,
      esTitular: titularId === r.enrollmentId,
      amount: datos?.amount ?? null,
      currency: datos?.currency ?? r.currency,
      cobro: cobroDe(titularId, datos?.amount ?? null),
    };
  };

  return enVista.map((r) => ({
      enrollmentId: r.enrollmentId,
      contactId: r.contactId,
      alumno: nombre(r.firstName, r.lastName),
      // La cédula de la inscripción manda (es la que se usó al facturar); si no
      // hay, la del contacto.
      cedula: conContacto ? r.enrollmentNationalId?.trim() || r.contactNationalId?.trim() || null : null,
      celular: conContacto ? r.contactPhone?.trim() || null : null,
      curso: r.courseName,
      cohorte: r.cohortName,
      cohortId: r.cohortId!,
      // `cohort.start_date` se guarda a medianoche UTC del día: se lee en UTC.
      inicio: r.startDate.toISOString().slice(0, 10),
      confirmada: r.confirmedAt !== null,
      vendedor: r.sellerName,
      amount: r.amount,
      currency: r.currency,
      invoiceNumber: normalizarNumero(r.invoiceNumber),
      invoiceRecordedAt: r.invoiceRecordedAt?.toISOString() ?? null,
      fechaFactura: normalizarNumero(r.invoiceNumber) === null ? null : r.invoiceDate,
      emisora: emisoraDeFila(r),
      empresa: r.legalName
        ? {
            id: r.companyId!,
            razonSocial: r.legalName,
            rut: r.taxId,
            billingEmail: r.billingEmail,
            condicion: condicionDePago(r.paymentTerms, r.paymentTermDays),
          }
        : null,
      cobro: cobroDe(r.enrollmentId, r.amount),
      venta: ventaDe(r),
      notas: notasDeFila(r),
    }));
}

/* ============================================================
 * Factura (en la inscripción)
 * ============================================================ */

export type RegistrarFacturaResult =
  | {
      ok: true;
      factura: {
        enrollmentId: string;
        invoiceNumber: string | null;
        invoiceRecordedAt: string | null;
        issuingCompanyId: string | null;
        invoiceDate: string | null;
      };
      /** Número repetido en otra persona: se guardó igual (ver `avisoDeFacturaRepetida`). */
      aviso: string | null;
    }
  | Fallo;

/**
 * Anota, corrige o borra el número de factura de una venta, y la empresa
 * propia que la emitió (`emisoraId`).
 *
 * - Con un número, la emisora es OBLIGATORIA (422 `emisora_requerida`), tiene
 *   que existir en la organización y estar activa; borrar el número la borra.
 * - Una factura vieja sin emisora se puede asignar SIN cambiar el número: eso
 *   también estampa quién y cuándo, como un cambio de número.
 * - `emisoraId` `undefined` = el pedido no habla de ella (se conserva la que
 *   ya tenía).
 *
 * - Una inscripción HIJA → 422: la plata (y la factura) vive en la madre.
 * - El mismo número y la misma emisora que ya tenía → no escribe: reestampar el
 *   autor diría que alguien corrigió algo que no cambió.
 * - Número repetido en otra persona de la MISMA emisora (o sin emisora) → se
 *   guarda y se AVISA (no bloquea: una factura de empresa cubre a varios).
 */
export async function registrarFactura(
  organizationId: string,
  enrollmentId: string,
  raw: string | null,
  actorId: string,
  emisoraId?: string | null,
  /** Día en que se emitió (`AAAA-MM-DD`); obligatorio con un número. */
  fechaFactura?: string | null
): Promise<RegistrarFacturaResult> {
  const db = getDb();
  const [actual] = await db
    .select({
      id: schema.enrollment.id,
      contactId: schema.enrollment.contactId,
      companyId: schema.enrollment.companyId,
      parentEnrollmentId: schema.enrollment.parentEnrollmentId,
      invoiceNumber: schema.enrollment.invoiceNumber,
      invoiceRecordedAt: schema.enrollment.invoiceRecordedAt,
      issuingCompanyId: schema.enrollment.issuingCompanyId,
      invoiceDate: schema.enrollment.invoiceDate,
    })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId)))
    .limit(1);
  if (!actual) return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };
  if (actual.parentEnrollmentId) {
    return {
      ok: false,
      status: 422,
      code: "factura_en_la_madre",
      message: "Esta inscripción es de un módulo: la factura se anota en la inscripción principal, que es la que lleva el monto.",
    };
  }

  const numero = normalizarNumero(raw);
  const emisora = await resolverDocumentoDeFactura(organizationId, {
    numeroNuevo: numero,
    numeroActual: normalizarNumero(actual.invoiceNumber),
    emisoraActual: actual.issuingCompanyId,
    emisoraPedida: emisoraId,
    fechaActual: actual.invoiceDate,
    fechaPedida: fechaFactura,
  });
  if (!emisora.ok) return emisora;
  if (!emisora.cambiaDocumento && numero === normalizarNumero(actual.invoiceNumber)) {
    return {
      ok: true,
      factura: {
        enrollmentId,
        invoiceNumber: numero,
        invoiceRecordedAt: actual.invoiceRecordedAt?.toISOString() ?? null,
        issuingCompanyId: actual.issuingCompanyId,
        invoiceDate: actual.invoiceDate,
      },
      aviso: null,
    };
  }

  let aviso: string | null = null;
  if (numero) {
    const otras = await db
      .select({
        contactId: schema.enrollment.contactId,
        companyId: schema.enrollment.companyId,
        issuingCompanyId: schema.enrollment.issuingCompanyId,
        firstName: schema.contact.firstName,
        lastName: schema.contact.lastName,
      })
      .from(schema.enrollment)
      .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
      .where(
        scoped(
          schema.enrollment.organizationId,
          organizationId,
          and(
            ne(schema.enrollment.id, enrollmentId),
            sql`lower(btrim(${schema.enrollment.invoiceNumber})) = lower(${numero})`
          )
        )
      );
    aviso = avisoDeFacturaRepetida(
      { contactId: actual.contactId, companyId: actual.companyId, emisoraId: emisora.emisoraId },
      otras.map((o) => ({
        contactId: o.contactId,
        companyId: o.companyId,
        emisoraId: o.issuingCompanyId,
        alumno: nombre(o.firstName, o.lastName),
      }))
    );
  }

  const ahora = new Date();
  const [fila] = await db
    .update(schema.enrollment)
    .set({
      invoiceNumber: numero,
      issuingCompanyId: emisora.emisoraId,
      invoiceDate: emisora.fecha,
      invoiceRecordedAt: ahora,
      invoiceRecordedBy: actorId,
      updatedAt: ahora,
    })
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId)))
    .returning({ id: schema.enrollment.id });
  if (!fila) return { ok: false, status: 404, code: "not_found", message: "Inscripción no encontrada" };

  return {
    ok: true,
    factura: {
      enrollmentId,
      invoiceNumber: numero,
      invoiceRecordedAt: ahora.toISOString(),
      issuingCompanyId: emisora.emisoraId,
      invoiceDate: emisora.fecha,
    },
    aviso,
  };
}

/* ============================================================
 * Factura de una empresa (varios alumnos del mismo grupo)
 * ============================================================ */

export type RegistrarFacturaDeEmpresaResult =
  | {
      ok: true;
      facturas: {
        enrollmentId: string;
        invoiceNumber: string | null;
        issuingCompanyId: string | null;
        invoiceDate: string | null;
      }[];
      avisos: string[];
    }
  | Fallo;

/**
 * 2026-11-06 — Anota UN número de factura en todas las ventas de una empresa
 * en un mismo grupo (a la empresa se le emite una sola factura por sus
 * alumnos), con UNA sola emisora para todas: la factura es una. Cada venta se escribe con `registrarFactura`, así que el autor, la
 * fecha y el "no reestampar si no cambió" son los de siempre.
 *
 * Todo o nada: primero se valida que TODAS sean ventas principales de la misma
 * empresa y del mismo grupo; recién después se escribe. Si una escritura falla
 * a mitad de camino se LANZA, para que la transacción del pedido revierta lo
 * ya escrito (devolver una `Response` de error no revierte).
 */
export async function registrarFacturaDeEmpresa(
  organizationId: string,
  enrollmentIds: readonly string[],
  raw: string | null,
  actorId: string,
  emisoraId?: string | null,
  /** UNA fecha para toda la factura de la empresa. */
  fechaFactura?: string | null
): Promise<RegistrarFacturaDeEmpresaResult> {
  const ids = [...new Set(enrollmentIds)];
  const filas = await getDb()
    .select({
      id: schema.enrollment.id,
      companyId: schema.enrollment.companyId,
      cohortId: schema.enrollment.cohortId,
      parentEnrollmentId: schema.enrollment.parentEnrollmentId,
    })
    .from(schema.enrollment)
    .where(scoped(schema.enrollment.organizationId, organizationId, inArray(schema.enrollment.id, ids)));

  if (filas.length !== ids.length) {
    return { ok: false, status: 404, code: "not_found", message: "Alguna inscripción no existe." };
  }
  const empresas = new Set(filas.map((f) => f.companyId));
  const grupos = new Set(filas.map((f) => f.cohortId));
  if (empresas.size !== 1 || [...empresas][0] === null || grupos.size !== 1) {
    return {
      ok: false,
      status: 422,
      code: "no_es_de_una_empresa",
      message: "Solo se puede anotar una factura común a ventas de la misma empresa y del mismo grupo.",
    };
  }
  if (filas.some((f) => f.parentEnrollmentId)) {
    return {
      ok: false,
      status: 422,
      code: "factura_en_la_madre",
      message: "Alguna inscripción es de un módulo: la factura se anota en la inscripción principal.",
    };
  }

  const facturas: {
    enrollmentId: string;
    invoiceNumber: string | null;
    issuingCompanyId: string | null;
    invoiceDate: string | null;
  }[] = [];
  const avisos: string[] = [];
  for (const id of ids) {
    const r = await registrarFactura(organizationId, id, raw, actorId, emisoraId, fechaFactura);
    // Un pedido mal formado (sin emisora, emisora inválida) se rechaza con la
    // primera venta, antes de escribir nada; un fallo posterior lanza para que
    // la transacción revierta lo ya escrito.
    if (!r.ok) {
      if (facturas.length === 0 && r.status === 422) return r;
      throw new Error(r.message);
    }
    facturas.push({
      enrollmentId: id,
      invoiceNumber: r.factura.invoiceNumber,
      issuingCompanyId: r.factura.issuingCompanyId,
      invoiceDate: r.factura.invoiceDate,
    });
    if (r.aviso && !avisos.includes(r.aviso)) avisos.push(r.aviso);
  }
  return { ok: true, facturas, avisos };
}

/* ============================================================
 * Recibo (en el pago)
 * ============================================================ */

/**
 * La emisora que se le muestra a los recibos de una inscripción: la de SU
 * factura (la titular, en una venta de empresa: los pagos viven en ella y se
 * mudan con ella si la venta pasa a otra). Se deriva al leer, no se guarda;
 * «Sin asignar» mientras la factura no exista o no tenga emisora, así que
 * anotar el recibo antes que la factura sigue funcionando.
 */
export async function emisoraDeLosRecibos(organizationId: string, enrollmentId: string): Promise<string> {
  const [fila] = await getDb()
    .select({ invoiceNumber: schema.enrollment.invoiceNumber, nombre: schema.issuingCompany.legalName })
    .from(schema.enrollment)
    .leftJoin(schema.issuingCompany, eq(schema.enrollment.issuingCompanyId, schema.issuingCompany.id))
    .where(scoped(schema.enrollment.organizationId, organizationId, eq(schema.enrollment.id, enrollmentId)))
    .limit(1);
  const conFactura = fila && normalizarNumero(fila.invoiceNumber) !== null && fila.nombre;
  return emisoraDeRecibo(conFactura ? { nombre: fila.nombre! } : null);
}

export type RegistrarReciboResult =
  | { ok: true; recibo: { paymentId: string; receiptNumber: string | null; receiptRecordedAt: string | null } }
  | Fallo;

/**
 * Anota, corrige o borra el número de recibo de un PAGO (DV-006 de 008: el
 * recibo es del pago; la factura, de la inscripción). Un pago anulado no se
 * toca: su registro es la explicación de un hueco en la caja y queda como
 * estaba.
 */
export async function registrarRecibo(
  organizationId: string,
  paymentId: string,
  raw: string | null,
  actorId: string
): Promise<RegistrarReciboResult> {
  const db = getDb();
  const [pago] = await db
    .select({
      id: schema.payment.id,
      voidedAt: schema.payment.voidedAt,
      receiptNumber: schema.payment.receiptNumber,
      receiptRecordedAt: schema.payment.receiptRecordedAt,
    })
    .from(schema.payment)
    .where(scoped(schema.payment.organizationId, organizationId, eq(schema.payment.id, paymentId)))
    .limit(1);
  if (!pago) return { ok: false, status: 404, code: "not_found", message: "Pago no encontrado" };
  if (pago.voidedAt) {
    return { ok: false, status: 409, code: "pago_anulado", message: "El pago está anulado: su recibo no se modifica." };
  }

  const numero = normalizarNumero(raw);
  if (numero === normalizarNumero(pago.receiptNumber)) {
    return {
      ok: true,
      recibo: { paymentId, receiptNumber: numero, receiptRecordedAt: pago.receiptRecordedAt?.toISOString() ?? null },
    };
  }
  const ahora = new Date();
  const [fila] = await db
    .update(schema.payment)
    .set({ receiptNumber: numero, receiptRecordedAt: ahora, receiptRecordedBy: actorId })
    .where(scoped(schema.payment.organizationId, organizationId, eq(schema.payment.id, paymentId)))
    .returning({ id: schema.payment.id });
  if (!fila) return { ok: false, status: 404, code: "not_found", message: "Pago no encontrado" };

  return { ok: true, recibo: { paymentId, receiptNumber: numero, receiptRecordedAt: ahora.toISOString() } };
}
