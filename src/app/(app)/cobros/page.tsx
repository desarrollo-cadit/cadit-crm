import { redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { sessionCapabilities } from "@/lib/capabilities";
import { CobrosClient } from "@/components/cobros/cobros-client";

export const dynamic = "force-dynamic";

/**
 * 2026-12-03 — COBROS: quién pagó de verdad, aparte de Facturación.
 *
 * `cobranza.ver`, como el menú y como `GET /api/cobros`: cada fila lleva el monto
 * pactado y lo cobrado. Registrar el cobro pide además `cobranza.registrar`, y
 * anular un pago, `cobranza.editar`; sin ellas la pantalla es de lectura y no
 * ofrece botones que devolverían 403. No hay capacidad nueva: es la misma
 * información y la misma gente que ya ve Facturación y Finanzas.
 *
 * Gate en el servidor y no sólo en el menú: esconder el enlace no protege una
 * URL que se puede tipear.
 */
export default async function CobrosPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  const caps = sessionCapabilities(session);
  if (!caps.includes("cobranza.ver")) redirect("/");

  return (
    <div className="h-full overflow-y-auto">
      <CobrosClient
        puedeRegistrar={caps.includes("cobranza.registrar")}
        puedeCorregir={caps.includes("cobranza.editar")}
        puedeCorregirMedio={caps.includes("cobranza.medio")}
        puedeAnotarRecibo={caps.includes("facturacion.editar")}
        puedeNotas={caps.includes("facturacion.notas")}
      />
    </div>
  );
}
