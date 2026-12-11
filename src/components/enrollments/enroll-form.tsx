"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { CohortDto, CompanyDto, ContactDto } from "@/lib/types";
import { formatCalendarDay } from "@/lib/utils";
import { formatAmount } from "@/lib/money";
import { leyendaDePromo } from "@/lib/promociones";
import { ETIQUETA_DE_MEDIO, MEDIOS_DE_PAGO_ELEGIBLES } from "@/lib/medios-de-pago";
import { cohortesInscribibles, etiquetaDeCohorte } from "@/lib/cohortes-inscribibles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SellerField } from "@/components/enrollments/seller-field";
import { IssuingCompanyField } from "@/components/enrollments/issuing-company-field";
import type { SellerOption } from "@/lib/vendedores";
import { notify } from "@/lib/notify";
import { Modal, useDirty } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { ContactPicker } from "@/components/contacts/contact-picker";

/** Lo que el formulario le cuenta a quien lo abrió cuando la inscripción se creó. */
export type EnrollSavedResult = {
  cohortId: string;
  /** Etiqueta legible de la cohorte, si el formulario la conoce (solo cuando la eligió acá). */
  cohortLabel: string | null;
};

/** El inicio de la cohorte: un DÍA (medianoche UTC), no un instante. */
function fechaCorta(iso: string): string {
  return formatCalendarDay(iso, { day: "2-digit", month: "short", year: "numeric" });
}

/**
 * 005 (T021, US2, contracts/enrollments.md) — alta comercial de una
 * inscripción para ventas: monto, cuotas, cédula, factura, recibo, vendedor
 * y empresa opcional, contra un contacto existente o uno nuevo. El dedup de
 * email/celular lo aplica el servidor (409 explicable, DV-002/DV-003).
 *
 * Inscribir desde el contacto — el mismo formulario sirve para arrancar desde
 * una PERSONA (legajo, bandeja, listado de alumnos):
 * - sin `cohortId`, pide la cohorte con un selector (solo las que se pueden
 *   inscribir: ver `cohortesInscribibles`);
 * - con `initialContact`, arranca con ese contacto elegido y bloqueado.
 */
export function EnrollForm({
  cohortId,
  initialContact,
  companies,
  sellers,
  sellersLoaded,
  onClose,
  onSaved,
  onCompanyCreated,
}: {
  /** Sin cohorte fija, el formulario muestra el selector de cohorte. */
  cohortId?: string;
  /** Contacto ya elegido: sin búsqueda ni cambio de modo. */
  initialContact?: { id: string; name: string };
  companies: CompanyDto[];
  /** 2026-10-06 — de `/api/sellers` (activos y archivados; el campo filtra). */
  sellers: SellerOption[];
  sellersLoaded: boolean;
  onClose: () => void;
  onSaved: (result: EnrollSavedResult) => void;
  onCompanyCreated: (company: CompanyDto) => void;
}) {
  const [mode, setMode] = useState<"existing" | "new">(
    initialContact ? "existing" : "new"
  );
  const [pickedContact, setPickedContact] = useState<ContactDto | null>(null);
  const contactId = initialContact?.id ?? pickedContact?.id ?? null;

  const [cohortOptions, setCohortOptions] = useState<CohortDto[] | null>(null);
  const [cohortLoadFailed, setCohortLoadFailed] = useState(false);
  const [selectedCohortId, setSelectedCohortId] = useState("");

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [nationalId, setNationalId] = useState("");
  /** 2026-10-21 — Si la licencia va a otro correo que el del alumno. */
  const [licenseEmail, setLicenseEmail] = useState("");
  /** 2026-10-21 — 409 del servidor: el teléfono o correo ya es de otro contacto. */
  const [duplicado, setDuplicado] = useState<{ id: string; name: string; message: string } | null>(
    null
  );

  const [amount, setAmount] = useState<number | null>(null);
  // 007 — moneda del pago: los alumnos de Paraguay pagan en guaraníes.
  const [currency, setCurrency] = useState<"UYU" | "PYG" | "USD">("UYU");
  const [installments, setInstallments] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  /** Sin preselección: la empresa que emitió la factura se elige a mano. */
  const [issuingCompanyId, setIssuingCompanyId] = useState("");
  /** El día real en que se emitió la factura; sin prellenar. */
  const [invoiceDate, setInvoiceDate] = useState("");
  const [receiptNumber, setReceiptNumber] = useState("");
  // "Already paid": records a payment in the same request. Offered only to
  // whoever holds `cobranza.registrar` (the enroll-price route says so).
  const [canRegisterPayment, setCanRegisterPayment] = useState(false);
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  /** `null` = untouched: the paid amount follows the enrollment amount. */
  const [paidAmount, setPaidAmount] = useState<number | null>(null);
  const [paidAt, setPaidAt] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [bank, setBank] = useState("");
  const [sellerId, setSellerId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [newCompanyName, setNewCompanyName] = useState("");
  /**
   * 2026-11-06 — Venta de empresa. Si la empresa elegida ya tiene alumnos en este
   * grupo, el alumno nuevo puede sumarse a SU venta (sin monto, cuotas ni pagos
   * propios: se gestionan una vez, en la venta de la empresa).
   */
  const [ventaEmpresa, setVentaEmpresa] = useState<{
    titularId: string | null;
    titularNombre: string | null;
    alumnos: number;
    ventaUnica: boolean;
  } | null>(null);
  const [sumarAVenta, setSumarAVenta] = useState(true);

  const cohorteElegida = cohortId ?? selectedCohortId;
  useEffect(() => {
    setVentaEmpresa(null);
    if (!companyId || !cohorteElegida) return;
    let vigente = true;
    void (async () => {
      const res = await fetch(`/api/cohorts/${cohorteElegida}/company-sale?companyId=${companyId}`).catch(() => null);
      if (!res?.ok || !vigente) return;
      const data = (await res.json()) as NonNullable<typeof ventaEmpresa>;
      if (!vigente) return;
      setVentaEmpresa(data);
      setSumarAVenta(true);
    })();
    return () => {
      vigente = false;
    };
  }, [companyId, cohorteElegida]);
  const sumaAVenta = Boolean(companyId && ventaEmpresa?.titularId && sumarAVenta);

  /**
   * Promociones — Si hay una promoción vigente HOY para el grupo, el monto se
   * precarga con el precio con descuento (editable) y la leyenda lo dice. Sin
   * promoción no se precarga nada, como siempre. Todo en centésimos.
   */
  const [promoPrice, setPromoPrice] = useState<{
    list: number;
    final: number;
    currency: "UYU" | "PYG" | "USD";
    promotion: { id: string; name: string; discountPct: number | null; endsOn: string };
  } | null>(null);
  /** Lo que se precargó la última vez: al cambiar de grupo se retira si nadie lo tocó. */
  const precargado = useRef<{ amount: number; currency: "UYU" | "PYG" | "USD" } | null>(null);
  useEffect(() => {
    const previo = precargado.current;
    precargado.current = null;
    if (previo) {
      setAmount((actual) => (actual === previo.amount ? null : actual));
      setCurrency((actual) => (actual === previo.currency ? "UYU" : actual));
    }
    setPromoPrice(null);
    if (!cohorteElegida) return;
    let vigente = true;
    void (async () => {
      const res = await fetch(`/api/cohorts/${cohorteElegida}/enroll-price`).catch(() => null);
      if (!res?.ok || !vigente) return;
      const data = (await res.json()) as {
        canRegisterPayment?: boolean;
        price: {
          list: number;
          final: number;
          currency: "UYU" | "PYG" | "USD";
          promotion: { id: string; name: string; discountPct: number | null; endsOn: string } | null;
        } | null;
      };
      if (!vigente) return;
      setCanRegisterPayment(Boolean(data.canRegisterPayment));
      if (!data.price?.promotion) return;
      const precio = data.price;
      setPromoPrice({ ...precio, promotion: precio.promotion! });
      // Solo precarga si todavía no se cargó un monto a mano.
      setAmount((actual) => {
        if (actual !== null) return actual;
        precargado.current = { amount: precio.final, currency: precio.currency };
        return precio.final;
      });
      setCurrency((actual) => (actual === "UYU" ? precio.currency : actual));
    })();
    return () => {
      vigente = false;
    };
  }, [cohorteElegida]);
  /** El monto sigue siendo el precio de la promoción (nadie lo tocó). */
  const montoDePromo = Boolean(
    promoPrice && amount === promoPrice.final && currency === promoPrice.currency
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sin cohorte fija: se carga la lista una vez, al abrir.
  useEffect(() => {
    if (cohortId) return;
    let cancelled = false;
    void (async () => {
      const res = await fetch("/api/cohorts").catch(() => null);
      if (cancelled) return;
      if (!res?.ok) {
        setCohortLoadFailed(true);
        setCohortOptions([]);
        return;
      }
      const data = (await res.json()) as { cohorts: CohortDto[] };
      if (!cancelled) setCohortOptions(cohortesInscribibles(data.cohorts));
    })();
    return () => {
      cancelled = true;
    };
  }, [cohortId]);

  // Lo que el usuario cargó; el modo y la lista de grupos no cuentan.
  const dirty = useDirty({
    selectedCohortId,
    pickedContact: pickedContact?.id ?? null,
    firstName,
    lastName,
    phone,
    email,
    nationalId,
    licenseEmail,
    // Lo precargado por la promoción no cuenta como "cambios sin guardar".
    amount: montoDePromo ? null : amount,
    currency: montoDePromo ? "UYU" : currency,
    installments,
    paymentNotes,
    invoiceNumber,
    issuingCompanyId,
    invoiceDate,
    receiptNumber,
    alreadyPaid,
    paidAmount,
    paidAt,
    paymentMethod,
    bank,
    sellerId,
    companyId,
    newCompanyName,
  });

  // A student covered by a company sale has no payments of their own.
  const recordsPayment = canRegisterPayment && alreadyPaid && !sumaAVenta;

  async function addCompany() {
    const legalName = newCompanyName.trim();
    if (!legalName) return;
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ legalName }),
    }).catch(() => null);
    if (!res?.ok) {
      // 040 — Un RUT repetido o una razón social inválida se dicen, no se tragan.
      const body = (await res?.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      setError(body?.error?.message ?? "No se pudo crear la empresa");
      return;
    }
    const data = (await res.json()) as { company: CompanyDto };
    onCompanyCreated(data.company);
    setCompanyId(data.company.id);
    setNewCompanyName("");
  }

  /** "Usar ese contacto": pasa al modo existente con la persona que ya estaba cargada. */
  async function usarContactoExistente(id: string) {
    const res = await fetch(`/api/contacts/${id}`).catch(() => null);
    if (!res?.ok) {
      notify.error("No pudimos abrir ese contacto. Buscalo en «Contacto existente».");
      return;
    }
    const data = (await res.json()) as { contact: ContactDto };
    setPickedContact(data.contact);
    setMode("existing");
    setDuplicado(null);
  }

  async function submit() {
    setError(null);
    setDuplicado(null);
    const targetCohortId = cohortId ?? selectedCohortId;
    if (!targetCohortId) {
      setError("Falta elegir el grupo.");
      return;
    }
    if (mode === "existing" && !contactId) {
      setError("Elegí un contacto existente o cambiá a 'Contacto nuevo'");
      return;
    }
    if (mode === "new" && !firstName.trim()) {
      setError("Falta el nombre del contacto nuevo.");
      return;
    }
    // 2026-10-21 — Teléfono O correo: alcanza con uno de los dos.
    if (mode === "new" && !phone.trim() && !email.trim()) {
      setError("Cargá al menos un teléfono o un correo.");
      return;
    }
    // 2026-10-06 — Toda inscripción en una cohorte es una venta: el servidor
    // la rechaza sin vendedor, y acá se anticipa para no perder lo cargado.
    if (!sellerId) {
      setError("Falta indicar el vendedor: toda inscripción en un grupo es una venta.");
      return;
    }

    if (recordsPayment && (!(paidAmount ?? amount) || !paidAt || !paymentMethod)) {
      setError("Para registrar el pago faltan el monto, la fecha o el medio de pago.");
      return;
    }

    setSaving(true);
    const payload = {
      cohortId: targetCohortId,
      ...(mode === "existing"
        ? { contactId }
        : {
            contact: {
              firstName: firstName.trim(),
              lastName: lastName.trim() || undefined,
              phone: phone.trim() || undefined,
              email: email.trim() || undefined,
              nationalId: nationalId.trim() || undefined,
            },
          }),
      // Cubierta por la venta de la empresa: sin monto propio.
      amount: sumaAVenta ? null : amount,
      // El servidor solo la guarda si sigue vigente y el monto es su precio exacto.
      promotionId: !sumaAVenta && montoDePromo && promoPrice ? promoPrice.promotion.id : undefined,
      sumarAVentaDeEmpresa: sumaAVenta || undefined,
      currency,
      installments: sumaAVenta ? null : installments.trim() ? Number(installments) : null,
      paymentNotes: paymentNotes.trim() || null,
      invoiceNumber: invoiceNumber.trim() || null,
      // Sin número no hay emisora; con número, el servidor exige que venga.
      issuingCompanyId: invoiceNumber.trim() ? issuingCompanyId || null : undefined,
      invoiceDate: invoiceNumber.trim() ? invoiceDate || null : undefined,
      receiptNumber: receiptNumber.trim() || null,
      payment: recordsPayment
        ? {
            amount: paidAmount ?? amount,
            paidAt,
            method: paymentMethod,
            bank: bank.trim() || null,
            receiptNumber: receiptNumber.trim() || null,
          }
        : undefined,
      sellerId: sellerId || null,
      companyId: companyId || null,
      licenseEmail: licenseEmail.trim() || null,
    };

    const res = await fetch("/api/enrollments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as
        | {
            error?: {
              message?: string;
              fields?: { message: string }[];
              contact?: { id: string; name: string };
            };
          }
        | null;
      // 2026-10-21 — Teléfono o correo de otro contacto: se dice quién es y se
      // ofrece usarlo, en vez de un toast que obliga a buscarlo a mano.
      if (res?.status === 409 && body?.error?.contact) {
        setDuplicado({
          ...body.error.contact,
          message: body.error.message ?? "Ese contacto ya existe.",
        });
        return;
      }
      // Las validaciones locales quedan inline junto al botón; el rechazo del
      // servidor es el resultado de la acción y va en toast.
      notify.error(
        body?.error?.fields?.[0]?.message ??
          body?.error?.message ??
          "No se pudo inscribir al alumno"
      );
      return;
    }
    const chosen = cohortOptions?.find((c) => c.id === targetCohortId);
    onSaved({
      cohortId: targetCohortId,
      cohortLabel: chosen ? etiquetaDeCohorte(chosen) : null,
    });
  }

  return (
    <Modal
      onClose={onClose}
      dirty={dirty}
      busy={saving}
      labelledBy="enr-title"
      className="max-h-[90vh] max-w-lg overflow-y-auto"
    >
        <h3 id="enr-title" className="mb-4 font-semibold">Inscribir alumno</h3>

        {!cohortId && (
          <div className="mb-4 space-y-1.5">
            <Label htmlFor="enr-cohort">Grupo</Label>
            <Select
              id="enr-cohort"
              value={selectedCohortId}
              disabled={cohortOptions === null}
              onChange={(e) => setSelectedCohortId(e.target.value)}
            >
              <option value="">
                {cohortOptions === null ? "Cargando grupos…" : "Elegí un grupo"}
              </option>
              {(cohortOptions ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {`${etiquetaDeCohorte(c)} · ${
                    c.status === "en_curso"
                      ? `en curso desde el ${fechaCorta(c.startDate)}`
                      : `empieza el ${fechaCorta(c.startDate)}`
                  }`}
                </option>
              ))}
            </Select>
            {cohortLoadFailed && (
              <p className="text-xs text-destructive">
                No pudimos cargar los grupos. Podés cerrar el formulario y
                volver a abrirlo en un rato.
              </p>
            )}
            {!cohortLoadFailed && cohortOptions?.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Por ahora no tenemos grupos abiertos para inscribir.
              </p>
            )}
          </div>
        )}

        {initialContact ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Alumno</p>
            <p className="rounded-md border bg-subtle px-3 py-2 text-sm">
              {initialContact.name}
            </p>
          </div>
        ) : (
          <>
            <div className="mb-3 flex gap-2 text-xs">
              <button
                type="button"
                className={`rounded-full px-3 py-1 ${mode === "new" ? "bg-primary text-primary-foreground" : "border"}`}
                onClick={() => setMode("new")}
              >
                Contacto nuevo
              </button>
              <button
                type="button"
                className={`rounded-full px-3 py-1 ${mode === "existing" ? "bg-primary text-primary-foreground" : "border"}`}
                onClick={() => setMode("existing")}
              >
                Contacto existente
              </button>
            </div>

            {mode === "new" ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-first-name">Nombre</Label>
                    <Input
                      id="enr-first-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-last-name">Apellido</Label>
                    <Input
                      id="enr-last-name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-phone">Celular</Label>
                    <Input
                      id="enr-phone"
                      placeholder="099 123 456"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Alcanza con el celular o el correo. Sin celular no se le puede escribir por
                  WhatsApp hasta que se lo agregues.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-email">Email</Label>
                    <Input id="enr-email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-national-id">Cédula</Label>
                    <Input
                      id="enr-national-id"
                      value={nationalId}
                      onChange={(e) => setNationalId(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <ContactPicker
                id="enr-contact-search"
                value={pickedContact}
                onChange={setPickedContact}
              />
            )}
          </>
        )}

        {duplicado && (
          <div
            role="alert"
            className="mt-3 rounded-md border border-warning-border bg-warning-soft p-3 text-xs text-foreground"
          >
            <p>{duplicado.message}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void usarContactoExistente(duplicado.id)}
              >
                Usar ese contacto
              </Button>
              <Link
                href={`/contacts/${duplicado.id}`}
                target="_blank"
                rel="noreferrer"
                className="self-center underline underline-offset-2"
              >
                Ver contacto
              </Link>
            </div>
          </div>
        )}

        {/* 2026-10-21 — La licencia puede ir a otro correo (el de la empresa, por ejemplo). */}
        <div className="mt-3 space-y-1.5">
          <Label htmlFor="enr-license-email">Correo para la licencia</Label>
          <Input
            id="enr-license-email"
            type="email"
            value={licenseEmail}
            onChange={(e) => setLicenseEmail(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Si la licencia va a otro correo que el del alumno.
          </p>
        </div>

        <div className="mt-4 space-y-3 border-t pt-3">
          {sumaAVenta && (
            <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
              Este alumno se suma a la venta de la empresa en este grupo
              {ventaEmpresa?.titularNombre ? <> (la lleva {ventaEmpresa.titularNombre})</> : null}: no lleva monto,
              cuotas ni pagos propios. Se gestionan una vez, en la venta de la empresa.
            </p>
          )}
          <div className={sumaAVenta ? "hidden" : "grid grid-cols-2 gap-3"}>
            <div className="space-y-1.5">
              <Label htmlFor="enr-amount">Monto</Label>
              <div className="flex items-start gap-2">
                <MoneyInput
                  id="enr-amount"
                  value={amount}
                  onChange={setAmount}
                  currency={currency}
                />
                <Select
                  aria-label="Moneda"
                  className="w-auto px-2"
                  value={currency}
                  onChange={(e) =>
                    setCurrency(e.target.value as "UYU" | "PYG" | "USD")
                  }
                >
                  <option value="UYU">$U</option>
                  <option value="PYG">Gs.</option>
                  <option value="USD">US$</option>
                </Select>
              </div>
              {promoPrice && (
                <p className="text-xs text-muted-foreground" data-testid="enr-promo-note">
                  {leyendaDePromo(promoPrice.promotion.name, promoPrice.promotion.discountPct, promoPrice.promotion.endsOn)}
                  {" · "}
                  {montoDePromo
                    ? `precio de lista ${formatAmount(promoPrice.list, promoPrice.currency)}`
                    : `con la promo: ${formatAmount(promoPrice.final, promoPrice.currency)}`}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="enr-installments">Cuotas</Label>
              <Input
                id="enr-installments"
                type="number"
                min={0}
                value={installments}
                onChange={(e) => setInstallments(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="enr-invoice">N° de factura</Label>
              <Input
                id="enr-invoice"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
              />
            </div>
            {invoiceNumber.trim() && (
              <IssuingCompanyField id="enr-invoice-issuer" value={issuingCompanyId} onChange={setIssuingCompanyId} />
            )}
            {invoiceNumber.trim() && (
              <div className="space-y-1.5">
                <Label htmlFor="enr-invoice-date">Fecha de la factura *</Label>
                <Input id="enr-invoice-date" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="enr-receipt">N° de recibo</Label>
              <Input
                id="enr-receipt"
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
              />
            </div>
          </div>

          {canRegisterPayment && !sumaAVenta && (
            <div className="space-y-3 rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={alreadyPaid}
                  onChange={(e) => setAlreadyPaid(e.target.checked)}
                />
                El alumno ya pagó
              </label>
              {alreadyPaid && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-paid-amount">Monto pagado *</Label>
                    <MoneyInput
                      id="enr-paid-amount"
                      value={paidAmount ?? amount}
                      onChange={setPaidAmount}
                      currency={currency}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-paid-at">Fecha del pago *</Label>
                    <Input id="enr-paid-at" type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-paid-method">Medio de pago *</Label>
                    <Select
                      id="enr-paid-method"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                    >
                      <option value="">Elegí el medio</option>
                      {MEDIOS_DE_PAGO_ELEGIBLES.map((m) => (
                        <option key={m} value={m}>
                          {ETIQUETA_DE_MEDIO[m]}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="enr-paid-bank">Banco</Label>
                    <Input
                      id="enr-paid-bank"
                      value={bank}
                      maxLength={120}
                      onChange={(e) => setBank(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="enr-payment-notes">Observaciones de pago</Label>
            <Textarea
              id="enr-payment-notes"
              rows={2}
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
            />
          </div>

          <SellerField
            id="enr-seller"
            value={sellerId}
            onChange={setSellerId}
            sellers={sellers}
            loaded={sellersLoaded}
            required
            permiteVacio={false}
          />

          <div className="space-y-1.5">
            <Label htmlFor="enr-company">Empresa (facturación B2B)</Label>
            <select
              id="enr-company"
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
            {companyId && ventaEmpresa?.titularId && (
              <label className="flex items-start gap-2 rounded-md border p-2.5 text-xs">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={sumarAVenta}
                  onChange={(e) => setSumarAVenta(e.target.checked)}
                />
                <span>
                  <span className="font-medium">Sumar a la venta de la empresa en este grupo</span>
                  <span className="block text-muted-foreground">
                    Ya hay {ventaEmpresa.alumnos} {ventaEmpresa.alumnos === 1 ? "alumno" : "alumnos"} de esta empresa.
                    Si la empresa paga un total por todos, no cargues un importe por persona: se gestiona una vez.
                  </span>
                </span>
              </label>
            )}
            {companyId && ventaEmpresa && !ventaEmpresa.titularId && (
              <p className="text-xs text-muted-foreground">
                Es el primer alumno de esta empresa en el grupo. Si la empresa paga un total por varios, cargá acá el
                total; después sumá a los demás a esta venta.
              </p>
            )}
            <div className="flex gap-2">
              <Input
                placeholder="Nueva empresa…"
                value={newCompanyName}
                onChange={(e) => setNewCompanyName(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!newCompanyName.trim()}
                onClick={() => void addCompany()}
              >
                Agregar
              </Button>
            </div>
          </div>
        </div>

        {error && <p className="mt-3 text-xs text-destructive">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={saving} onClick={() => void submit()}>
            {saving ? "Inscribiendo…" : "Inscribir"}
          </Button>
        </div>
    </Modal>
  );
}
