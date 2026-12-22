import { apiError, parseBody, requireCapability } from "@/lib/api";
import { notaDeCreditoSchema } from "@/lib/notas-de-credito";
import { emitirNotaDeCredito, notasDeCreditoDeLaVenta } from "@/server/notas-de-credito";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Las notas de crédito de una venta (`cobranza.ver`, como el resto de Facturación y Cobros). */
export const GET = requireCapability("cobranza.ver", async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  return Response.json({ notas: await notasDeCreditoDeLaVenta(session.organizationId, id) });
});

/**
 * Emite una nota de crédito: anula la factura de la venta (que vuelve a
 * Pendientes de facturar). `facturacion.editar`, la misma capacidad que anota,
 * corrige y borra el número de factura: anular es lo mismo con más historia.
 * Si algo falla DESPUÉS de escribir, el servidor lanza y la transacción revierte.
 */
export const POST = requireCapability("facturacion.editar", async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, notaDeCreditoSchema);
  if (!body.ok) return body.response;
  const r = await emitirNotaDeCredito(session.organizationId, id, body.data, session.userId);
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ nota: r.nota, alumnosLiberados: r.alumnosLiberados }, { status: 201 });
});
