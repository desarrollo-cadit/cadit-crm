import { apiError, parseBody, requireCapability } from "@/lib/api";
import { costoBodySchema } from "@/lib/cohort-costs";
import { actualizarCosto, borrarCosto } from "@/server/cohort-costs";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Corrige un costo (el formulario manda el registro entero). `costos.editar`. */
export const PUT = requireCapability("costos.editar", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, costoBodySchema);
  if (!body.ok) return body.response;
  const r = await actualizarCosto(session.organizationId, id, body.data);
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ ok: true });
});

/** Borra un costo cargado por error. `costos.editar`. */
export const DELETE = requireCapability("costos.editar", async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const r = await borrarCosto(session.organizationId, id);
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ deleted: true });
});
