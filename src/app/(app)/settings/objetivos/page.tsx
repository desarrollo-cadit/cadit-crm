import { redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { sessionCapabilities } from "@/lib/capabilities";
import { ObjetivosClient } from "@/components/settings/objetivos-client";

export const dynamic = "force-dynamic";

/**
 * Objetivo de facturación anual (en USD) y las cotizaciones oficiales que lo
 * miden. Gate propio con `objetivos.editar`, la misma capacidad que exige la API
 * (`/api/settings/billing-goals`): la puerta del layout acepta varias
 * capacidades y no alcanza para decidir esta pantalla.
 */
export default async function ObjetivosSettingsPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  if (!sessionCapabilities(session).includes("objetivos.editar")) redirect("/settings");
  return <ObjetivosClient />;
}
