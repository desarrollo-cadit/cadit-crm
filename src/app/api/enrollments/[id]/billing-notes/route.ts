import { apiError, parseBody, requireCapability } from "@/lib/api";
import { notaBodySchema } from "@/lib/notas-de-cobro";
import { crearNota, notasDeLaVenta } from "@/server/notas-de-cobro";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Notas de cobranza de una venta. Leer pide `cobranza.ver` (como Facturación y
 * Cobros); escribir pide `facturacion.notas`. Una venta ajena o inexistente es 404.
 */
export const GET = requireCapability("cobranza.ver", async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const data = await notasDeLaVenta(session.organizationId, id);
  if (!data) return apiError(404, "not_found", "Inscripción no encontrada");
  return Response.json(data);
});

export const POST = requireCapability("facturacion.notas", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, notaBodySchema);
  if (!body.ok) return body.response;
  const r = await crearNota(session.organizationId, id, session.userId, body.data);
  if (!r.ok) {
    if (r.error === "fecha_en_el_pasado") {
      return apiError(422, "fecha_en_el_pasado", "La fecha no puede ser anterior a hoy");
    }
    return apiError(404, "not_found", "Inscripción no encontrada");
  }
  return Response.json({ note: r.nota }, { status: 201 });
});
