import { apiError, parseBody, requireCapability } from "@/lib/api";
import { onAfterCommit } from "@/lib/db/tenant-context";
import { esAnioValido, objetivoSchema } from "@/lib/objetivo-facturacion";
import { borrarObjetivo, guardarObjetivo } from "@/server/billing-goals";
import { sincronizarCotizaciones } from "@/server/fx";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ year: string }> };

async function anioDe(ctx: Params): Promise<number | null> {
  const n = Number((await ctx.params).year);
  return esAnioValido(n) ? n : null;
}

/**
 * Crea o cambia el objetivo de UN año (en centésimos de USD). Después de
 * confirmar, se aseguran las cotizaciones de ese año: si el objetivo es de un año
 * con facturas, hacen falta las cotizaciones de sus fechas.
 */
export const PUT = requireCapability("objetivos.editar", async (session, req: Request, ctx: Params) => {
  const year = await anioDe(ctx);
  if (year === null) return apiError(422, "anio_invalido", "El año no es válido.");
  const body = await parseBody(req, objetivoSchema);
  if (!body.ok) return body.response;

  const objetivo = await guardarObjetivo(session.organizationId, year, body.data.amount, session.userId);
  onAfterCommit(() => {
    void sincronizarCotizaciones(session.organizationId, { anio: year }).catch(() => undefined);
  });
  return Response.json({ objetivo });
});

export const DELETE = requireCapability("objetivos.editar", async (session, _req: Request, ctx: Params) => {
  const year = await anioDe(ctx);
  if (year === null) return apiError(422, "anio_invalido", "El año no es válido.");
  const borrado = await borrarObjetivo(session.organizationId, year);
  if (!borrado) return apiError(404, "not_found", "Ese año no tiene objetivo cargado.");
  return Response.json({ deleted: true });
});
