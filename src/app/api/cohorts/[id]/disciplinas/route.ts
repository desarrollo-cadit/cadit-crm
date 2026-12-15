import { apiError, parseBody, requireCapability } from "@/lib/api";
import { asignarDisciplinasBodySchema } from "@/lib/disciplinas";
import { asignarDisciplinas, vistaDeDisciplinas } from "@/server/disciplinas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * 2026-12-15 — Las etapas con ramas (disciplinas) de una especialización: cada
 * rama con su cantidad de alumnos y las personas sin disciplina.
 *
 * `academico.ver`, como `/modules/enrollments`: es la ficha académica de la
 * camada y no lleva plata. Asignar pide `disciplinas.asignar`.
 */
export const GET = requireCapability(
  "academico.ver",
  async (session, _req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const vista = await vistaDeDisciplinas(session.organizationId, id);
    if (!vista) return apiError(404, "not_found", "Especialización no encontrada");
    return Response.json(vista);
  }
);

/**
 * Asignación en LOTE (para la carga por planilla): todo o nada. Todo se valida
 * antes de escribir, con el número de la fila que falla; si una escritura falla
 * la excepción revierte el pedido entero.
 *
 * `disciplinas.asignar`.
 */
export const POST = requireCapability(
  "disciplinas.asignar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, asignarDisciplinasBodySchema);
    if (!body.ok) return body.response;
    const r = await asignarDisciplinas(session.organizationId, id, body.data.assignments);
    if (!r) return apiError(404, "not_found", "Especialización no encontrada");
    if (!r.ok) {
      return Response.json(
        { error: { code: r.code, message: r.message, ...(r.indice !== undefined ? { index: r.indice } : {}) } },
        { status: r.status }
      );
    }
    return Response.json(r, { status: 201 });
  }
);
