import { apiError, parseBody, requireCapability } from "@/lib/api";
import { devolverSenaSchema } from "@/lib/senas";
import { devolverSena } from "@/server/senas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Devuelve una seña que no se usó. `cobranza.editar`, como anular un pago. */
export const POST = requireCapability("cobranza.editar", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, devolverSenaSchema);
  if (!body.ok) return body.response;
  const r = await devolverSena(session.organizationId, id, body.data.note, session.userId);
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ sena: r.sena });
});
