import { apiError, requireCapability } from "@/lib/api";
import { sessionCapabilities } from "@/lib/capabilities";
import { precioDeInscripcion } from "@/server/promotion-pricing";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * El precio con el que el formulario de inscripción precarga el monto: el costo
 * del grupo (o el precio de lista del curso) con la mejor promoción vigente HOY.
 * Todo en CENTÉSIMOS. `price: null` = el grupo no tiene precio cargado.
 * `inscripciones.editar`, la misma capacidad que el alta.
 */
export const GET = requireCapability(
  "inscripciones.editar",
  async (session, _req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    if (!id) return apiError(404, "not_found", "Grupo no encontrado");
    return Response.json({
      price: await precioDeInscripcion(session.organizationId, id),
      // The form only offers "already paid" to whoever may record payments.
      canRegisterPayment: sessionCapabilities(session).includes("cobranza.registrar"),
    });
  }
);
