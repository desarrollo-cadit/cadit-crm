import { apiError, parseBody, requireCapability } from "@/lib/api";
import { promocionSchema } from "@/lib/promociones";
import { createPromotion, listPromotions } from "@/server/promotions";

export const dynamic = "force-dynamic";

/**
 * Promociones (descuentos con vigencia + popup de la web). Leer es
 * `academico.ver`; crear y editar, `academico.editar`, la misma que el precio
 * de lista de los cursos: quien decide un precio decide su descuento.
 */
export const GET = requireCapability("academico.ver", async (session) => {
  return Response.json(await listPromotions(session.organizationId));
});

export const POST = requireCapability("academico.editar", async (session, req: Request) => {
  const body = await parseBody(req, promocionSchema);
  if (!body.ok) return body.response;
  // `parseBody` tipa lo que ENTRA al esquema; `parse` devuelve lo ya normalizado.
  const result = await createPromotion(session.organizationId, promocionSchema.parse(body.data));
  if (!result.ok) return apiError(result.status, result.code, result.message);
  return Response.json({ id: result.id }, { status: 201 });
});
