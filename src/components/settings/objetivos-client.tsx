"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, RefreshCw, Target, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MoneyInput } from "@/components/ui/money-input";
import { Skeleton } from "@/components/ui/skeleton";
import { FUENTE_DE_MONEDA, type FxMoneda } from "@/lib/fx-tasas";
import { formatAmount } from "@/lib/money";
import { notify } from "@/lib/notify";
import { ANIO_MAX, ANIO_MIN, formatearDiaCorto, formatearTasa } from "@/lib/objetivo-facturacion";
import type { ProgresoConAvisos } from "@/server/billing-goals";

type Objetivo = { year: number; amount: number; updatedAt: string; progreso: ProgresoConAvisos | null };
type CotizacionGuardada = {
  currency: FxMoneda;
  cantidad: number;
  ultima: { fecha: string; rate: number; fuente: string; guardadaEl: string } | null;
};
type Respuesta = {
  objetivos: Objetivo[];
  cotizaciones: CotizacionGuardada[];
  puedeVerAvance: boolean;
  anioActual: number;
};

const usd = (n: number) => formatAmount(n, "USD");

async function mensajeDeError(res: Response | null, fallback: string): Promise<string> {
  const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

/**
 * Objetivo de facturación anual: uno por año, en USD. El avance se calcula solo
 * con lo facturado (cursos, no talleres), pasado a dólares con la cotización
 * oficial de la fecha de cada factura (BCU para UYU, BCP para PYG). Acá se ven las
 * cotizaciones guardadas y se pueden actualizar.
 */
export function ObjetivosClient() {
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [year, setYear] = useState<string>("");
  const [amount, setAmount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [borrando, setBorrando] = useState<number | null>(null);
  const [actualizando, setActualizando] = useState(false);
  const sondeo = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refetch = useCallback(async (): Promise<Respuesta | null> => {
    const res = await fetch("/api/settings/billing-goals").catch(() => null);
    if (!res?.ok) {
      setLoadError(true);
      return null;
    }
    setLoadError(false);
    const body = (await res.json()) as Respuesta;
    setDatos(body);
    setYear((actual) => actual || String(body.anioActual));
    return body;
  }, []);

  useEffect(() => {
    void refetch();
    return () => {
      if (sondeo.current) clearTimeout(sondeo.current);
    };
  }, [refetch]);

  const yearNum = Number(year);
  const yearValido = Number.isInteger(yearNum) && yearNum >= ANIO_MIN && yearNum <= ANIO_MAX;

  async function guardar() {
    if (!yearValido || !amount || amount <= 0) return;
    setSaving(true);
    const res = await fetch(`/api/settings/billing-goals/${yearNum}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No pudimos guardar el objetivo. Podés intentarlo otra vez en un momento."));
      return;
    }
    notify.success(`Objetivo de ${yearNum} guardado.`);
    setAmount(null);
    void refetch();
  }

  async function borrar(y: number) {
    const res = await fetch(`/api/settings/billing-goals/${y}`, { method: "DELETE" }).catch(() => null);
    setBorrando(null);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No pudimos borrar el objetivo."));
      return;
    }
    notify.success(`Objetivo de ${y} borrado.`);
    void refetch();
  }

  /** Pide la actualización y mira unos segundos hasta que aparezca algo nuevo. */
  async function actualizarCotizaciones() {
    setActualizando(true);
    const antes = (datos?.cotizaciones ?? []).map((c) => `${c.currency}:${c.cantidad}`).join("|");
    const res = await fetch("/api/settings/billing-goals/rates", { method: "POST" }).catch(() => null);
    if (!res || res.status !== 202) {
      setActualizando(false);
      notify.error(await mensajeDeError(res, "No pudimos pedir la actualización."));
      return;
    }
    let intentos = 0;
    const mirar = async () => {
      intentos += 1;
      const body = await refetch();
      const ahora = (body?.cotizaciones ?? []).map((c) => `${c.currency}:${c.cantidad}`).join("|");
      if (ahora !== antes) {
        setActualizando(false);
        notify.success("Cotizaciones actualizadas.");
        return;
      }
      if (intentos >= 6) {
        setActualizando(false);
        notify.info("Ya está al día: no hay cotizaciones nuevas para guardar.");
        return;
      }
      sondeo.current = setTimeout(() => void mirar(), 2500);
    };
    sondeo.current = setTimeout(() => void mirar(), 2500);
  }

  function editar(o: Objetivo) {
    setYear(String(o.year));
    setAmount(o.amount);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Objetivo de facturación del año</CardTitle>
          <CardDescription>
            Monto anual en dólares que se espera facturar en cursos. El avance se calcula automáticamente con lo facturado:
            cada factura se convierte a dólares con la cotización oficial de su fecha de emisión. Se muestra en el inicio,
            comparado con el ritmo esperado mes a mes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="objetivo-year">Año</Label>
              <Input
                id="objetivo-year"
                type="number"
                min={ANIO_MIN}
                max={ANIO_MAX}
                value={year}
                onChange={(e) => setYear(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="objetivo-monto">Objetivo en USD</Label>
              <MoneyInput id="objetivo-monto" value={amount} onChange={setAmount} currency="USD" placeholder="0,00" />
            </div>
          </div>
          <Button disabled={saving || !yearValido || !amount || amount <= 0} onClick={() => void guardar()}>
            <Target className="h-4 w-4" />
            {saving ? "Guardando…" : datos?.objetivos.some((o) => o.year === yearNum) ? "Cambiar el objetivo" : "Guardar objetivo"}
          </Button>
          <p className="text-xs text-muted-foreground">Un año que ya tiene objetivo se reemplaza con el nuevo monto.</p>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Objetivos cargados</p>
        {!datos && !loadError && <Skeleton className="h-24 w-full" />}
        {loadError && (
          <p className="text-sm text-destructive">No pudimos cargar los objetivos. Podés recargar la página en un momento.</p>
        )}
        {datos && datos.objetivos.length === 0 && (
          <p className="text-sm text-muted-foreground">Todavía no hay objetivos cargados. Podés registrar el del año en curso en el formulario de arriba.</p>
        )}
        {datos && !datos.puedeVerAvance && datos.objetivos.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Tu rol no incluye la consulta de cobranza: se muestran los objetivos, pero no el monto facturado.
          </p>
        )}
        {datos?.objetivos.map((o) => (
          <FilaDeObjetivo
            key={o.year}
            objetivo={o}
            confirmandoBorrado={borrando === o.year}
            onEditar={() => editar(o)}
            onPedirBorrado={() => setBorrando(o.year)}
            onCancelarBorrado={() => setBorrando(null)}
            onBorrar={() => void borrar(o.year)}
          />
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Cotizaciones oficiales</CardTitle>
          <CardDescription>
            Unidades de moneda local por cada dólar: el peso uruguayo según el Banco Central del Uruguay y el guaraní según
            el Banco Central del Paraguay, obtenidas a través de Frankfurter. Se actualizan automáticamente cada 12 horas y
            quedan guardadas: si la fuente no responde, se utiliza la última disponible. Cada banco publica con un día hábil
            de demora.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {!datos && <Skeleton className="h-16 w-full" />}
          {datos?.cotizaciones.map((c) => (
            <div key={c.currency} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm">
              <div>
                <p className="font-medium">
                  {c.currency} → USD{" "}
                  {c.ultima ? (
                    <span className="tabular-nums">{formatearTasa(c.ultima.rate)}</span>
                  ) : (
                    <span className="text-muted-foreground">sin cotización guardada</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {FUENTE_DE_MONEDA[c.currency].nombre}
                  {c.ultima ? ` · del ${formatearDiaCorto(c.ultima.fecha)}` : ""} · {c.cantidad} guardadas
                </p>
              </div>
            </div>
          ))}
          <Button variant="outline" disabled={actualizando} onClick={() => void actualizarCotizaciones()}>
            <RefreshCw className={`h-4 w-4 ${actualizando ? "animate-spin" : ""}`} />
            {actualizando ? "Actualizando…" : "Actualizar cotizaciones ahora"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function FilaDeObjetivo({
  objetivo: o,
  confirmandoBorrado,
  onEditar,
  onPedirBorrado,
  onCancelarBorrado,
  onBorrar,
}: {
  objetivo: Objetivo;
  confirmandoBorrado: boolean;
  onEditar: () => void;
  onPedirBorrado: () => void;
  onCancelarBorrado: () => void;
  onBorrar: () => void;
}) {
  const p = o.progreso;
  const pct = p?.porcentaje ?? 0;
  return (
    <div className="space-y-2 rounded-lg border bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span>{o.year}</span>
            <span className="tabular-nums">{usd(o.amount)}</span>
            {p?.estado && (
              <Badge variant={p.estado === "adelantado" ? "success" : "warning"}>
                {p.estado === "adelantado" ? "Por delante del ritmo" : "Por detrás del ritmo"}
              </Badge>
            )}
          </p>
          {p && (
            <p className="text-xs text-muted-foreground">
              Facturado {usd(p.facturado)} · {pct.toFixed(1).replace(".", ",")} % del objetivo
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {confirmandoBorrado ? (
            <>
              <Button size="sm" variant="destructive" onClick={onBorrar}>
                Borrar
              </Button>
              <Button size="sm" variant="ghost" onClick={onCancelarBorrado}>
                Cancelar
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" aria-label={`Editar el objetivo de ${o.year}`} onClick={onEditar}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Borrar el objetivo de ${o.year}`} onClick={onPedirBorrado}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      </div>
      {p && (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, Math.round(pct))}
          aria-label={`Avance del objetivo de ${o.year}`}
          className="h-2 overflow-hidden rounded-full bg-secondary"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      )}
      {p && (p.sinFecha > 0 || p.sinCotizacion > 0 || p.cotizacionesAtrasadas.length > 0) && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {p.sinFecha > 0 && (
            <li>
              {p.sinFecha === 1 ? "1 factura no se cuenta" : `${p.sinFecha} facturas no se cuentan`}: no tienen fecha de factura
              ni de registro.
            </li>
          )}
          {p.sinCotizacion > 0 && (
            <li>
              {p.sinCotizacion === 1 ? "1 factura no se cuenta" : `${p.sinCotizacion} facturas no se cuentan`}: no hay cotización
              para pasarla a dólares.
            </li>
          )}
          {p.cotizacionesAtrasadas.length > 0 && (
            <li>La cotización de {p.cotizacionesAtrasadas.join(" y ")} tiene más de una semana.</li>
          )}
        </ul>
      )}
    </div>
  );
}
