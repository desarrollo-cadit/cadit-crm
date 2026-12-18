"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import {
  FUENTE_MANUAL,
  acreditadoPor,
  bancoDeFuente,
  recibidoPara,
  type CotizacionDeCobro,
} from "@/lib/cobro-moneda";
import { formatAmount } from "@/lib/utils";

type Currency = "UYU" | "PYG" | "USD";

/** Lo que el formulario manda cuando se pagó en otra moneda. */
export type CobroEnOtraMonedaValor = {
  receivedCurrency: Currency;
  receivedAmount: number;
  fxRate: number;
  fxRateDate: string | null;
  fxSource: string;
};

/** Lo que el campo le entrega al formulario: lo ACREDITADO y, si hace falta, lo que entró. */
export type ValorDeCobro = {
  /** En la moneda de la venta (centésimos); `null` mientras falte algo. */
  amount: number | null;
  foreign: CobroEnOtraMonedaValor | null;
  /** «Esto salda la deuda»: lo acreditado manda y la cotización queda implícita. */
  saldar: boolean;
};

export const COBRO_VACIO: ValorDeCobro = { amount: null, foreign: null, saldar: false };

const MONEDAS: Currency[] = ["UYU", "USD", "PYG"];
/** Cuál es la «unidad» al decir una cotización: «1 USD = 40 UYU», no «1 UYU = 0,025 USD». */
const FUERZA: Record<Currency, number> = { USD: 0, UYU: 1, PYG: 2 };

const dia = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const textoDeTasa = (n: number) => String(Number(n.toPrecision(8))).replace(".", ",");
/** «40,10» y «40.10» valen lo mismo; «7.000,50» tiene el punto de los miles. */
const numeroDeTexto = (t: string) => {
  const limpio = t.trim();
  const n = Number(limpio.includes(",") ? limpio.replace(/\./g, "").replace(",", ".") : limpio);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * 2026-12-18 — El monto de un cobro, en la moneda en que se pagó. Si es la de la
 * venta es el campo de siempre. Si es otra, se precarga la cotización OFICIAL del
 * día del pago (BCU / BCP), se puede corregir, y se muestra cuánto se acredita,
 * cuánto queda y qué cotización se tomó (queda congelada en el pago).
 *
 * `totalFijo`: el cobro es del saldo completo (factura de contado): lo acreditado
 * es el saldo y la persona solo dice qué entró.
 */
export function MontoDeCobro({
  idBase,
  acreditada,
  saldo,
  fecha,
  valor,
  onChange,
  totalFijo = false,
}: {
  idBase: string;
  /** La moneda de la venta o de la cuota. */
  acreditada: Currency;
  /** Lo que falta por cobrar (en `acreditada`); `null` = no se sabe. */
  saldo: number | null;
  /** Día del pago (`AAAA-MM-DD`): con él se busca la cotización. */
  fecha: string;
  valor: ValorDeCobro;
  onChange: (v: ValorDeCobro) => void;
  totalFijo?: boolean;
}) {
  const [recibida, setRecibida] = useState<Currency>(acreditada);
  const [oficial, setOficial] = useState<CotizacionDeCobro | null>(null);
  const [cargando, setCargando] = useState(false);
  const [falloLaConsulta, setFalloLaConsulta] = useState(false);
  const [tasaTexto, setTasaTexto] = useState("");
  const [tasaTocada, setTasaTocada] = useState(false);
  const [recibidoTocado, setRecibidoTocado] = useState(false);
  const [recibidoManual, setRecibidoManual] = useState<number | null>(null);
  const [saldarElegido, setSaldarElegido] = useState(false);

  // Si cambia la moneda de la venta (otra cuota), se vuelve a la propia.
  useEffect(() => {
    setRecibida(acreditada);
  }, [acreditada]);

  const otraMoneda = recibida !== acreditada;
  /** `true` = se muestra «1 {acreditada} = X {recibida}»; `false` = «1 {recibida} = X {acreditada}». */
  const unidadEsAcreditada = FUERZA[acreditada] <= FUERZA[recibida];

  /** La cotización oficial, en el sentido en que se escribe. */
  const aTexto = (rate: number) => textoDeTasa(unidadEsAcreditada ? rate : 1 / rate);
  const deTexto = (t: string): number | null => {
    const n = numeroDeTexto(t);
    return n === null ? null : unidadEsAcreditada ? n : 1 / n;
  };

  // La cotización oficial del día (precargada y editable).
  useEffect(() => {
    if (!otraMoneda) {
      setOficial(null);
      return;
    }
    let vivo = true;
    let reintento: ReturnType<typeof setTimeout> | undefined;
    async function pedir(esReintento: boolean) {
      setCargando(true);
      const res = await fetch(
        `/api/cobros/cotizacion?recibida=${recibida}&acreditada=${acreditada}&dia=${fecha}`
      ).catch(() => null);
      if (!vivo) return;
      setCargando(false);
      if (!res?.ok) {
        setOficial(null);
        setFalloLaConsulta(true);
        return;
      }
      setFalloLaConsulta(false);
      const data = (await res.json()) as { cotizacion: CotizacionDeCobro | null; sincronizando: boolean };
      setOficial(data.cotizacion);
      // Si el servidor está trayendo cotizaciones nuevas, se vuelve a preguntar una vez.
      if (data.sincronizando && !esReintento) reintento = setTimeout(() => void pedir(true), 4000);
    }
    void pedir(false);
    return () => {
      vivo = false;
      clearTimeout(reintento);
    };
  }, [recibida, acreditada, fecha, otraMoneda]);

  // Mientras la persona no la toque, la cotización es la oficial.
  useEffect(() => {
    if (!otraMoneda || tasaTocada) return;
    setTasaTexto(oficial ? textoDeTasa(unidadEsAcreditada ? oficial.rate : 1 / oficial.rate) : "");
  }, [oficial, otraMoneda, tasaTocada, unidadEsAcreditada]);

  const rate = otraMoneda ? deTexto(tasaTexto) : null;
  const esManual = !oficial || !rate || Math.abs(rate - oficial.rate) / oficial.rate > 1e-6;
  const saldarFinal = totalFijo || saldarElegido;

  // Lo recibido: lo que la persona escribió o, si no escribió nada, lo que corresponde al saldo.
  const recibidoPorDefecto = saldo !== null && rate ? recibidoPara(saldo, rate) : null;
  const recibido = recibidoTocado ? recibidoManual : recibidoPorDefecto;
  const acreditado =
    !otraMoneda || !rate || !recibido
      ? null
      : saldarFinal && saldo !== null
        ? saldo
        : acreditadoPor(recibido, rate);

  // Cambia el destino del pago (otra cuota): lo recibido vuelve a salir del saldo nuevo.
  useEffect(() => {
    setRecibidoTocado(false);
    setSaldarElegido(false);
  }, [saldo]);

  // Lo que se le entrega al formulario cuando se paga en otra moneda.
  useEffect(() => {
    if (!otraMoneda) return;
    onChange({
      amount: acreditado,
      foreign:
        rate && recibido && acreditado
          ? {
              receivedCurrency: recibida,
              receivedAmount: recibido,
              fxRate: rate,
              fxRateDate: esManual ? null : (oficial?.fecha ?? null),
              fxSource: esManual ? FUENTE_MANUAL : (oficial?.fuente ?? FUENTE_MANUAL),
            }
          : null,
      saldar: saldarFinal,
    });
    // `onChange` cambia en cada render del formulario: la entrega depende de los valores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otraMoneda, acreditado, rate, recibido, recibida, esManual, oficial, saldarFinal]);

  function elegirMoneda(m: Currency) {
    setRecibida(m);
    setTasaTocada(false);
    setRecibidoTocado(false);
    setSaldarElegido(false);
    if (m === acreditada) onChange({ amount: totalFijo ? saldo : (valor.amount ?? saldo), foreign: null, saldar: false });
  }

  const queda = saldo !== null && acreditado !== null ? Math.max(0, saldo - acreditado) : null;
  const sobra = saldo !== null && acreditado !== null && acreditado > saldo ? acreditado - saldo : 0;

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-moneda`}>Moneda en que pagó</Label>
        <Select id={`${idBase}-moneda`} value={recibida} onChange={(e) => elegirMoneda(e.target.value as Currency)}>
          {MONEDAS.map((m) => (
            <option key={m} value={m}>
              {m}
              {m === acreditada ? " (la de la venta)" : ""}
            </option>
          ))}
        </Select>
      </div>

      {!otraMoneda ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${idBase}-monto`}>Monto</Label>
          {totalFijo ? (
            <p className="text-sm font-medium">{saldo !== null ? formatAmount(saldo, acreditada) : "—"}</p>
          ) : (
            <MoneyInput
              id={`${idBase}-monto`}
              value={valor.amount}
              onChange={(n) => onChange({ amount: n, foreign: null, saldar: false })}
              currency={acreditada}
            />
          )}
        </div>
      ) : (
        <div className="space-y-3 rounded-md border bg-subtle p-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${idBase}-cotizacion`}>
              {unidadEsAcreditada
                ? `Cotización: 1 ${acreditada} = … ${recibida}`
                : `Cotización: 1 ${recibida} = … ${acreditada}`}
            </Label>
            <Input
              id={`${idBase}-cotizacion`}
              inputMode="decimal"
              value={tasaTexto}
              placeholder={cargando ? "Buscando…" : "Escribila"}
              onChange={(e) => {
                setTasaTexto(e.target.value);
                setTasaTocada(true);
              }}
            />
            <p className="text-xs text-muted-foreground">
              {cargando
                ? "Buscando la cotización oficial…"
                : oficial && !esManual
                  ? `Oficial: ${bancoDeFuente(oficial.fuente)}${oficial.fecha ? ` del ${dia(oficial.fecha)}` : ""}. Se guarda con el pago.`
                  : oficial
                    ? `Cotización manual (la oficial es ${aTexto(oficial.rate)}, ${bancoDeFuente(oficial.fuente)}${oficial.fecha ? ` del ${dia(oficial.fecha)}` : ""}).`
                    : falloLaConsulta
                      ? "No se pudo consultar la cotización oficial: escribila."
                      : "No hay cotización oficial para ese día: escribila."}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${idBase}-recibido`}>Monto recibido ({recibida})</Label>
            <MoneyInput
              id={`${idBase}-recibido`}
              value={recibido}
              onChange={(n) => {
                setRecibidoManual(n);
                setRecibidoTocado(true);
              }}
              currency={recibida}
            />
          </div>

          {!totalFijo && saldo !== null && saldo > 0 && (
            <label className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={saldarElegido}
                onChange={(e) => setSaldarElegido(e.target.checked)}
              />
              <span>
                Con esto queda saldado ({formatAmount(saldo, acreditada)}). Útil si pagó una cifra redonda: no
                queda un resto por redondeo.
              </span>
            </label>
          )}

          <div className="space-y-0.5 text-sm" aria-live="polite">
            <p>
              Se acredita{" "}
              <strong>{acreditado !== null ? formatAmount(acreditado, acreditada) : "—"}</strong>
              {queda !== null && (
                <>
                  {" · "}
                  {queda === 0 ? (
                    <span className="text-primary">queda saldado</span>
                  ) : (
                    <>
                      queda <strong>{formatAmount(queda, acreditada)}</strong>
                    </>
                  )}
                </>
              )}
            </p>
            {sobra > 0 && (
              <p className="text-xs text-warning">
                Es {formatAmount(sobra, acreditada)} más de lo que falta: revisá el monto o la cotización.
              </p>
            )}
            {saldarFinal && acreditado !== null && recibido !== null && acreditado > 0 && (
              <p className="text-xs text-muted-foreground">
                La cotización que queda guardada sale de lo recibido: 1 {acreditada} ={" "}
                {textoDeTasa(recibido / acreditado)} {recibida}.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
