import { apiError, parseBody, requireCapability } from "@/lib/api";
import { emisoraSchema } from "@/lib/emisoras";
import { createIssuingCompany, listIssuingCompanies } from "@/server/issuing-companies";

export const dynamic = "force-dynamic";

/**
 * Nuestras empresas (las razones sociales PROPIAS que emiten facturas): la
 * lista con las archivadas, para la pantalla de Ajustes. `emisoras.editar`
 * (2026-12-03: capacidad propia, repartible desde /settings/roles, en vez de
 * `configuracion.editar`). Quien solo necesita ELEGIR una emisora al facturar
 * no pasa por acá: la lista viaja en `GET /api/facturacion` y en
 * `GET /api/issuing-companies`.
 */
export const GET = requireCapability("emisoras.editar", async (session) => {
  return Response.json({ emisoras: await listIssuingCompanies(session.organizationId) });
});

export const POST = requireCapability("emisoras.editar", async (session, req: Request) => {
  const body = await parseBody(req, emisoraSchema);
  if (!body.ok) return body.response;
  const result = await createIssuingCompany(session.organizationId, body.data);
  if (!result.ok) return apiError(result.status, result.code, result.message);
  return Response.json({ emisora: result.emisora }, { status: 201 });
});
