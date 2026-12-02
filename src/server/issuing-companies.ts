import { and, asc, eq, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { claveDeRazonSocial, normalizarRazonSocial, type EmisoraInput, type IssuingCountry } from "@/lib/emisoras";

/**
 * Nuestras empresas: las razones sociales PROPIAS que emiten facturas (no las
 * empresas clientas de `src/server/companies.ts`).
 *
 * Nunca se borra: se archiva. Una emisora archivada deja de ofrecerse para
 * facturas nuevas pero sigue en las que ya la tenían. Las reglas de qué se
 * acepta viven en `src/lib/emisoras.ts`.
 */

export type EmisoraDto = {
  id: string;
  legalName: string;
  country: IssuingCountry;
  taxId: string | null;
  archived: boolean;
  createdAt: string;
};

type Fallo = { ok: false; status: 404 | 409 | 422; code: string; message: string };
/** Por qué una emisora no sirve para una factura: la regla de `reglaDeEmisora` o la base. */
export type FalloDeEmisora = {
  ok: false;
  status: 422;
  code: "emisora_requerida" | "emisora_invalida" | "emisora_archivada";
  message: string;
};
export type EmisoraResult = { ok: true; emisora: EmisoraDto } | Fallo;

function toDto(row: typeof schema.issuingCompany.$inferSelect): EmisoraDto {
  return {
    id: row.id,
    legalName: row.legalName,
    country: row.country,
    taxId: row.taxId,
    archived: row.archivedAt !== null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Todas, activas primero y por razón social (las archivadas se ven marcadas). */
export async function listIssuingCompanies(organizationId: string): Promise<EmisoraDto[]> {
  const rows = await getDb()
    .select()
    .from(schema.issuingCompany)
    .where(scoped(schema.issuingCompany.organizationId, organizationId))
    .orderBy(sql`${schema.issuingCompany.archivedAt} is not null`, asc(schema.issuingCompany.legalName));
  return rows.map(toDto);
}

const DUPLICADA: Fallo = {
  ok: false,
  status: 409,
  code: "razon_social_duplicada",
  message: "Ya hay una empresa con esa razón social (no se distingue entre mayúsculas ni espacios).",
};

/** ¿Hay OTRA emisora (de cualquier estado) con esa razón social? */
async function razonSocialOcupada(organizationId: string, legalName: string, exceptId?: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: schema.issuingCompany.id })
    .from(schema.issuingCompany)
    .where(
      scoped(
        schema.issuingCompany.organizationId,
        organizationId,
        and(
          sql`lower(btrim(${schema.issuingCompany.legalName})) = ${claveDeRazonSocial(legalName)}`,
          exceptId ? ne(schema.issuingCompany.id, exceptId) : undefined
        )
      )
    )
    .limit(1);
  return rows.length > 0;
}

export async function createIssuingCompany(organizationId: string, input: EmisoraInput): Promise<EmisoraResult> {
  const legalName = normalizarRazonSocial(input.legalName);
  if (await razonSocialOcupada(organizationId, legalName)) return DUPLICADA;
  const [row] = await getDb()
    .insert(schema.issuingCompany)
    .values({
      id: newId("issuingCompany"),
      organizationId,
      legalName,
      country: input.country,
      taxId: input.taxId ?? null,
    })
    .returning();
  return { ok: true, emisora: toDto(row!) };
}

export type EmisoraPatch = Partial<EmisoraInput> & { archived?: boolean };

/** Edita lo que venga y archiva o reactiva (`archived`). No hay borrado. */
export async function updateIssuingCompany(
  organizationId: string,
  id: string,
  patch: EmisoraPatch
): Promise<EmisoraResult> {
  const [actual] = await getDb()
    .select()
    .from(schema.issuingCompany)
    .where(scoped(schema.issuingCompany.organizationId, organizationId, eq(schema.issuingCompany.id, id)))
    .limit(1);
  if (!actual) return { ok: false, status: 404, code: "not_found", message: "Empresa no encontrada" };

  const set: Partial<typeof schema.issuingCompany.$inferInsert> = { updatedAt: new Date() };
  if (patch.legalName !== undefined) {
    const legalName = normalizarRazonSocial(patch.legalName);
    if (claveDeRazonSocial(legalName) !== claveDeRazonSocial(actual.legalName)) {
      if (await razonSocialOcupada(organizationId, legalName, id)) return DUPLICADA;
    }
    set.legalName = legalName;
  }
  if (patch.country !== undefined) set.country = patch.country;
  if (patch.taxId !== undefined) set.taxId = patch.taxId;
  if (patch.archived !== undefined) set.archivedAt = patch.archived ? (actual.archivedAt ?? new Date()) : null;

  const [row] = await getDb()
    .update(schema.issuingCompany)
    .set(set)
    .where(scoped(schema.issuingCompany.organizationId, organizationId, eq(schema.issuingCompany.id, id)))
    .returning();
  if (!row) return { ok: false, status: 404, code: "not_found", message: "Empresa no encontrada" };
  return { ok: true, emisora: toDto(row) };
}

/**
 * Que la emisora elegida para una factura exista en la organización y esté
 * ACTIVA. Devuelve el rechazo (422) o `null`. Se llama solo cuando la emisora
 * CAMBIA: conservar la que una factura vieja ya tenía —aunque hoy esté
 * archivada— no pasa por acá.
 */
export async function verificarEmisoraParaFactura(
  organizationId: string,
  emisoraId: string
): Promise<FalloDeEmisora | null> {
  const [fila] = await getDb()
    .select({ id: schema.issuingCompany.id, archivedAt: schema.issuingCompany.archivedAt })
    .from(schema.issuingCompany)
    .where(scoped(schema.issuingCompany.organizationId, organizationId, eq(schema.issuingCompany.id, emisoraId)))
    .limit(1);
  if (!fila) {
    return { ok: false, status: 422, code: "emisora_invalida", message: "Esa empresa emisora no existe en la organización." };
  }
  if (fila.archivedAt) {
    return {
      ok: false,
      status: 422,
      code: "emisora_archivada",
      message: "Esa empresa emisora está archivada y ya no se puede elegir para una factura nueva.",
    };
  }
  return null;
}
