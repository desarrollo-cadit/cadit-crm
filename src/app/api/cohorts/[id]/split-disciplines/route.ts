import { apiError, parseBody, requireCapability } from "@/lib/api";
import { dividirModuloBodySchema } from "@/lib/dividir-modulo";
import { dividirModuloEnDisciplinas } from "@/server/dividir-modulo";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * 2026-12-15 — Dividir un módulo YA en curso en N disciplinas (ramas), con
 * efecto retroactivo: la original queda como la primera rama y las demás nacen
 * con sus clases copiadas y la asistencia de sus alumnos movida.
 *
 * `dryRun` es TRUE por defecto: devuelve el plan y no escribe nada. Ejecutar
 * pide `dryRun: false` explícito. La ejecución es todo o nada: ante cualquier
 * falla el servidor LANZA y la transacción del pedido revierte.
 *
 * `disciplinas.asignar`. Ausencia = 404.
 */
export const POST = requireCapability(
  "disciplinas.asignar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, dividirModuloBodySchema);
    if (!body.ok) return body.response;
    const { dryRun, branches } = body.data;
    const r = await dividirModuloEnDisciplinas(
      session.organizationId,
      id,
      { branches },
      { dryRun: dryRun ?? true, actor: session.userId }
    );
    if (!r) return apiError(404, "not_found", "Módulo no encontrado");
    if (!r.ok) {
      return Response.json(
        { error: { code: r.code, message: r.message, errors: r.errores } },
        { status: r.status }
      );
    }
    return Response.json(r, { status: r.dryRun ? 200 : 201 });
  }
);
