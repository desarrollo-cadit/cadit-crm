"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { avisarQueCambiaronLasClases } from "@/lib/clases-cambiaron";
import { avisoDeExtension, diaCorto, efectoDelReemplazo } from "@/lib/clase-de-reemplazo";
import { notify } from "@/lib/notify";

/**
 * 2026-12-18 — Agregar una clase nueva a un grupo que lleva más clases de las
 * planeadas. Si el día elegido pasa el fin del grupo, ANTES de confirmar se
 * dice qué fecha de fin y de entrega final van a quedar; lo que se escribe lo
 * recalcula el servidor (`POST /api/cohorts/[id]/classes`, `planDeReemplazo`).
 */
export function NuevaClase({
  cohortId,
  onClose,
  onChanged,
}: {
  cohortId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const router = useRouter();
  const [fechas, setFechas] = useState<{ endDate: string | null; deliveryDeadline: string | null } | null>(
    null
  );
  const [errorDeCarga, setErrorDeCarga] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [topic, setTopic] = useState("");
  const [receso, setReceso] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let vigente = true;
    void (async () => {
      const res = await fetch(`/api/cohorts/${cohortId}`).catch(() => null);
      if (!vigente) return;
      if (!res?.ok) {
        // "No pude leerlo" no es "no tiene fin": sin las fechas no se puede avisar.
        setErrorDeCarga("No se pudo leer el fin del grupo.");
        return;
      }
      const { cohort } = (await res.json()) as {
        cohort: { endDate: string | null; deliveryDeadline: string | null };
      };
      setFechas({
        endDate: cohort.endDate?.slice(0, 10) ?? null,
        deliveryDeadline: cohort.deliveryDeadline?.slice(0, 10) ?? null,
      });
    })();
    return () => {
      vigente = false;
    };
  }, [cohortId]);

  const efecto =
    fechas && date
      ? efectoDelReemplazo({ endDate: fechas.endDate, deliveryDeadline: fechas.deliveryDeadline, reemplazo: date })
      : null;
  const aviso = efecto?.extiendeFin
    ? avisoDeExtension({ endDate: efecto.finNuevo, deliveryDeadline: efecto.entregaCorrida })
    : null;
  const puedeEnviar = Boolean(date && fechas);

  async function crear(confirmRecess: boolean) {
    setBusy(true);
    const res = await fetch(`/api/cohorts/${cohortId}/classes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        date,
        startTime: startTime || null,
        endTime: endTime || null,
        topic: topic.trim() || null,
        confirmRecess,
      }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as
        | { error?: { code?: string; message?: string } }
        | null;
      const message = body?.error?.message ?? "No se pudo crear la clase";
      if (body?.error?.code === "en_receso") {
        setReceso(message);
        return;
      }
      notify.error(message);
      return;
    }
    const { session } = (await res.json()) as { session: { number: number; aviso: string | null } };
    notify.success(`Clase ${session.number} creada.`, session.aviso ? { description: session.aviso } : undefined);
    avisarQueCambiaronLasClases(cohortId);
    if (session.aviso) router.refresh();
    onChanged();
    onClose();
  }

  return (
    <Modal onClose={onClose} busy={busy} dirty={Boolean(date || topic)} labelledBy="nueva-clase">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (puedeEnviar) void crear(receso !== null);
        }}
      >
        <h2 id="nueva-clase" className="pr-6 text-base font-semibold">
          Nueva clase
        </h2>
        <p className="text-sm text-muted-foreground">
          Se agrega al final del cronograma. Si queda después del fin del grupo, se estira el fin y se corre la
          entrega final.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Día
            <Input
              type="date"
              autoFocus
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setReceso(null);
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Desde
            <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Hasta
            <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">Sin horario, usa el del grupo.</p>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Tema (opcional)
          <Input value={topic} maxLength={200} onChange={(e) => setTopic(e.target.value)} />
        </label>

        {errorDeCarga && <p className="text-sm text-danger">{errorDeCarga}</p>}
        {efecto?.extiendeFin && (
          <div className="space-y-1 rounded-md border border-warning-border bg-warning-soft px-3 py-2 text-sm">
            <p>La clase queda después del fin del grupo, así que se actualizan las fechas:</p>
            <ul className="list-disc pl-5">
              <li>
                Fin del grupo: {fechas?.endDate ? diaCorto(fechas.endDate) : ""} →{" "}
                <strong>{efecto.finNuevo ? diaCorto(efecto.finNuevo) : ""}</strong>
              </li>
              {efecto.pideEntrega && fechas?.deliveryDeadline && efecto.entregaCorrida && (
                <li>
                  Entrega final: {diaCorto(fechas.deliveryDeadline)} →{" "}
                  <strong>{diaCorto(efecto.entregaCorrida)}</strong>
                </li>
              )}
            </ul>
          </div>
        )}
        {!aviso && efecto && !efecto.extiendeFin && (
          <p className="text-xs text-muted-foreground">Las fechas del grupo no cambian.</p>
        )}
        {receso && <p className="text-xs text-warning">{receso}</p>}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" size="sm" loading={busy} disabled={!puedeEnviar}>
            {receso ? "Confirmar igual" : efecto?.extiendeFin ? "Crear y mover el fin" : "Crear clase"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
