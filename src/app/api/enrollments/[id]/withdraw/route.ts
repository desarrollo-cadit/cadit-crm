import { apiError, parseBody, requireCapability } from "@/lib/api";
import { bajaSchema } from "@/lib/enrollment-withdraw";
import {
  darDeBajaInscripcion,
  reactivarInscripcion,
  vistaPreviaDeBaja,
} from "@/server/enrollment-withdraw";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Dar de baja una inscripción (el alumno deja el grupo sin borrar nada) y
 * deshacerlo. Misma capacidad que el alta y la edición comercial
 * (`inscripciones.editar`). La barrera es `darDeBajaInscripcion`, que decide
 * dentro de la transacción con las filas bloqueadas: una segunda baja responde
 * 409 `ya_de_baja` y no toca nada.
 */

/** Qué pasaría: cuánto falta cobrar y si se puede. Para el diálogo, antes de confirmar. */
export const GET = requireCapability(
  "inscripciones.editar",
  async (session, _req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const vista = await vistaPreviaDeBaja(session.organizationId, id);
    if (!vista.ok) return apiError(vista.status, vista.code, vista.message);
    return Response.json(vista);
  }
);

export const POST = requireCapability(
  "inscripciones.editar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, bajaSchema);
    if (!body.ok) return body.response;
    const r = await darDeBajaInscripcion(session.organizationId, id, body.data, session.userId);
    if (!r.ok) return apiError(r.status, r.code, r.message);
    return Response.json(r.data);
  }
);

/** Reactivar: deshace la baja (y repone las cuotas que esa baja anuló). */
export const DELETE = requireCapability(
  "inscripciones.editar",
  async (session, _req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const r = await reactivarInscripcion(session.organizationId, id, session.userId);
    if (!r.ok) return apiError(r.status, r.code, r.message);
    return Response.json(r.data);
  }
);
