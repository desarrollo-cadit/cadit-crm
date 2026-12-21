"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/notify";

export type BajaDeLaLista = {
  id: string;
  name: string;
  withdrawn: { at: string; reason: string; debt: "cancelled" | "kept" | null };
};

const fecha = (iso: string) =>
  new Intl.DateTimeFormat("es-UY", { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));

/** Reactiva una baja (deshace "Dar de baja"). Solo con `inscripciones.editar`. */
export function ReactivateEnrollmentButton({
  enrollmentId,
  onDone,
}: {
  enrollmentId: string;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  async function reactivar() {
    if (busy) return;
    setBusy(true);
    const res = await fetch(`/api/enrollments/${enrollmentId}/withdraw`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      notify.success("Inscripción reactivada");
      onDone();
      return;
    }
    const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    notify.error(body?.error?.message ?? "No se pudo reactivar la inscripción.");
  }
  return (
    <Button variant="outline" size="sm" loading={busy} onClick={() => void reactivar()}>
      Reactivar
    </Button>
  );
}

/**
 * Las bajas del grupo, aparte de la lista de cursantes y plegadas: se ven (con
 * fecha y motivo) pero no se mezclan con quienes cursan. Con
 * `inscripciones.editar` se pueden reactivar.
 */
export function WithdrawnSection({
  bajas,
  canEdit,
  onChanged,
}: {
  bajas: BajaDeLaLista[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  if (bajas.length === 0) return null;

  return (
    <details className="rounded-md border" data-testid="withdrawn-section">
      <summary className="cursor-pointer px-4 py-2 text-sm font-medium">
        Bajas ({bajas.length})
      </summary>
      <ul className="divide-y border-t text-sm">
        {bajas.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
            <div>
              <p className="font-medium">{b.name}</p>
              <p className="text-xs text-muted-foreground">
                Baja el {fecha(b.withdrawn.at)} · {b.withdrawn.reason}
                {b.withdrawn.debt === "kept" && " · lo que faltaba cobrar quedó pendiente"}
                {b.withdrawn.debt === "cancelled" && " · lo que faltaba cobrar se anuló"}
              </p>
            </div>
            {canEdit && <ReactivateEnrollmentButton enrollmentId={b.id} onDone={onChanged} />}
          </li>
        ))}
      </ul>
    </details>
  );
}
