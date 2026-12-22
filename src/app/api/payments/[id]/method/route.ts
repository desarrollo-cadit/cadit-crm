import { z } from "zod";
import { apiError, parseBody, requireCapability } from "@/lib/api";
import { MEDIOS_DE_PAGO_ELEGIBLES } from "@/lib/medios-de-pago";
import { corregirMedioDePago } from "@/server/billing";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** `.strict()`: solo medio y banco; monto, fecha, cuota y moneda no entran por acá. */
const bodySchema = z
  .object({
    method: z.enum(MEDIOS_DE_PAGO_ELEGIBLES),
    bank: z.string().trim().max(120).nullable(),
  })
  .strict();

/**
 * 2026-12-22 — Corregir cómo se pagó un cobro (medio y banco).
 *
 * `cobranza.medio` y no `cobranza.editar`: corregir un dato descriptivo no es
 * anular ni mover plata. Un pago anulado responde 409. La corrección queda
 * escrita en las notas del pago, con quién y cuándo.
 */
export const PATCH = requireCapability(
  "cobranza.medio",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, bodySchema);
    if (!body.ok) return body.response;

    const r = await corregirMedioDePago(session.organizationId, id, {
      method: body.data.method,
      bank: body.data.bank,
      correctedBy: session.userId,
    });
    if (!r.ok) return apiError(r.status, r.code, r.message);
    return Response.json({ payment: r.data });
  }
);
