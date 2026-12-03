import { requireCapability } from "@/lib/api";
import { onAfterCommit } from "@/lib/db/tenant-context";
import { sincronizarCotizaciones } from "@/server/fx";

export const dynamic = "force-dynamic";

/**
 * «Actualizar cotizaciones»: trae del BCU y del BCP lo que falte y lo guarda.
 * Responde 202 enseguida y corre DESPUÉS del commit (el HTTP a la fuente no
 * sostiene la transacción del pedido); la pantalla vuelve a leer la última
 * cotización guardada. Nunca lanza: un fallo de la fuente queda en el log y las
 * cotizaciones ya guardadas siguen valiendo.
 */
export const POST = requireCapability("objetivos.editar", async (session) => {
  onAfterCommit(() => {
    void sincronizarCotizaciones(session.organizationId).catch((err) => {
      console.error("[fx] la actualización manual falló:", err instanceof Error ? err.name : "error");
    });
  });
  return Response.json({ started: true }, { status: 202 });
});
