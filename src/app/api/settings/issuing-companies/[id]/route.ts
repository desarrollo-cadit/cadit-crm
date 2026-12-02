import { z } from "zod";
import { apiError, parseBody, requireCapability } from "@/lib/api";
import { emisoraSchema } from "@/lib/emisoras";
import { updateIssuingCompany } from "@/server/issuing-companies";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchSchema = emisoraSchema.partial().extend({
  /** `true` archiva, `false` reactiva. No hay borrado: una factura vieja sigue apuntando a su emisora. */
  archived: z.boolean().optional(),
});

/** Editar, archivar y reactivar una de nuestras empresas. Misma capacidad que el alta. */
export const PATCH = requireCapability(
  "configuracion.editar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, patchSchema);
    if (!body.ok) return body.response;
    const result = await updateIssuingCompany(session.organizationId, id, body.data);
    if (!result.ok) return apiError(result.status, result.code, result.message);
    return Response.json({ emisora: result.emisora });
  }
);
