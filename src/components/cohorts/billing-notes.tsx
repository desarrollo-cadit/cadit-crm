"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/lib/notify";
import { NOTA_MAX, type NotaDeCobroDto } from "@/lib/notas-de-cobro";
import { cuandoVenceDesde, fechaDeRecordatorio } from "@/lib/recordatorios";

/**
 * Notas de cobranza de una venta (Facturación y Cobros): lo acordado con quien
 * paga, con una fecha de promesa opcional. Con fecha, el día que vence le llega
 * un correo a quienes reciben los avisos de cobranza. Leer pide `cobranza.ver`
 * (la pantalla ya lo exige); escribir, `facturacion.notas` (`puedeEscribir`).
 */
export function BillingNotes({
  enrollmentId,
  puedeEscribir = false,
  onChanged,
}: {
  enrollmentId: string;
  puedeEscribir?: boolean;
  /** Called after a note is added, resolved, reopened or deleted, so a list showing the notes can refresh. */
  onChanged?: () => void;
}) {
  const [notes, setNotes] = useState<NotaDeCobroDto[]>([]);
  const [today, setToday] = useState("");
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/enrollments/${enrollmentId}/billing-notes`).catch(() => null);
    if (res?.ok) {
      const data = (await res.json()) as { notes: NotaDeCobroDto[]; today: string };
      setNotes(data.notes);
      setToday(data.today);
    }
    setLoading(false);
  }, [enrollmentId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  async function readError(res: Response | null, fallback: string) {
    const data = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    return data?.error?.message ?? fallback;
  }

  async function add() {
    if (!body.trim() || saving) return;
    setSaving(true);
    const res = await fetch(`/api/enrollments/${enrollmentId}/billing-notes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: body.trim(), dueDate: dueDate || null }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      notify.error(await readError(res, "No se pudo guardar la nota"));
      return;
    }
    notify.success(dueDate ? "Nota guardada. Te avisamos el día de la promesa." : "Nota guardada.");
    setBody("");
    setDueDate("");
    void refetch();
    onChanged?.();
  }

  async function change(id: string, action: "hecho" | "reabrir" | "eliminar") {
    if (action === "eliminar" && !window.confirm("¿Borrar esta nota?")) return;
    const res = await fetch(`/api/billing-notes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    }).catch(() => null);
    if (!res?.ok) notify.error(await readError(res, "No se pudo actualizar la nota"));
    void refetch();
    onChanged?.();
  }

  if (loading) return <Skeleton className="h-8 w-full" />;
  if (notes.length === 0 && !puedeEscribir) return null;

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium">Notas de cobranza</p>

      {notes.length > 0 && (
        <ul className="divide-y rounded-md border text-xs">
          {notes.map((n) => {
            const promesa = n.dueDate !== null;
            const resuelta = n.doneAt !== null;
            const vencida = promesa && !resuelta && n.dueDate! <= today;
            return (
              <li key={n.id} className="space-y-1 px-3 py-2">
                <p className={resuelta ? "whitespace-pre-line text-muted-foreground line-through" : "whitespace-pre-line"}>
                  {n.body}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                  {promesa && (
                    <span className={vencida ? "font-medium text-destructive" : undefined}>
                      Promesa: {fechaDeRecordatorio(n.dueDate!)}
                      {!resuelta && today ? ` · ${cuandoVenceDesde(n.dueDate!, today)}` : ""}
                      {resuelta ? " · cumplida" : ""}
                    </span>
                  )}
                  <span>
                    {n.authorName ?? "Sin autor"} · {new Date(n.createdAt).toLocaleDateString("es")}
                  </span>
                  {puedeEscribir && (
                    <span className="ml-auto flex gap-3">
                      {promesa && (
                        <button
                          type="button"
                          className="underline hover:text-foreground"
                          onClick={() => void change(n.id, resuelta ? "reabrir" : "hecho")}
                        >
                          {resuelta ? "reabrir" : "marcar cumplida"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="underline hover:text-destructive"
                        onClick={() => void change(n.id, "eliminar")}
                      >
                        borrar
                      </button>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {puedeEscribir && (
        <div className="space-y-2 rounded-md border border-dashed p-3">
          <Textarea
            aria-label="Nueva nota de cobranza"
            placeholder="Ej.: pagará en 2 facturas, una en marzo"
            rows={2}
            maxLength={NOTA_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor={`nota-fecha-${enrollmentId}`} className="text-xs">
                Fecha de promesa (opcional)
              </Label>
              <Input
                id={`nota-fecha-${enrollmentId}`}
                type="date"
                className="h-8 w-40"
                value={dueDate}
                min={today || undefined}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
            <Button size="sm" disabled={!body.trim() || saving} onClick={() => void add()}>
              Agregar nota
            </Button>
          </div>
          {dueDate && (
            <p className="text-xs text-muted-foreground">
              El {fechaDeRecordatorio(dueDate)} a las 08:00 sale un correo a quienes reciben los avisos de cobranza.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
