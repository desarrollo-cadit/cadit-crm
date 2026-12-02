import { requireCapability } from "@/lib/api";
import { listIssuingCompanies } from "@/server/issuing-companies";

export const dynamic = "force-dynamic";

/**
 * La lista de nuestras empresas para ELEGIR la que emite una factura desde el
 * alta y la edición comercial de una inscripción (`inscripciones.editar`, la
 * misma capacidad que esas escrituras). Es de solo lectura y trae las
 * archivadas marcadas: la edición de una venta vieja tiene que poder mostrar
 * la emisora que ya tenía. Administración, que factura desde su pantalla, la
 * recibe en `GET /api/facturacion`; gestionarla es `configuracion.editar`.
 */
export const GET = requireCapability("inscripciones.editar", async (session) => {
  return Response.json({ emisoras: await listIssuingCompanies(session.organizationId) });
});
