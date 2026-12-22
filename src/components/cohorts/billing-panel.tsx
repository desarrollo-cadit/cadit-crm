"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/lib/notify";
import { ETIQUETA_DE_MEDIO, MEDIOS_DE_PAGO_ELEGIBLES, etiquetaDeMedio } from "@/lib/medios-de-pago";
import { formatAmount, formatCalendarDay } from "@/lib/utils";
import { Modal, useDirty } from "@/components/ui/modal";
import { MontoDeCobro, type ValorDeCobro } from "@/components/cobros/monto-de-cobro";
import { leyendaDeCotizacion } from "@/lib/cobro-moneda";

type Currency = "UYU" | "PYG" | "USD";
type Status = "pagada" | "parcial" | "vencida" | "pendiente";

type Installment = {
  id: string;
  number: number;
  dueDate: string;
  amount: number;
  currency: Currency;
  paid: number;
  balance: number;
  status: Status;
  canceledAt: string | null;
};

type Payment = {
  id: string;
  installmentId: string | null;
  amount: number;
  currency: Currency;
  /** Lo que entró si se pagó en otra moneda, con la cotización congelada. */
  received: {
    currency: Currency;
    amount: number;
    fxRate: number;
    fxRateDate: string | null;
    fxSource: string;
  } | null;
  paidAt: string;
  method: string;
  receiptNumber: string | null;
  bank: string | null;
  voidedAt: string | null;
  voidReason: string | null;
};

/** Centésimos → "$5.245,32" (`src/lib/money.ts`). */
const money = (n: number, c: Currency) => formatAmount(n, c);
/** Vencimiento de cuota y fecha de pago: DÍAS (medianoche UTC), no instantes. */
const day = (iso: string) =>
  formatCalendarDay(iso, { day: "2-digit", month: "2-digit", year: "2-digit" });

const STATUS_CLASS: Record<Status, string> = {
  pagada: "text-primary",
  parcial: "text-foreground",
  vencida: "text-destructive font-medium",
  pendiente: "text-muted-foreground",
};

/**
 * 008 — Cuotas y pagos de una inscripción.
 *
 * El estado de cada cuota lo calcula el servidor y no se guarda (DV-003): una
 * cuota marcada "al día" que en realidad venció es peor que no tener el dato.
 */
export function BillingPanel({
  enrollmentId,
  puedeAnotarRecibo = false,
  puedeRegistrar = true,
  puedeCorregir = true,
  puedeCorregirMedio = false,
  currency: monedaDeLaVenta = "UYU",
  onChanged,
}: {
  enrollmentId: string;
  /**
   * 2026-11-06 — `cobranza.registrar`: armar el plan y registrar pagos (con su
   * banco). Por defecto sí, que es lo que siempre hizo este panel.
   */
  puedeRegistrar?: boolean;
  /** `cobranza.editar`: refinanciar y anular pagos. Por defecto sí. */
  puedeCorregir?: boolean;
  /** `cobranza.medio`: corregir el medio y el banco de un pago ya registrado. */
  puedeCorregirMedio?: boolean;
  /** Moneda de la venta, para una seña cargada antes de que exista el plan. */
  currency?: Currency;
  /** Avisa que algo cambió (Facturación refresca su resumen de cobro). */
  onChanged?: () => void;
  /**
   * 042 — `facturacion.editar`: anotar o corregir el número de recibo de un
   * pago (el recibo es del PAGO, DV-006 de 008). Sin ella no se ofrece.
   */
  puedeAnotarRecibo?: boolean;
}) {
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  /** La emisora de la factura, que los recibos toman (derivada: no hay campo propio). */
  const [receiptIssuer, setReceiptIssuer] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [count, setCount] = useState("3");
  const [firstDueDate, setFirstDueDate] = useState("");
  /** `null` = cerrado; `{ installmentId }` = abierto con ese destino ya elegido (`null` = a cuenta). */
  const [paying, setPaying] = useState<{ installmentId: string | null } | null>(null);
  /**
   * 008 (T009) — rearmar el plan anula las cuotas vigentes y crea otras. Va
   * detrás de una confirmación porque cambia lo pactado con el alumno.
   */
  const [refinancing, setRefinancing] = useState(false);
  /** 2026-12-22 — El pago cuyo medio y banco se están corrigiendo, con lo que se va escribiendo. */
  const [corrigiendo, setCorrigiendo] = useState<{ id: string; method: string; bank: string } | null>(null);

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/enrollments/${enrollmentId}/installments`).catch(() => null);
    if (res?.ok) {
      const data = (await res.json()) as {
        installments: Installment[];
        payments: Payment[];
        receiptIssuer?: string;
      };
      setInstallments(data.installments);
      setPayments(data.payments);
      setReceiptIssuer(data.receiptIssuer ?? null);
    }
    setLoading(false);
  }, [enrollmentId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  /** Recarga y avisa al padre (Facturación refresca su resumen de cobro). */
  async function actualizar() {
    await refetch();
    onChanged?.();
  }

  async function readError(res: Response | null, fallback: string) {
    const body = (await res?.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;
    return body?.error?.message ?? fallback;
  }

  async function generatePlan(replace = false) {
    if (!firstDueDate) return;
    const res = await fetch(`/api/enrollments/${enrollmentId}/installments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ count: Number(count), firstDueDate, replace }),
    }).catch(() => null);
    if (!res?.ok) notify.error(await readError(res, "No se pudo generar el plan"));
    else notify.success("Plan de cuotas generado.");
    if (res?.ok) setRefinancing(false);
    void actualizar();
  }

  async function voidPayment(paymentId: string) {
    const reason = window.prompt("¿Por qué se anula el pago?");
    if (!reason?.trim()) return;
    const res = await fetch(`/api/payments/${paymentId}/void`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: reason.trim() }),
    }).catch(() => null);
    if (!res?.ok) notify.error(await readError(res, "No se pudo anular el pago"));
    else notify.success("Pago anulado.");
    void actualizar();
  }

  async function guardarMedio() {
    if (!corrigiendo) return;
    const res = await fetch(`/api/payments/${corrigiendo.id}/method`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: corrigiendo.method, bank: corrigiendo.bank.trim() || null }),
    }).catch(() => null);
    if (!res?.ok) {
      notify.error(await readError(res, "No se pudo corregir el medio de pago"));
      return;
    }
    notify.success("Medio de pago corregido.");
    setCorrigiendo(null);
    void actualizar();
  }

  async function anotarRecibo(p: Payment) {
    const valor = window.prompt(
      "Número de recibo (dejalo vacío para borrarlo):",
      p.receiptNumber ?? ""
    );
    if (valor === null) return;
    const res = await fetch(`/api/payments/${p.id}/receipt`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiptNumber: valor.trim() || null }),
    }).catch(() => null);
    if (!res?.ok) notify.error(await readError(res, "No se pudo guardar el número de recibo"));
    else notify.success(valor.trim() ? "Recibo anotado." : "Recibo borrado.");
    void actualizar();
  }

  // 021 — Esqueleto con la forma de las cuotas, no un texto que después salta.
  if (loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-2/3" />
      </div>
    );
  }

  const vigentes = installments.filter((i) => !i.canceledAt);
  /**
   * Lo pagado A CUENTA (una seña sin cuota asignada) no baja el saldo de ninguna
   * cuota, pero sí es plata que entró: el saldo lo descuenta, igual que el resumen
   * de cobro de Facturación (pactado − pagado).
   */
  const aCuenta = payments
    .filter((p) => !p.voidedAt && !p.installmentId)
    .reduce((s, p) => s + p.amount, 0);
  const deuda = Math.max(0, vigentes.reduce((s, i) => s + i.balance, 0) - aCuenta);
  const currency = vigentes[0]?.currency ?? monedaDeLaVenta;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <p className="text-xs font-medium">Cuotas y pagos</p>
          {installments.length > 0 && (
            <>
              <a
                href={`/api/enrollments/${enrollmentId}/statement`}
                target="_blank"
                rel="noreferrer"
                className="text-xs underline text-muted-foreground hover:text-foreground"
              >
                Estado de cuenta
              </a>
              {puedeCorregir && (
                <button
                  type="button"
                  className="text-xs underline text-muted-foreground hover:text-foreground"
                  onClick={() => setRefinancing(true)}
                >
                  Refinanciar
                </button>
              )}
            </>
          )}
          {puedeRegistrar && (
            <button
              type="button"
              className="text-xs underline text-muted-foreground hover:text-foreground"
              onClick={() => setPaying({ installmentId: null })}
              title="Una seña o un pago sin cuota asignada todavía; se puede imputar a una cuota al registrarlo"
            >
              Registrar seña / pago a cuenta
            </button>
          )}
        </div>
        {vigentes.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Saldo:{" "}
            <span className={deuda > 0 ? "font-medium text-destructive" : "text-primary"}>
              {money(deuda, currency)}
            </span>
            {aCuenta > 0 && <span> (descuenta {money(aCuenta, currency)} a cuenta)</span>}
          </p>
        )}
      </div>

      {installments.length === 0 ? (
        !puedeRegistrar ? (
          <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
            Todavía no hay un plan de cuotas.
          </p>
        ) : (
        <div className="flex flex-wrap items-end gap-2 rounded-md border border-dashed p-3">
          <div className="space-y-1">
            <Label htmlFor={`count-${enrollmentId}`} className="text-xs">
              Cuotas
            </Label>
            <Input
              id={`count-${enrollmentId}`}
              type="number"
              min={1}
              max={60}
              className="h-8 w-20"
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`due-${enrollmentId}`} className="text-xs">
              Primer vencimiento
            </Label>
            <Input
              id={`due-${enrollmentId}`}
              type="date"
              className="h-8 w-40"
              value={firstDueDate}
              onChange={(e) => setFirstDueDate(e.target.value)}
            />
          </div>
          <Button size="sm" disabled={!firstDueDate} onClick={() => void generatePlan()}>
            Generar plan
          </Button>
        </div>
        )
      ) : (
        <ul className="divide-y rounded-md border text-xs">
          {installments.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="w-6 text-muted-foreground">#{i.number}</span>
              <span className="w-20">{day(i.dueDate)}</span>
              <span className="w-24">{money(i.amount, i.currency)}</span>
              <span className={`w-20 ${STATUS_CLASS[i.status]}`}>{i.status}</span>
              {i.balance > 0 && (
                <span className="text-muted-foreground">
                  falta {money(i.balance, i.currency)}
                </span>
              )}
              {puedeRegistrar && i.balance > 0 && !i.canceledAt && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto h-auto p-0 text-xs underline"
                  onClick={() => setPaying({ installmentId: i.id })}
                >
                  Registrar pago
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {payments.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2">
              <span className={p.voidedAt ? "line-through" : ""}>
                {day(p.paidAt)} · {money(p.amount, p.currency)}
                {p.received
                  ? ` (pagó ${money(p.received.amount, p.received.currency)} · ${leyendaDeCotizacion({
                      acreditada: p.currency,
                      recibida: p.received.currency,
                      rate: p.received.fxRate,
                      fecha: p.received.fxRateDate,
                      fuente: p.received.fxSource,
                    })})`
                  : ""}
                {" · "}
                {etiquetaDeMedio(p.method)}
                {p.bank ? ` · ${p.bank}` : ""}
                {p.installmentId
                  ? ` · cuota #${installments.find((i) => i.id === p.installmentId)?.number ?? "?"}`
                  : " · a cuenta"}
                {p.receiptNumber ? ` · recibo ${p.receiptNumber}${receiptIssuer ? ` · emisora: ${receiptIssuer}` : ""}` : ""}
              </span>
              {!p.voidedAt && puedeAnotarRecibo && (
                <button
                  type="button"
                  className="underline hover:text-foreground"
                  onClick={() => void anotarRecibo(p)}
                >
                  {p.receiptNumber ? "corregir recibo" : "anotar recibo"}
                </button>
              )}
              {!p.voidedAt && puedeCorregirMedio && (
                <button
                  type="button"
                  className="underline hover:text-foreground"
                  onClick={() =>
                    setCorrigiendo({
                      id: p.id,
                      method: p.method === "tarjeta" ? "otro" : p.method,
                      bank: p.bank ?? "",
                    })
                  }
                >
                  corregir medio
                </button>
              )}
              {p.voidedAt ? (
                <span className="text-destructive">anulado: {p.voidReason}</span>
              ) : (
                puedeCorregir && (
                  <button
                    type="button"
                    className="underline hover:text-destructive"
                    onClick={() => void voidPayment(p.id)}
                  >
                    anular
                  </button>
                )
              )}
              {corrigiendo?.id === p.id && (
                <div className="flex w-full flex-wrap items-end gap-2 pt-1">
                  <div className="space-y-1">
                    <Label htmlFor={`fix-method-${p.id}`} className="text-xs">
                      Medio
                    </Label>
                    <Select
                      id={`fix-method-${p.id}`}
                      value={corrigiendo.method}
                      onChange={(e) => setCorrigiendo({ ...corrigiendo, method: e.target.value })}
                    >
                      {MEDIOS_DE_PAGO_ELEGIBLES.map((m) => (
                        <option key={m} value={m}>
                          {ETIQUETA_DE_MEDIO[m]}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`fix-bank-${p.id}`} className="text-xs">
                      Banco
                    </Label>
                    <Input
                      id={`fix-bank-${p.id}`}
                      className="h-8 w-44"
                      value={corrigiendo.bank}
                      maxLength={120}
                      onChange={(e) => setCorrigiendo({ ...corrigiendo, bank: e.target.value })}
                    />
                  </div>
                  <Button size="sm" onClick={() => void guardarMedio()}>
                    Guardar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setCorrigiendo(null)}>
                    Cancelar
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {refinancing && (
        <RefinanceDialog
          dirtyValues={{ count, firstDueDate }}
          onClose={() => setRefinancing(false)}
        >
            <h3 id="refi-title" className="mb-1 font-semibold">Refinanciar el plan</h3>
            <p className="mb-4 text-xs text-muted-foreground">
              Las cuotas actuales quedan <strong>anuladas</strong> —no se borran,
              siguen visibles en el estado de cuenta— y se crean unas nuevas por
              el mismo total. Si alguna ya tiene pagos, primero hay que anularlos.
            </p>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor={`refi-count-${enrollmentId}`}>Cuotas nuevas</Label>
                <Input
                  id={`refi-count-${enrollmentId}`}
                  type="number"
                  min={1}
                  max={60}
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`refi-due-${enrollmentId}`}>Primer vencimiento</Label>
                <Input
                  id={`refi-due-${enrollmentId}`}
                  type="date"
                  value={firstDueDate}
                  onChange={(e) => setFirstDueDate(e.target.value)}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRefinancing(false)}>
                Cancelar
              </Button>
              <Button disabled={!firstDueDate} onClick={() => void generatePlan(true)}>
                Rearmar plan
              </Button>
            </div>
        </RefinanceDialog>
      )}

      {paying && (
        <PaymentForm
          enrollmentId={enrollmentId}
          installments={installments.filter((i) => !i.canceledAt && i.balance > 0)}
          initialInstallmentId={paying.installmentId}
          currency={currency}
          onClose={() => setPaying(null)}
          onSaved={() => {
            setPaying(null);
            void actualizar();
          }}
        />
      )}
    </div>
  );
}

/** El diálogo de refinanciar: su foto de "sin cambios" es la del momento de abrirlo. */
function RefinanceDialog({
  dirtyValues,
  onClose,
  children,
}: {
  dirtyValues: { count: string; firstDueDate: string };
  onClose: () => void;
  children: React.ReactNode;
}) {
  const dirty = useDirty(dirtyValues);
  return (
    <Modal onClose={onClose} dirty={dirty} labelledBy="refi-title" className="max-w-sm">
      {children}
    </Modal>
  );
}

/**
 * 008 (FR-011) — El formulario genera una clave de idempotencia por intento:
 * doble click en "Registrar" no cobra dos veces.
 */
function PaymentForm({
  enrollmentId,
  installments,
  initialInstallmentId,
  currency,
  onClose,
  onSaved,
}: {
  enrollmentId: string;
  /** Las cuotas vigentes con saldo, a las que se puede imputar. */
  installments: Installment[];
  /** `null` = a cuenta (una seña, sin cuota todavía). */
  initialInstallmentId: string | null;
  currency: Currency;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [installmentId, setInstallmentId] = useState<string | null>(initialInstallmentId);
  const installment = installments.find((i) => i.id === installmentId) ?? null;
  /** Lo acreditado en la moneda de la venta y, si pagó en otra, lo que entró y la cotización. */
  const [cobro, setCobro] = useState<ValorDeCobro>({
    amount: installment?.balance ?? null,
    foreign: null,
    saldar: false,
  });
  const [paidAt, setPaidAt] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState("transferencia");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [bank, setBank] = useState("");
  const [saving, setSaving] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const dirty = useDirty({ amount: cobro.amount, paidAt, method, receiptNumber, bank, installmentId });

  async function submit() {
    setSaving(true);
    const res = await fetch(`/api/enrollments/${enrollmentId}/payments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        installmentId,
        amount: cobro.amount,
        foreign: cobro.foreign ? { ...cobro.foreign, saldar: cobro.saldar } : null,
        paidAt,
        method,
        bank: bank.trim() || null,
        receiptNumber: receiptNumber.trim() || null,
        idempotencyKey,
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      notify.error(body?.error?.message ?? "No se pudo registrar el pago");
      return;
    }
    notify.success("Pago registrado.");
    onSaved();
  }

  return (
    <Modal
      onClose={onClose}
      dirty={dirty}
      busy={saving}
      labelledBy="pay-title"
      className="max-w-sm"
    >
        <h3 id="pay-title" className="mb-1 font-semibold">Registrar pago</h3>
        <p className="mb-4 text-xs text-muted-foreground">
          {installment ? (
            <>
              Cuota #{installment.number} · vence {day(installment.dueDate)} · falta{" "}
              {money(installment.balance, installment.currency)}.{" "}
            </>
          ) : (
            "Sin cuota asignada: queda como pago a cuenta (por ejemplo, una seña). "
          )}
          Se admite el pago parcial.
        </p>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="pay-dest">Imputar a</Label>
            <Select
              id="pay-dest"
              value={installmentId ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                setInstallmentId(id);
                const destino = installments.find((i) => i.id === id);
                if (destino) setCobro((c) => (c.foreign ? c : { amount: destino.balance, foreign: null, saldar: false }));
              }}
            >
              <option value="">A cuenta (seña, sin cuota)</option>
              {installments.map((i) => (
                <option key={i.id} value={i.id}>
                  Cuota #{i.number} · vence {day(i.dueDate)} · falta {money(i.balance, i.currency)}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-date">Fecha del pago</Label>
            <Input
              id="pay-date"
              type="date"
              value={paidAt}
              onChange={(e) => setPaidAt(e.target.value)}
            />
          </div>
          <MontoDeCobro
            idBase="pay"
            acreditada={installment?.currency ?? currency}
            saldo={installment?.balance ?? null}
            fecha={paidAt}
            valor={cobro}
            onChange={setCobro}
          />
          <div className="space-y-1.5">
            <Label htmlFor="pay-method">Medio</Label>
            <Select
              id="pay-method"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {MEDIOS_DE_PAGO_ELEGIBLES.map((m) => (
                <option key={m} value={m}>
                  {ETIQUETA_DE_MEDIO[m]}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-bank">Banco</Label>
            <Input
              id="pay-bank"
              value={bank}
              maxLength={120}
              placeholder="Ej.: Itaú, BROU, Santander…"
              onChange={(e) => setBank(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-receipt">Recibo</Label>
            <Input
              id="pay-receipt"
              value={receiptNumber}
              onChange={(e) => setReceiptNumber(e.target.value)}
            />
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={saving || !cobro.amount} onClick={() => void submit()}>
            {saving ? "Registrando…" : "Registrar"}
          </Button>
        </div>
    </Modal>
  );
}
