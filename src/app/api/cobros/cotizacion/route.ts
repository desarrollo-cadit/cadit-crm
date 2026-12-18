import { z } from "zod";
import { parseQuery, requireCapability } from "@/lib/api";
import { CURRENCIES } from "@/lib/db/schema";
import { onAfterCommit } from "@/lib/db/tenant-context";
import { cotizacionParaCobro, sincronizarCotizaciones } from "@/server/fx";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  recibida: z.enum(CURRENCIES),
  acreditada: z.enum(CURRENCIES),
  dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * 2026-12-18 (constitución 1.12.0) — La cotización OFICIAL (BCU / BCP) para
 * precargar un cobro en otra moneda: `rate` = unidades de la moneda recibida por
 * 1 de la acreditada, con el banco y el día de donde salió. Solo lee lo guardado;
 * si falta o está vieja pide una actualización DESPUÉS del commit y avisa con
 * `sincronizando` para que la pantalla vuelva a preguntar. Sin cotización
 * (`cotizacion: null`) la persona la escribe: no se inventa un número.
 *
 * `cobranza.registrar`: es lo que hace falta para cobrar, y solo viaja una
 * cotización pública, ningún dato de personas ni montos.
 */
export const GET = requireCapability("cobranza.registrar", async (session, req: Request) => {
  const q = parseQuery(new URL(req.url), querySchema);
  if (!q.ok) return q.response;
  const { cotizacion, actualizar } = await cotizacionParaCobro(session.organizationId, q.data);
  if (actualizar) {
    onAfterCommit(() => {
      void sincronizarCotizaciones(session.organizationId).catch((err) => {
        console.error("[fx] la actualización para un cobro falló:", err instanceof Error ? err.name : "error");
      });
    });
  }
  return Response.json({ cotizacion, sincronizando: actualizar });
});
