import { z } from "zod";
import { ISSUING_COUNTRIES, type IssuingCountry } from "@/lib/db/schema";

/**
 * Nuestras empresas: las razones sociales PROPIAS del negocio que emiten
 * facturas. Reglas PURAS; la lectura y la escritura viven en
 * `src/server/issuing-companies.ts`.
 *
 * No confundir con `company` (`src/lib/company.ts`): esas son las empresas
 * CLIENTAS a las que se les vende. Son dos listas, dos tablas y dos pantallas.
 */

export { ISSUING_COUNTRIES, type IssuingCountry };

export const PAIS_DE_EMISORA: Record<IssuingCountry, string> = {
  uruguay: "Uruguay",
  paraguay: "Paraguay",
};

/** El nombre del documento fiscal de cada país. */
export const ETIQUETA_DE_ID_FISCAL: Record<IssuingCountry, string> = {
  uruguay: "RUT",
  paraguay: "RUC",
};

/** Lo que se muestra cuando una factura (o su recibo) todavía no tiene emisora. */
export const SIN_ASIGNAR = "Sin asignar";

/** Recorta y colapsa los espacios internos: «  Flusor   SA » → «Flusor SA». */
export function normalizarRazonSocial(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

/** La llave con la que se decide si dos razones sociales son la misma. */
export function claveDeRazonSocial(s: string): string {
  return normalizarRazonSocial(s).toLowerCase();
}

export const emisoraSchema = z.object({
  legalName: z
    .string()
    .transform(normalizarRazonSocial)
    .pipe(z.string().min(1, "La razón social es obligatoria").max(160, "La razón social admite hasta 160 caracteres")),
  country: z.enum(ISSUING_COUNTRIES, { message: "Elegí Uruguay o Paraguay" }),
  taxId: z
    .string()
    .trim()
    .max(60, "El RUT o RUC admite hasta 60 caracteres")
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
});

export type EmisoraInput = { legalName: string; country: IssuingCountry; taxId?: string | null };

/** Una emisora como viaja a las pantallas de facturación. */
export type EmisoraDeFila = {
  id: string;
  nombre: string;
  pais: IssuingCountry;
  /** Archivada hoy: se conserva en la factura que ya la tenía, pero no se ofrece para nuevas. */
  archivada: boolean;
};

export const MENSAJE_EMISORA_REQUERIDA =
  "Elegí qué empresa emitió la factura: toda factura con número lleva su empresa emisora.";

export type ReglaDeEmisora =
  | {
      ok: true;
      /** Lo que queda guardado en la inscripción. */
      emisoraId: string | null;
      /** El servidor tiene que comprobar que exista en la organización y esté activa. */
      verificar: boolean;
      /** Cambia el número o la emisora: hay que reestampar quién y cuándo. */
      cambiaDocumento: boolean;
    }
  | { ok: false; code: "emisora_requerida"; message: string };

/**
 * La regla única de la emisora de una factura, la comparten TODAS las rutas
 * que escriben `invoiceNumber`.
 *
 * - Sin número (o borrado) la emisora siempre queda vacía: borrar la factura
 *   borra su emisora.
 * - Con número, la emisora es obligatoria al anotar o cambiar el número y al
 *   asignarla a una factura vieja. Si el pedido no la trae, vale la que ya
 *   tenía (cambiar un typo del número no obliga a elegir otra vez).
 * - Una factura vieja sin emisora que se guarda igual que estaba (el formulario
 *   comercial manda todos los campos) no se rechaza ni se toca: no se adivina.
 * - `emisoraPedida`: `undefined` = el pedido no habla de emisora; `null` =
 *   pide dejarla vacía (con número, no se puede).
 * - Una emisora que la factura ya tenía y hoy está archivada se conserva sin
 *   volver a verificarla (`verificar` solo se pide cuando CAMBIA).
 */
export function reglaDeEmisora(input: {
  numeroNuevo: string | null;
  numeroActual: string | null;
  emisoraActual: string | null;
  emisoraPedida: string | null | undefined;
}): ReglaDeEmisora {
  const { numeroNuevo, numeroActual, emisoraActual, emisoraPedida } = input;
  if (numeroNuevo === null) {
    return {
      ok: true,
      emisoraId: null,
      verificar: false,
      cambiaDocumento: numeroActual !== null || emisoraActual !== null,
    };
  }

  const efectiva = emisoraPedida === undefined ? emisoraActual : emisoraPedida;
  const numeroCambia = numeroNuevo !== numeroActual;
  if (efectiva === null) {
    if (numeroCambia || emisoraPedida !== undefined) {
      return { ok: false, code: "emisora_requerida", message: MENSAJE_EMISORA_REQUERIDA };
    }
    // Factura vieja, guardada tal cual: queda "Sin asignar".
    return { ok: true, emisoraId: null, verificar: false, cambiaDocumento: false };
  }

  const emisoraCambia = efectiva !== emisoraActual;
  return {
    ok: true,
    emisoraId: efectiva,
    verificar: emisoraCambia,
    cambiaDocumento: numeroCambia || emisoraCambia,
  };
}

/**
 * La emisora de un RECIBO. El recibo no tiene campo propio: toma la de la
 * factura de la inscripción a la que pertenece el pago (la titular, en una
 * venta de empresa). Se deriva al leer; hasta que la factura tenga emisora
 * —o si todavía no hay factura— es «Sin asignar», y registrar el recibo antes
 * que la factura sigue funcionando.
 */
export function emisoraDeRecibo(emisoraDeLaFactura: { nombre: string } | null): string {
  return emisoraDeLaFactura?.nombre ?? SIN_ASIGNAR;
}
