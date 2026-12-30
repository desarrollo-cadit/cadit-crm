import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { onAfterCommit } from "@/lib/db/tenant-context";
import { sujetoComercial } from "@/lib/aviso-inscripcion-comercial";
import { claveDeAviso, columnasDelSujeto } from "@/lib/staff-notices";

/**
 * Encola el aviso DENTRO de la transacción del alta y lo manda tras el commit
 * (mismo diseño que `billing-notices-queue.ts`: un fallo del correo nunca
 * deshace la inscripción; la periódica lo reintenta).
 */
export async function avisarInscripcionComercial(
  organizationId: string,
  enrollmentId: string,
  autor: string
): Promise<void> {
  const sujeto = sujetoComercial(enrollmentId, autor);
  await getDb()
    .insert(schema.staffNotice)
    .values({
      id: newId("staffNotice"),
      organizationId,
      ...columnasDelSujeto(sujeto),
      dedupKey: claveDeAviso(sujeto),
      kind: sujeto.kind,
      status: "pending",
      attempts: 0,
      claimedAt: null,
    })
    .onConflictDoNothing();
  onAfterCommit(() => {
    void import("@/server/aviso-inscripcion-comercial")
      .then((m) => m.enviarAvisoComercial(organizationId, sujeto))
      .catch(() => {});
  });
}
