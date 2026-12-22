"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { notify } from "@/lib/notify";
import { MAX_MOTIVO, type NotaDeCreditoDto } from "@/lib/notas-de-credito";
import { formatearDiaCorto } from "@/lib/objetivo-facturacion";

/**
 * Notas de crédito de una venta (Facturación y Cobros): el documento que ANULA la
 * factura. Emitirla deja la venta sin factura (vuelve a Pendientes); la historia
 * de lo anulado queda acá. Leer pide `cobranza.ver`; emitir, `facturacion.editar`.
 */
export function CreditNotes({
  enrollmentId,
  tieneFactura,
  puedeEmitir = false,
  onChanged,
}: {
  enrollmentId: string;
  tieneFactura: boolean;
  puedeEmitir?: boolean;
  onChanged?: () => void;
}) {
  const [notas, setNotas] = useState<NotaDeCreditoDto[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [numero, setNumero] = useState("");
  const [fecha, setFecha] = useState("");
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    const res = await fetch(`/api/enrollments/${enrollmentId}/credit-notes`).catch(() => null);
    if (res?.ok) setNotas(((await res.json()) as { notas: NotaDeCreditoDto[] }).notas);
  }, [enrollmentId]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function emitir() {
    if (!numero.trim() || !fecha || guardando) return;
    setGuardando(true);
    const res = await fetch(`/api/enrollments/${enrollmentId}/credit-notes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ number: numero.trim(), issuedOn: fecha, reason: motivo.trim() || null }),
    }).catch(() => null);
    setGuardando(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
      notify.error(data?.error?.message ?? "No se pudo emitir la nota de crédito");
      return;
    }
    notify.success("Nota de crédito emitida. La venta vuelve a Pendientes de facturar.");
    setAbierto(false);
    setNumero("");
    setFecha("");
    setMotivo("");
    void cargar();
    onChanged?.();
  }

  const puedeAnular = puedeEmitir && tieneFactura;
  if (notas.length === 0 && !puedeAnular) return null;

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium">Notas de crédito</p>

      {notas.length > 0 && (
        <ul className="divide-y rounded-md border text-xs">
          {notas.map((n) => (
            <li key={n.id} className="space-y-0.5 px-3 py-2">
              <p>
                <span className="font-medium">NC {n.number}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {formatearDiaCorto(n.issuedOn)} · anula la factura {n.invoiceNumber}
                  {n.invoiceDate ? ` del ${formatearDiaCorto(n.invoiceDate)}` : ""}
                  {n.emisora ? ` (${n.emisora})` : ""}
                </span>
              </p>
              {n.reason && <p className="whitespace-pre-line text-muted-foreground">{n.reason}</p>}
              <p className="text-muted-foreground">
                {n.authorName ?? "Sin autor"} · {new Date(n.createdAt).toLocaleDateString("es")}
              </p>
            </li>
          ))}
        </ul>
      )}

      {puedeAnular &&
        (abierto ? (
          <div className="space-y-2 rounded-md border border-dashed p-3">
            <p className="text-xs text-muted-foreground">
              Anula la factura de esta venta (y la de los demás alumnos de la empresa que comparten el número). La venta vuelve a
              Pendientes de facturar.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={`nc-num-${enrollmentId}`}>Número de la nota</Label>
                <Input id={`nc-num-${enrollmentId}`} value={numero} onChange={(e) => setNumero(e.target.value)} maxLength={120} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`nc-fecha-${enrollmentId}`}>Fecha de la nota</Label>
                <Input id={`nc-fecha-${enrollmentId}`} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`nc-motivo-${enrollmentId}`}>Motivo (opcional)</Label>
              <Input id={`nc-motivo-${enrollmentId}`} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={MAX_MOTIVO} />
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={!numero.trim() || !fecha || guardando} onClick={() => void emitir()}>
                Emitir nota de crédito
              </Button>
              <Button size="sm" variant="outline" onClick={() => setAbierto(false)}>
                Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setAbierto(true)}>
            Anular factura con nota de crédito
          </Button>
        ))}
    </div>
  );
}
