import { redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { sessionCapabilities } from "@/lib/capabilities";
import { IssuingCompaniesClient } from "@/components/settings/issuing-companies-client";

export const dynamic = "force-dynamic";

/**
 * Nuestras empresas: las razones sociales PROPIAS que emiten facturas.
 *
 * Gate propio con `emisoras.editar` (2026-12-03: capacidad propia, repartible
 * desde /settings/roles), la misma que exige la API
 * (`/api/settings/issuing-companies`): la puerta del layout acepta varias
 * capacidades y no alcanza para decidir esta pantalla.
 */
export default async function IssuingCompaniesSettingsPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  if (!sessionCapabilities(session).includes("emisoras.editar")) redirect("/settings");
  return <IssuingCompaniesClient />;
}
