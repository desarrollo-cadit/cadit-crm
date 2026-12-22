import { z } from "zod";
import { apiError, parseBody, requireCapability } from "@/lib/api";
import { senaSchema } from "@/lib/senas";
import { crearSena, listarSenas } from "@/server/senas";

export const dynamic = "force-dynamic";

/** Las señas de la organización (`cobranza.ver`, como Cobros). `?contactId=` filtra por persona. */
export const GET = requireCapability("cobranza.ver", async (session, req: Request) => {
  const q = z
    .object({ contactId: z.string().min(1).max(64).optional() })
    .safeParse({ contactId: new URL(req.url).searchParams.get("contactId") ?? undefined });
  if (!q.success) return apiError(422, "invalid_query", "El contacto no es válido.");
  const { contactId } = q.data;
  return Response.json({ senas: await listarSenas(session.organizationId, { contactId }) });
});

/** Registra una seña: plata que entró antes de que exista la venta (`cobranza.registrar`). */
export const POST = requireCapability("cobranza.registrar", async (session, req: Request) => {
  const body = await parseBody(req, senaSchema);
  if (!body.ok) return body.response;
  const r = await crearSena(session.organizationId, body.data, session.userId);
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ sena: r.sena }, { status: 201 });
});
