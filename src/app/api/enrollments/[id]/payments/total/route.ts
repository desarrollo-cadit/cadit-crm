import { apiError, parseBody, requireCapability } from "@/lib/api";
import { cobroSchema } from "@/lib/cobro-moneda-schema";
import { registrarCobroTotal } from "@/server/cobros";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = cobroSchema;

/**
 * 2026-12-03 — Registra un COBRO de una venta desde Cobros: el saldo completo
 * (sin `amount`, cierra las cuotas que faltan) o un monto parcial (`amount`,
 * se aplica desde la cuota más próxima). `cobranza.registrar`, la misma que un
 * pago suelto (`POST /api/enrollments/[id]/payments`): cobrar no es otra tarea.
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
