import { apiError, parseBody, requireCapability } from "@/lib/api";
import { recordatorioAccionSchema } from "@/lib/recordatorios";
import { cambiarNota } from "@/server/notas-de-cobro";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Dar por cumplida una promesa, reabrirla o borrar la nota. Pide
 * `facturacion.notas`; se guarda quién. Una nota ajena o inexistente es 404.
 */
export const PATCH = requireCapability("facturacion.notas", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, recordatorioAccionSchema);
  if (!body.ok) return body.response;
  const r = await cambiarNota(session.organizationId, id, session.userId, body.data.action);
  if (!r.ok) return apiError(404, "not_found", "Nota no encontrada");
  return Response.json({ note: r.nota });
});
