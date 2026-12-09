import { z } from "zod";
import { apiError, parseBody, requireCapability } from "@/lib/api";
import { MEDIOS_DE_PAGO_ELEGIBLES } from "@/lib/medios-de-pago";
import { registrarCobroTotal } from "@/server/cobros";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  paidAt: z.coerce.date(),
  method: z.enum(MEDIOS_DE_PAGO_ELEGIBLES),
  receiptNumber: z.string().max(60).nullable().optional(),
  bank: z.string().max(120).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  idempotencyKey: z.string().max(120).nullable().optional(),
});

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
    recordedBy: session.userId,
  });
  if (!result.ok) return apiError(result.status, result.code, result.message);
  return Response.json(result.data, { status: 201 });
});
