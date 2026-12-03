import { requireCapability } from "@/lib/api";
import { sessionCapabilities } from "@/lib/capabilities";
import { listarObjetivos, progresoDelObjetivo } from "@/server/billing-goals";
import { resumenDeCotizaciones } from "@/server/fx";

export const dynamic = "force-dynamic";

/**
 * 2026-12-03 — Objetivo de facturación anual (Configuración): los objetivos de
 * cada año, la última cotización guardada de cada moneda y —solo con
 * `cobranza.ver`— cuánto se lleva facturado. El AVANCE es plata: quien puede
 * fijar el objetivo pero no ver cobranza lo ve sin él (un dato que no se debe
 * ver no se calcula ni viaja).
 */
export const GET = requireCapability("objetivos.editar", async (session) => {
  const puedeVerAvance = sessionCapabilities(session).includes("cobranza.ver");
  const objetivos = await listarObjetivos(session.organizationId);
  const filas = await Promise.all(
    objetivos.map(async (o) => ({
      ...o,
      progreso: puedeVerAvance ? await progresoDelObjetivo(session.organizationId, o.year) : null,
    }))
  );
  return Response.json({
    objetivos: filas,
    cotizaciones: await resumenDeCotizaciones(session.organizationId),
    puedeVerAvance,
    anioActual: new Date().getFullYear(),
  });
});
