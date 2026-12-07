"use client";

import { useState } from "react";
import type { CompanyDto } from "@/lib/types";
import type { RosterEntryDto } from "@/server/enrollments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SellerField } from "@/components/enrollments/seller-field";
import { IssuingCompanyField } from "@/components/enrollments/issuing-company-field";
import type { SellerOption } from "@/lib/vendedores";
import { notify } from "@/lib/notify";
import { Modal, useDirty } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";

/**
 * 005 iteración 2 — edita los datos comerciales de una inscripción YA
 * creada (feedback en vivo: solo se podían fijar al inscribir). El contacto
 * no cambia acá — solo monto/cuotas/cédula/factura/recibo/vendedor/empresa,
 * vía `PATCH /api/enrollments/:id` (`inscripciones.editar`). Solo se renderiza
 * cuando `isFullAccess(entry)` es true (ver roster-client.tsx).
 */
export function EnrollmentCommercialForm({
  enrollmentId,
  entry,
  companies,
  sellers,
  sellersLoaded,
  onClose,
  onSaved,
  deLaEspecializacion = false,
}: {
  enrollmentId: string;
  entry: RosterEntryDto;
  /**
   * 2026-10-23 — Desde la fila de un módulo se edita la venta de la
   * especialización: `enrollmentId` es el de la madre y `entry` trae sus
   * datos (`ventaDeLaFila`). El diálogo lo dice, para que nadie crea que
   * está cargando una venta aparte por el módulo.
   */
  deLaEspecializacion?: boolean;
  companies: CompanyDto[];
  sellers: SellerOption[];
  sellersLoaded: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState<number | null>(entry.amount ?? null);
  const [currency, setCurrency] = useState(entry.currency ?? "UYU");
  const [installments, setInstallments] = useState(entry.installments?.toString() ?? "");
  const [paymentNotes, setPaymentNotes] = useState(entry.paymentNotes ?? "");
  const [nationalId, setNationalId] = useState(entry.nationalId ?? "");
  const [invoiceNumber, setInvoiceNumber] = useState(entry.invoiceNumber ?? "");
  /** La empresa que emitió la factura; vacía en una factura anterior a la lista («Sin asignar»). */
  const [issuingCompanyId, setIssuingCompanyId] = useState(entry.issuingCompanyId ?? "");
  /** El día real en que se emitió la factura; vacío en una factura anterior a la columna («Sin fecha»). */
  const [invoiceDate, setInvoiceDate] = useState(entry.invoiceDate ?? "");
  const [receiptNumber, setReceiptNumber] = useState(entry.receiptNumber ?? "");
  const [sellerId, setSellerId] = useState(entry.sellerId ?? "");
  const [companyId, setCompanyId] = useState(entry.companyId ?? "");
  /**
   * 2026-10-06 — Una venta que ya tiene vendedor no puede quedar sin él; una
   * venta vieja que nunca lo tuvo se sigue pudiendo guardar sin cargarlo
   * (no se bloquea lo existente). La hija de un módulo no lo exige.
   */
  const sellerRequired = entry.sellerRequired ?? true;
  const permiteVacio = !sellerRequired || !entry.sellerId;
  const [saving, setSaving] = useState(false);
  const dirty = useDirty({
    amount,
    currency,
    installments,
    paymentNotes,
    nationalId,
    invoiceNumber,
    issuingCompanyId,
    invoiceDate,
    receiptNumber,
    sellerId,
    companyId,
  });

  async function submit() {
    setSaving(true);
    const res = await fetch(`/api/enrollments/${enrollmentId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        amount,
        currency,
        installments: installments.trim() ? Number(installments) : null,
        paymentNotes: paymentNotes.trim() || null,
        nationalId: nationalId.trim() || null,
        invoiceNumber: invoiceNumber.trim() || null,
        // Vacía = no se toca (una factura vieja sin emisora se guarda como estaba); el
        // servidor exige elegirla al anotar o cambiar un número. Sin número se borra sola.
        issuingCompanyId: invoiceNumber.trim() && issuingCompanyId ? issuingCompanyId : undefined,
        invoiceDate: invoiceNumber.trim() && invoiceDate ? invoiceDate : undefined,
        receiptNumber: receiptNumber.trim() || null,
        sellerId: sellerId || null,
        companyId: companyId || null,
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      notify.error(body?.error?.message ?? "No se pudo guardar la inscripción");
      return;
    }
    notify.success("Inscripción guardada.");
    onSaved();
  }

  return (
    <Modal
      onClose={onClose}
      dirty={dirty}
      busy={saving}
      labelledBy="ec-title"
      className="max-h-[90vh] max-w-lg overflow-y-auto"
    >
        <h3 id="ec-title" className="mb-1 font-semibold">
          {deLaEspecializacion ? "Editar la venta de la especialización" : "Editar datos comerciales"}
        </h3>
        <p className="mb-4 text-xs text-muted-foreground">
          {entry.contact.name}
          {deLaEspecializacion && (
            <span className="block">
              La venta es la inscripción a la especialización: lo que guardes acá vale para todos
              sus módulos.
            </span>
          )}
        </p>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ec-amount">Monto</Label>
              <div className="flex items-start gap-2">
                <MoneyInput id="ec-amount" value={amount} onChange={setAmount} currency={currency} />
                <Select
                  aria-label="Moneda"
                  className="w-auto px-2"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as typeof currency)}
                >
                  <option value="UYU">$U</option>
                  <option value="PYG">Gs.</option>
                  <option value="USD">US$</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ec-installments">Cuotas</Label>
              <Input
                id="ec-installments"
                type="number"
                min={0}
                value={installments}
                onChange={(e) => setInstallments(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ec-national-id">Cédula</Label>
              <Input
                id="ec-national-id"
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ec-invoice">N° de factura</Label>
              <Input
                id="ec-invoice"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
              />
            </div>
            {invoiceNumber.trim() && (
              <IssuingCompanyField
                id="ec-invoice-issuer"
                value={issuingCompanyId}
                onChange={setIssuingCompanyId}
                actualId={entry.issuingCompanyId ?? null}
              />
            )}
            {invoiceNumber.trim() && (
              <div className="space-y-1.5">
                <Label htmlFor="ec-invoice-date">Fecha de la factura *</Label>
                <Input id="ec-invoice-date" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ec-receipt">N° de recibo</Label>
              <Input
                id="ec-receipt"
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
              />
            </div>
            <SellerField
              id="ec-seller"
              value={sellerId}
              onChange={setSellerId}
              sellers={sellers}
              loaded={sellersLoaded}
              required={sellerRequired}
              permiteVacio={permiteVacio}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ec-company">Empresa (facturación B2B)</Label>
            <select
              id="ec-company"
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              <option value="">No aplica</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.legalName}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ec-payment-notes">Observaciones de pago</Label>
            <Textarea
              id="ec-payment-notes"
              rows={2}
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
            />
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={saving} onClick={() => void submit()}>
            {saving ? "Guardando…" : "Guardar"}
          </Button>
        </div>
    </Modal>
  );
}
