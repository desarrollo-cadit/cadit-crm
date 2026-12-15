import { apiError, parseBody, requireCapability } from "@/lib/api";
import { asignarDisciplinaBodySchema } from "@/lib/disciplinas";
import { asignarDisciplina } from "@/server/disciplinas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * 2026-12-15 — Asignar (o mover) a una persona a UNA disciplina de una etapa con
 * ramas de su especialización. `[id]` es la inscripción MADRE (la de la
 * especialización); el cuerpo dice la rama.
 *
 * Mover de una rama a otra borra la hija vieja solo si no tiene historia: con
 * asistencia, notas o entregas responde 409 `modulo_con_historia`. Idempotente:
 * pedir la rama que ya cursa no escribe nada.
 *
 * `disciplinas.asignar` (Dirección y Coordinación).
 */
export const PUT = requireCapability(
  "disciplinas.asignar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, asignarDisciplinaBodySchema);
    if (!body.ok) return body.response;
    const r = await asignarDisciplina(session.organizationId, id, body.data.branchCohortId);
    if (!r.ok) return apiError(r.status, r.code, r.message);
    return Response.json(r);
  }
);
