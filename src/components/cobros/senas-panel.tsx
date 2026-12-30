"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PiggyBank } from "lucide-react";
import { ContactPicker } from "@/components/contacts/contact-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal, useDirty } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import type { FilaDeCobro } from "@/lib/cobros";
import { ETIQUETA_DE_MEDIO, MEDIOS_DE_PAGO_ELEGIBLES, etiquetaDeMedio } from "@/lib/medios-de-pago";
import { notify } from "@/lib/notify";
import { formatearDiaCorto } from "@/lib/objetivo-facturacion";
import type { SenaDto } from "@/lib/senas";
import type { ContactDto } from "@/lib/types";
import { formatAmount } from "@/lib/utils";
import { useRefetchOnReturn } from "@/components/use-refetch-on-return";

/**
 * Señas de clientes (Cobros): la plata que una persona deja ANTES de tener una
 * venta. Se registra a nombre de la persona y, cuando se inscribe, se aplica a su
 * venta (queda como un pago con la fecha en que entró). Si no se usa, se devuelve.
 * Leer pide `cobranza.ver`; registrar y aplicar, `cobranza.registrar`; devolver,
 * `cobranza.editar`.
 */

const MONEDAS = ["UYU", "USD", "PYG"] as const;
const hoy = () => new Date().toISOString().slice(0, 10);

async function mensajeDeError(res: Response | null, respaldo: string) {
  const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? respaldo;
}

export function SenasPanel({
  filas,
  puedeRegistrar,
  puedeDevolver,
  onApplied,
}: {
  /** Las ventas de Cobros: de ahí salen a las que se puede aplicar una seña. */
  filas: readonly FilaDeCobro[];
  puedeRegistrar: boolean;
  puedeDevolver: boolean;
  /** Se aplicó una seña: Cobros tiene que recargar sus ventas. */
  onApplied: () => void;
}) {
  const [senas, setSenas] = useState<SenaDto[] | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [historial, setHistorial] = useState(false);
  const [nueva, setNueva] = useState(false);
  const [aplicando, setAplicando] = useState<SenaDto | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/deposits").catch(() => null);
    if (res?.ok) setSenas(((await res.json()) as { senas: SenaDto[] }).senas);
  }, []);
  useEffect(() => {
    void cargar();
  }, [cargar]);
  useRefetchOnReturn(cargar);

  const disponibles = useMemo(() => (senas ?? []).filter((s) => s.estado === "disponible"), [senas]);
  const resueltas = useMemo(() => (senas ?? []).filter((s) => s.estado !== "disponible"), [senas]);

  async function devolver(s: SenaDto) {
    if (!window.confirm(`¿Devolver la seña de ${s.contactName}?`)) return;
    const res = await fetch(`/api/deposits/${s.id}/refund`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    }).catch(() => null);
    if (!res?.ok) notify.error(await mensajeDeError(res, "No se pudo devolver la seña."));
    else notify.success("Seña devuelta.");
    void cargar();
  }

  if (senas === null) return null;
  if (senas.length === 0 && !puedeRegistrar) return null;

  const totales = new Map<string, number>();
  for (const s of disponibles) totales.set(s.currency, (totales.get(s.currency) ?? 0) + s.amount);

  return (
    <section className="rounded-lg border bg-card" aria-label="Señas de clientes">
      <button
        type="button"
        aria-expanded={abierto}
        className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left"
        onClick={() => setAbierto((v) => !v)}
      >
        <PiggyBank className="h-4 w-4" aria-hidden />
        <span className="text-sm font-semibold">Señas</span>
        <Badge variant={disponibles.length > 0 ? "warning-strong" : "secondary"}>
          {disponibles.length} sin aplicar
        </Badge>
        {[...totales.entries()].map(([moneda, monto]) => (
          <span key={moneda} className="text-xs tabular-nums text-muted-foreground">
            {formatAmount(monto, moneda)}
          </span>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">{abierto ? "Ocultar" : "Ver"}</span>
      </button>

      {abierto && (
        <div className="space-y-3 border-t px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Plata que una persona dejó antes de inscribirse. Cuando tiene su venta, se aplica como un pago de esa venta.
            </p>
            {puedeRegistrar && (
              <Button size="sm" onClick={() => setNueva(true)}>
                Registrar seña
              </Button>
            )}
          </div>

          {disponibles.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay señas sin aplicar.</p>
          ) : (
            <ul className="divide-y rounded-md border text-sm">
              {disponibles.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                  <div className="min-w-[12rem] flex-1">
                    <p className="font-medium">{s.contactName}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.concept ? `${s.concept} · ` : ""}
                      {formatearDiaCorto(s.paidOn)} · {etiquetaDeMedio(s.method)}
                      {s.bank ? ` · ${s.bank}` : ""}
                    </p>
                  </div>
                  <span className="font-semibold tabular-nums text-success">{formatAmount(s.amount, s.currency)}</span>
                  <div className="flex gap-2">
                    {puedeRegistrar && (
                      <Button size="sm" onClick={() => setAplicando(s)}>
                        Aplicar a una venta
                      </Button>
                    )}
                    {puedeDevolver && (
                      <Button size="sm" variant="outline" onClick={() => void devolver(s)}>
                        Devolver
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {resueltas.length > 0 && (
            <div>
              <button
                type="button"
                className="text-xs text-muted-foreground underline hover:text-foreground"
                onClick={() => setHistorial((v) => !v)}
              >
                {historial ? "Ocultar" : "Ver"} señas aplicadas y devueltas ({resueltas.length})
              </button>
              {historial && (
                <ul className="mt-2 divide-y rounded-md border text-xs">
                  {resueltas.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-x-4 px-3 py-2">
                      <span className="min-w-[10rem] flex-1">
                        {s.contactName}
                        {s.concept ? ` · ${s.concept}` : ""}
                      </span>
                      <span className="tabular-nums">{formatAmount(s.amount, s.currency)}</span>
                      <Badge variant={s.estado === "aplicada" ? "success" : "secondary"}>
                        {s.estado === "aplicada" ? "Aplicada" : "Devuelta"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {nueva && (
        <NuevaSena
          onClose={() => setNueva(false)}
          onSaved={() => {
            setNueva(false);
            void cargar();
          }}
        />
      )}
      {aplicando && (
        <AplicarSena
          sena={aplicando}
          filas={filas}
          onClose={() => setAplicando(null)}
          onSaved={() => {
            setAplicando(null);
            void cargar();
            onApplied();
          }}
        />
      )}
    </section>
  );
}

function NuevaSena({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [contacto, setContacto] = useState<ContactDto | null>(null);
  const [monto, setMonto] = useState<number | null>(null);
  const [moneda, setMoneda] = useState<(typeof MONEDAS)[number]>("UYU");
  const [fecha, setFecha] = useState(hoy());
  const [medio, setMedio] = useState("transferencia");
  const [banco, setBanco] = useState("");
  const [concepto, setConcepto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const dirty = useDirty({ contacto: contacto?.id ?? null, monto, fecha, medio, banco, concepto });

  async function guardar() {
    if (!contacto || !monto) return;
    setGuardando(true);
    const res = await fetch("/api/deposits", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contactId: contacto.id,
        amount: monto,
        currency: moneda,
        paidOn: fecha,
        method: medio,
        bank: banco.trim() || null,
        concept: concepto.trim() || null,
      }),
    }).catch(() => null);
    setGuardando(false);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No se pudo registrar la seña."));
      return;
    }
    notify.success("Seña registrada.");
    onSaved();
  }

  return (
    <Modal onClose={onClose} dirty={dirty} busy={guardando} labelledBy="sena-title" className="max-w-md">
      <h3 id="sena-title" className="mb-3 font-semibold">
        Registrar seña
      </h3>
      <div className="space-y-3">
        <ContactPicker id="sena-contacto" label="Persona" value={contacto} onChange={setContacto} />
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="sena-monto">Monto</Label>
            <MoneyInput id="sena-monto" value={monto} onChange={setMonto} currency={moneda} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sena-moneda">Moneda</Label>
            <Select id="sena-moneda" value={moneda} onChange={(e) => setMoneda(e.target.value as (typeof MONEDAS)[number])}>
              {MONEDAS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sena-fecha">Fecha en que entró</Label>
          <Input id="sena-fecha" type="date" value={fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sena-medio">Medio</Label>
          <Select id="sena-medio" value={medio} onChange={(e) => setMedio(e.target.value)}>
            {MEDIOS_DE_PAGO_ELEGIBLES.map((m) => (
              <option key={m} value={m}>
                {ETIQUETA_DE_MEDIO[m]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sena-banco">Banco</Label>
          <Input id="sena-banco" value={banco} maxLength={120} onChange={(e) => setBanco(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sena-concepto">Para qué es (opcional)</Label>
          <Input id="sena-concepto" value={concepto} maxLength={500} placeholder="Ej.: Revit, marzo" onChange={(e) => setConcepto(e.target.value)} />
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button disabled={guardando || !contacto || !monto || !fecha} onClick={() => void guardar()}>
          {guardando ? "Guardando…" : "Registrar seña"}
        </Button>
      </div>
    </Modal>
  );
}

function AplicarSena({
  sena,
  filas,
  onClose,
  onSaved,
}: {
  sena: SenaDto;
  filas: readonly FilaDeCobro[];
  onClose: () => void;
  onSaved: () => void;
}) {
  // Solo ventas de la misma persona y moneda en las que la seña entra en el saldo.
  const candidatas = useMemo(
    () => filas.filter((f) => f.contactId === sena.contactId && f.currency === sena.currency && f.saldo >= sena.amount),
    [filas, sena]
  );
  const [elegida, setVentaId] = useState("");
  // The candidates can change under an open dialog (silent refetch): derive, don't freeze.
  const ventaId = candidatas.some((f) => f.ventaId === elegida) ? elegida : (candidatas[0]?.ventaId ?? "");
  const [guardando, setGuardando] = useState(false);

  async function aplicar() {
    if (!ventaId) return;
    setGuardando(true);
    const res = await fetch(`/api/deposits/${sena.id}/apply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enrollmentId: ventaId }),
    }).catch(() => null);
    setGuardando(false);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No se pudo aplicar la seña."));
      return;
    }
    notify.success("Seña aplicada: quedó como un pago de la venta.");
    onSaved();
  }

  return (
    <Modal onClose={onClose} busy={guardando} labelledBy="aplicar-sena-title" className="max-w-md">
      <h3 id="aplicar-sena-title" className="mb-1 font-semibold">
        Aplicar seña a una venta
      </h3>
      <p className="mb-3 text-sm">
        <span className="font-medium">{sena.contactName}</span> · {formatAmount(sena.amount, sena.currency)}
      </p>
      {candidatas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Esta persona no tiene una venta en {sena.currency} con saldo suficiente para esta seña. Inscribila primero y volvé
          a intentar.
        </p>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="aplicar-venta">Venta</Label>
          <Select id="aplicar-venta" value={ventaId} onChange={(e) => setVentaId(e.target.value)}>
            {candidatas.map((f) => (
              <option key={f.ventaId} value={f.ventaId}>
                {f.cohorte ? `${f.curso} — ${f.cohorte}` : f.curso} · saldo {formatAmount(f.saldo, f.currency)}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button disabled={guardando || !ventaId} onClick={() => void aplicar()}>
          {guardando ? "Aplicando…" : "Aplicar seña"}
        </Button>
      </div>
    </Modal>
  );
}
