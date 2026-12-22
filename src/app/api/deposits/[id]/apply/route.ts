import { apiError, parseBody, requireCapability } from "@/lib/api";
import { aplicarSenaSchema } from "@/lib/senas";
import { aplicarSena } from "@/server/senas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Aplica la seña a una venta: queda como un pago de esa venta (con la fecha en
 * que entró). `cobranza.registrar`, la misma que registra un pago.
 */
export const POST = requireCapability("cobranza.registrar", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, aplicarSenaSchema);
  if (!body.ok) return body.response;
  const r = await aplicarSena(session.organizationId, id, body.data.enrollmentId, session.userId);
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ sena: r.sena });
});
