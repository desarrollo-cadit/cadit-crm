import { apiError, parseBody, requireCapability } from "@/lib/api";
import { cobroContadoSchema } from "@/lib/cobro-moneda-schema";
import { registrarCobroTotal } from "@/server/cobros";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = cobroContadoSchema;

/**
 * 2026-12-03 — Registra el COBRO TOTAL de una venta: el saldo completo de una
 * vez, cerrando las cuotas que faltan. `cobranza.registrar`, la misma que un pago
 * suelto (`POST /api/enrollments/[id]/payments`): cobrar todo no es otra tarea.
 */
export const POST = requireCapability("cobranza.registrar", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const result = await registrarCobroTotal(session.organizationId, id, {
    ...body.data,
    foreign: body.data.foreign ? { ...body.data.foreign, fxRateDate: body.data.foreign.fxRateDate ?? null } : null,
    recordedBy: session.userId,
  });
  if (!result.ok) return apiError(result.status, result.code, result.message);
  return Response.json(result.data, { status: 201 });
});
