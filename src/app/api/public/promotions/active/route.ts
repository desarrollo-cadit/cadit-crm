import { withOrganization } from "@/lib/api";
import { corsPreflight, withCors } from "@/lib/cors";
import { resolveSoleOrganizationId } from "@/server/public-catalog";
import { popupActivo } from "@/server/promotions";

export const dynamic = "force-dynamic";

/** Preflight: la web consume la promoción desde otro dominio. */
export function OPTIONS(req: Request) {
  return corsPreflight(req);
}

/**
 * La promoción que la web anuncia en el popup: la vigente HOY (días inclusivos,
 * en la zona de la academia) que tiene imagen, o `{ promotion: null }`. Sin
 * sesión pero CON alcance (`withOrganization`), igual que el catálogo.
 *
 * Cache corto: al vencer o apagar una promoción el popup tiene que irse en
 * minutos, no horas.
 */
export const GET = withOrganization(
  "public:promocion-activa",
  async (_req: Request) => resolveSoleOrganizationId(),
  () =>
    Response.json(
      { error: { code: "no_organization", message: "Promociones no disponibles" } },
      { status: 503 }
    ),
  async (organizationId, req: Request) => {
    const promotion = await popupActivo(organizationId);
    return withCors(
      req,
      Response.json({ promotion }, { headers: { "Cache-Control": "public, max-age=60" } })
    );
  }
);
