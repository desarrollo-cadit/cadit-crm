import { redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { sessionCapabilities } from "@/lib/capabilities";
import { PromotionsClient } from "@/components/settings/promotions-client";

export const dynamic = "force-dynamic";

/**
 * Configuración › Promociones: descuentos con vigencia sobre el precio de lista
 * de los cursos y el popup que la web muestra mientras están vigentes.
 *
 * Gate propio con `academico.editar`, la misma capacidad que exigen las rutas
 * de escritura (`/api/settings/promotions`): la puerta del layout acepta varias
 * capacidades y no alcanza para decidir esta pantalla.
 */
export default async function PromocionesPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  if (!sessionCapabilities(session).includes("academico.editar")) redirect("/settings");
  return <PromotionsClient />;
}
