import { apiError, requireCapability } from "@/lib/api";
import { esAnioValido } from "@/lib/objetivo-facturacion";
import { progresoDelObjetivo } from "@/server/billing-goals";

export const dynamic = "force-dynamic";

/**
 * 2026-12-03 — El gráfico «Objetivo de facturación» del inicio: lo facturado
 * acumulado (en USD) contra el ritmo esperado, y qué cotización oficial se usa.
 * Es plata: `cobranza.ver`, como el resto de las finanzas del inicio.
 */
export const GET = requireCapability("cobranza.ver", async (session, req: Request) => {
  const param = new URL(req.url).searchParams.get("year");
  const year = param ? Number(param) : new Date().getFullYear();
  if (!esAnioValido(year)) return apiError(422, "anio_invalido", "El año no es válido.");
  return Response.json(await progresoDelObjetivo(session.organizationId, year));
});
