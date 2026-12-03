import { apiError, parseBody, requireCapability } from "@/lib/api";
import { costoBodySchema } from "@/lib/cohort-costs";
import { costosDelGrupo, crearCosto } from "@/server/cohort-costs";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * 2026-12-03 — Costos de un grupo y su resultado frente a lo cobrado. Es lo que la
 * academia le paga a otros: `costos.ver`, capacidad propia (no `cobranza.ver`).
 */
export const GET = requireCapability("costos.ver", async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const datos = await costosDelGrupo(session.organizationId, id);
  if (!datos) return apiError(404, "not_found", "Grupo no encontrado.");
  return Response.json(datos);
});

/** Carga un costo (con la factura que nos emitió el proveedor). `costos.editar`. */
export const POST = requireCapability("costos.editar", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, costoBodySchema);
  if (!body.ok) return body.response;
  const r = await crearCosto(session.organizationId, id, body.data, session.userId);
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ id: r.id }, { status: 201 });
});
