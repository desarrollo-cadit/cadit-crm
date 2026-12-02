import { z } from "zod";
import { apiError, parseBody, requireCapability } from "@/lib/api";
import { promocionActivaSchema, promocionSchema } from "@/lib/promociones";
import { deletePromotion, setPromotionActive, updatePromotion } from "@/server/promotions";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** O se manda la promoción completa (editar) o solo `{ active }` (apagar / prender). */
const patchSchema = z.union([promocionActivaSchema, promocionSchema]);

export const PATCH = requireCapability(
  "academico.editar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, patchSchema);
    if (!body.ok) return body.response;
    const result =
      "kind" in body.data
        ? await updatePromotion(session.organizationId, id, promocionSchema.parse(body.data))
        : await setPromotionActive(session.organizationId, id, body.data.active);
    if (!result.ok) return apiError(result.status, result.code, result.message);
    return Response.json({ id: result.id });
  }
);

/** Solo sin ventas: con inscripciones cobradas con su descuento responde 409 (se desactiva). */
export const DELETE = requireCapability(
  "academico.editar",
  async (session, _req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const result = await deletePromotion(session.organizationId, id);
    if (!result.ok) return apiError(result.status, result.code, result.message);
    return Response.json({ ok: true });
  }
);
