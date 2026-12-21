"use client";

import { useEffect, useId, useRef, useState } from "react";
import { UserMinus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Modal, useDirty } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { importeEnJuego, type ModoDeCuotas } from "@/lib/enrollment-withdraw";
import { notify } from "@/lib/notify";
import { formatAmount } from "@/lib/utils";
import type { Currency } from "@/lib/db/schema";

type Vista = {
  motivo: string;
  modulos: number;
  currency: Currency;
  pendiente: number;
  ventaSinPlan: number;
};

/**
 * "Dar de baja": la persona deja el grupo y pierde el acceso al contenido, sin
 * borrar nada (pagos, facturas, notas y certificados quedan). Pide el motivo y
 * qué pasa con lo que falta cobrar. La barrera es el servidor: una segunda baja
 * responde 409 y este diálogo lo dice.
 */
export function WithdrawEnrollmentDialog({
  enrollmentId,
  onClose,
  onDone,
}: {
  enrollmentId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const titleId = useId();
  const [vista, setVista] = useState<Vista | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [modo, setModo] = useState<ModoDeCuotas | null>(null);
  const [busy, setBusy] = useState(false);
  // Un doble clic no manda dos pedidos: el segundo ya vería `busy`, pero el
  // estado no se actualiza entre dos clics del mismo tick.
  const enVuelo = useRef(false);
  const dirty = useDirty({ reason, modo });

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const res = await fetch(`/api/enrollments/${enrollmentId}/withdraw`).catch(() => null);
      if (!vivo) return;
      if (!res?.ok) {
        const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? "No se pudo revisar la inscripción. Probá de nuevo.");
        return;
      }
      setVista((await res.json()) as Vista);
    })();
    return () => {
      vivo = false;
    };
  }, [enrollmentId]);

  const enJuego = vista ? importeEnJuego(vista) : 0;
  const motivoOk = reason.trim().length >= 3;
  const puedeConfirmar = Boolean(vista) && motivoOk && modo !== null && !busy && !error;

  async function confirmar() {
    if (!puedeConfirmar || enVuelo.current || modo === null) return;
    enVuelo.current = true;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/enrollments/${enrollmentId}/withdraw`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: reason.trim(), pendingInstallments: modo }),
    }).catch(() => null);
    if (res?.ok) {
      notify.success("Inscripción dada de baja");
      onDone();
      return;
    }
    const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    setError(body?.error?.message ?? "No se pudo dar de baja. Probá de nuevo.");
    setBusy(false);
    enVuelo.current = false;
  }

  return (
    <Modal onClose={onClose} dirty={dirty} busy={busy} labelledBy={titleId} className="max-w-lg">
      <div data-testid="withdraw-enrollment-dialog">
        <h3 id={titleId} className="mb-2 font-semibold">
          Dar de baja
        </h3>
        {error && !vista ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : !vista ? (
          <p className="text-sm text-muted-foreground">Revisando la inscripción…</p>
        ) : (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">{vista.motivo}</p>

            <div className="space-y-1.5">
              <Label htmlFor="baja-motivo">Motivo de la baja</Label>
              <Textarea
                id="baja-motivo"
                value={reason}
                maxLength={500}
                rows={2}
                placeholder="Ej.: se mudó, no puede cursar, pidió la baja…"
                onChange={(e) => setReason(e.target.value)}
              />
            </div>

            <fieldset className="space-y-2">
              <legend className="mb-1 font-medium">¿Qué pasa con lo que falta cobrar?</legend>
              <p className="text-xs text-muted-foreground">
                {enJuego > 0
                  ? `Falta cobrar ${formatAmount(enJuego, vista.currency)}. Lo ya pagado no se toca en ninguno de los dos casos.`
                  : "No hay nada pendiente de cobro. Lo ya pagado no se toca."}
              </p>
              <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 has-[:checked]:border-primary">
                <input
                  type="radio"
                  name="baja-cuotas"
                  className="mt-0.5"
                  checked={modo === "cancel"}
                  onChange={() => setModo("cancel")}
                />
                <span>
                  <span className="font-medium">Anular lo que falta cobrar</span>
                  <span className="block text-xs text-muted-foreground">
                    Las cuotas pendientes se anulan y deja de figurar en Cobros, morosidad y
                    Facturación. Si la reactivás, se reponen.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 has-[:checked]:border-primary">
                <input
                  type="radio"
                  name="baja-cuotas"
                  className="mt-0.5"
                  checked={modo === "keep"}
                  onChange={() => setModo("keep")}
                />
                <span>
                  <span className="font-medium">Dejarlo pendiente de cobro</span>
                  <span className="block text-xs text-muted-foreground">
                    La deuda sigue visible y se puede cobrar en Cobros, morosidad y Facturación.
                  </span>
                </span>
              </label>
            </fieldset>

            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Volver
          </Button>
          {vista && (
            <Button
              variant="destructive"
              onClick={() => void confirmar()}
              loading={busy}
              disabled={!puedeConfirmar}
            >
              {busy ? "Dando de baja…" : "Dar de baja"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** El botón "Dar de baja" con su diálogo. Solo con `inscripciones.editar` (lo decide quien lo monta). */
export function WithdrawEnrollmentAction({
  enrollmentId,
  onDone,
}: {
  enrollmentId: string;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <UserMinus className="h-4 w-4" />
        Dar de baja
      </Button>
      {open && (
        <WithdrawEnrollmentDialog
          enrollmentId={enrollmentId}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            onDone();
          }}
        />
      )}
    </>
  );
}
