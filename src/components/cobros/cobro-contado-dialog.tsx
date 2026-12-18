"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { MontoDeCobro, type CobroEnOtraMonedaValor, type ValorDeCobro } from "@/components/cobros/monto-de-cobro";
import { ETIQUETA_DE_MEDIO, MEDIOS_DE_PAGO_ELEGIBLES } from "@/lib/medios-de-pago";
import { formatAmount } from "@/lib/utils";

/** Lo que se manda junto con la factura de contado (`cobro` de `PATCH …/invoice`). */
export type CobroDeContado = {
  paidAt: string;
  method: string;
  bank: string | null;
  receiptNumber: string | null;
  idempotencyKey: string;
  foreign: (CobroEnOtraMonedaValor & { saldar: boolean }) | null;
};

/**
 * 2026-12-18 — Factura CONTADO: se paga en el momento, así que al registrarla se
 * cobra el saldo completo. La persona dice cómo pagó (medio, banco, recibo) y en
 * qué moneda; si no fue la de la venta, se muestra la cotización oficial del día
 * (editable), cuánto se acredita y qué cotización queda guardada.
 */
export function CobroContadoDialog({
  alumno,
  numeroDeFactura,
  saldo,
  currency,
  fechaInicial,
  guardando,
  onCancel,
  onConfirm,
}: {
  alumno: string;
  numeroDeFactura: string;
  /** Lo que falta cobrar de la venta, en su moneda. */
  saldo: number;
  currency: "UYU" | "PYG" | "USD";
  /** El día de la factura: es el del pago por defecto. */
  fechaInicial: string;
  guardando: boolean;
  onCancel: () => void;
  onConfirm: (cobro: CobroDeContado) => void;
}) {
  const [valor, setValor] = useState<ValorDeCobro>({ amount: saldo, foreign: null, saldar: false });
  const [paidAt, setPaidAt] = useState(fechaInicial);
  const [method, setMethod] = useState("transferencia");
  const [bank, setBank] = useState("");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  return (
    <Modal onClose={onCancel} busy={guardando} labelledBy="contado-title" className="max-w-md">
      <h3 id="contado-title" className="mb-1 font-semibold">
        Factura contado · registrar el cobro
      </h3>
      <p className="mb-4 text-xs text-muted-foreground">
        Factura {numeroDeFactura} de {alumno}. Una factura contado se paga en el momento: se cobra el saldo completo (
        {formatAmount(saldo, currency)}).
      </p>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="contado-fecha">Fecha del pago</Label>
          <Input id="contado-fecha" type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
        </div>

        <MontoDeCobro
          idBase="contado"
          acreditada={currency}
          saldo={saldo}
          fecha={paidAt}
          valor={valor}
          onChange={setValor}
          totalFijo
        />

        <div className="space-y-1.5">
          <Label htmlFor="contado-medio">Medio</Label>
          <Select id="contado-medio" value={method} onChange={(e) => setMethod(e.target.value)}>
            {MEDIOS_DE_PAGO_ELEGIBLES.map((m) => (
              <option key={m} value={m}>
                {ETIQUETA_DE_MEDIO[m]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="contado-banco">Banco</Label>
          <Input
            id="contado-banco"
            value={bank}
            maxLength={120}
            placeholder="Ej.: Itaú, BROU, Santander…"
            onChange={(e) => setBank(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="contado-recibo">Recibo</Label>
          <Input id="contado-recibo" value={receiptNumber} onChange={(e) => setReceiptNumber(e.target.value)} />
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={guardando}>
          Cancelar
        </Button>
        <Button
          loading={guardando}
          disabled={guardando || !paidAt || !valor.amount}
          onClick={() =>
            onConfirm({
              paidAt,
              method,
              bank: bank.trim() || null,
              receiptNumber: receiptNumber.trim() || null,
              idempotencyKey,
              foreign: valor.foreign ? { ...valor.foreign, saldar: true } : null,
            })
          }
        >
          Registrar factura y cobro
        </Button>
      </div>
    </Modal>
  );
}
