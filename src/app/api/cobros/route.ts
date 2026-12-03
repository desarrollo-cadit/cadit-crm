import { requireCapability } from "@/lib/api";
import { listarCobros } from "@/server/cobros";

export const dynamic = "force-dynamic";

/**
 * 2026-12-03 — COBROS: una fila por venta con lo pactado, lo cobrado y el saldo.
 * Es plata: `cobranza.ver`, la misma que Facturación y Finanzas.
 */
export const GET = requireCapability("cobranza.ver", async (session) => {
  return Response.json({ filas: await listarCobros(session.organizationId) });
});
