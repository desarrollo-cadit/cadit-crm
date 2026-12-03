"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Info, Target } from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Skeleton } from "@/components/ui/skeleton";
import { useCssVar } from "@/components/use-css-var";
import { FUENTE_DE_MONEDA } from "@/lib/fx-tasas";
import { formatAmount } from "@/lib/money";
import { formatearDiaCorto, formatearTasa } from "@/lib/objetivo-facturacion";
import type { ProgresoConAvisos } from "@/server/billing-goals";

/**
 * 2026-12-03 — «Objetivo de facturación» del inicio: lo facturado acumulado del
 * año (todo en USD) contra el ritmo esperado del objetivo, y qué cotización
 * oficial se está usando. Es plata: el inicio solo lo pide con `cobranza.ver`.
 *
 * Dos series, así que lleva leyenda; el objetivo va con línea DISCONTINUA (no
 * depende solo del color) y toda la información está también como tabla. Los
 * colores salen de los tokens (`--chart-1`, `--text-2`), nunca de un hex.
 */

const RESPALDO = "currentColor";
const usd = (n: number) => formatAmount(n, "USD");

const compacto = new Intl.NumberFormat("es-UY", { notation: "compact", maximumFractionDigits: 1 });
const ejeUsd = (centesimos: number) => `US$ ${compacto.format(centesimos / 100)}`;

export function ObjetivoFacturacionPanel({ puedeConfigurar }: { puedeConfigurar: boolean }) {
  const [data, setData] = useState<ProgresoConAvisos | null>(null);
  const [error, setError] = useState<string | null>(null);

  const colorFacturado = useCssVar("--chart-1", RESPALDO);
  const colorObjetivo = useCssVar("--text-2", RESPALDO);
  const grilla = useCssVar("--border", RESPALDO);
  const fondo = useCssVar("--bg", RESPALDO);
  const texto = useCssVar("--text", RESPALDO);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const res = await fetch("/api/dashboard/objetivo-facturacion").catch(() => null);
      const body = await res?.json().catch(() => null);
      if (!vivo) return;
      if (!res?.ok) {
        setError(body?.error?.message ?? "No se pudo calcular el objetivo de facturación.");
        return;
      }
      setData(body as ProgresoConAvisos);
    })();
    return () => {
      vivo = false;
    };
  }, []);

  const tick = { fontSize: 11, fill: colorObjetivo };

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Objetivo de facturación" aria-busy={!data && !error}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Target className="h-4 w-4" aria-hidden />
            Objetivo de facturación {data?.year ?? ""}
          </h3>
          <p className="text-xs text-muted-foreground">
            Lo facturado en cursos, acumulado mes a mes y en dólares, contra el ritmo esperado del objetivo.
          </p>
        </div>
        {puedeConfigurar && (
          <Link href="/settings/objetivos" className="text-xs font-medium text-brand-text hover:underline">
            Configurar objetivo →
          </Link>
        )}
      </header>

      {error && <p className="text-sm text-danger">{error}</p>}
      {!data && !error && <Skeleton className="h-56 w-full" />}

      {data && (
        <>
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            <div>
              <dt className="text-xs text-muted-foreground">Facturado</dt>
              <dd className="text-xl font-semibold tabular-nums">{usd(data.facturado)}</dd>
            </div>
            {data.objetivo !== null && (
              <>
                <div>
                  <dt className="text-xs text-muted-foreground">Objetivo del año</dt>
                  <dd className="text-xl font-semibold tabular-nums">{usd(data.objetivo)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Alcanzado</dt>
                  <dd className="text-xl font-semibold tabular-nums">{(data.porcentaje ?? 0).toFixed(1).replace(".", ",")} %</dd>
                </div>
                {data.diferencia !== null && (
                  <div>
                    <dt className="text-xs text-muted-foreground">Contra el ritmo de hoy</dt>
                    <dd className="text-xl font-semibold tabular-nums">
                      <span className={data.estado === "adelantado" ? "text-success" : "text-warning"}>
                        {data.estado === "adelantado" ? "Por delante" : "Por detrás"}
                      </span>{" "}
                      <span className="text-sm font-normal text-muted-foreground">
                        ({data.diferencia >= 0 ? "+" : "−"}
                        {usd(Math.abs(data.diferencia))})
                      </span>
                    </dd>
                  </div>
                )}
              </>
            )}
          </dl>

          {data.objetivo === null && (
            <p className="flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Todavía no hay un objetivo cargado para {data.year}: se muestra solo lo facturado.{" "}
                {puedeConfigurar && (
                  <Link href="/settings/objetivos" className="font-medium text-brand-text hover:underline">
                    Cargar el objetivo
                  </Link>
                )}
              </span>
            </p>
          )}

          <div
            className="h-60"
            role="img"
            aria-label={`Facturado acumulado de ${data.year} en dólares${data.objetivo !== null ? " contra el ritmo esperado del objetivo" : ""}. Hay una tabla debajo con los mismos datos.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.meses} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={grilla} />
                <XAxis dataKey="etiqueta" tick={tick} axisLine={false} tickLine={false} />
                <YAxis tick={tick} axisLine={false} tickLine={false} width={64} tickFormatter={ejeUsd} />
                <Tooltip
                  contentStyle={{ fontSize: 12, background: fondo, border: `1px solid ${grilla}`, borderRadius: 6, color: texto }}
                  labelStyle={{ color: texto }}
                  itemStyle={{ color: texto }}
                  formatter={(v, name) => [typeof v === "number" ? usd(v) : "—", String(name)]}
                />
                <Area
                  type="monotone"
                  dataKey="facturado"
                  name="Facturado acumulado"
                  stroke={colorFacturado}
                  strokeWidth={2}
                  fill={colorFacturado}
                  fillOpacity={0.18}
                  connectNulls={false}
                  dot={{ r: 3, fill: colorFacturado, stroke: fondo, strokeWidth: 2 }}
                  isAnimationActive={false}
                />
                {data.objetivo !== null && (
                  <Line
                    type="linear"
                    dataKey="objetivo"
                    name="Ritmo esperado del objetivo"
                    stroke={colorObjetivo}
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground" aria-label="Leyenda">
            <li className="flex items-center gap-2">
              <span className="inline-block h-0.5 w-5 rounded" style={{ background: colorFacturado }} aria-hidden />
              Facturado acumulado
            </li>
            {data.objetivo !== null && (
              <li className="flex items-center gap-2">
                <span
                  className="inline-block h-0 w-5 border-t-2 border-dashed"
                  style={{ borderColor: colorObjetivo }}
                  aria-hidden
                />
                Ritmo esperado del objetivo
              </li>
            )}
          </ul>

          <CotizacionesUsadas data={data} />

          <details className="text-sm">
            <summary className="cursor-pointer text-xs text-muted-foreground">Ver como tabla</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1 font-medium">Mes</th>
                    <th className="px-2 py-1 text-right font-medium">Facturado acumulado</th>
                    {data.objetivo !== null && <th className="px-2 py-1 text-right font-medium">Ritmo esperado</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.meses.map((m) => (
                    <tr key={m.mes} className="border-t">
                      <td className="px-2 py-1">{m.etiqueta}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.facturado === null ? "—" : usd(m.facturado)}</td>
                      {data.objetivo !== null && (
                        <td className="px-2 py-1 text-right tabular-nums">{m.objetivo === null ? "—" : usd(m.objetivo)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}

/** Qué cotización se está usando, de dónde sale y de qué día es; más lo que quedó afuera y por qué. */
function CotizacionesUsadas({ data }: { data: ProgresoConAvisos }) {
  return (
    <div className="space-y-1 rounded-md bg-subtle px-3 py-2 text-xs text-muted-foreground">
      {data.cotizaciones.length > 0 ? (
        <p>
          <span className="font-medium text-foreground">Cotización usada</span> (moneda local por 1 USD):{" "}
          {data.cotizaciones.map((c, i) => (
            <span key={c.currency}>
              {i > 0 && " · "}
              {c.currency} {formatearTasa(c.rate)} ({FUENTE_DE_MONEDA[c.currency].banco}, {formatearDiaCorto(c.fecha)})
            </span>
          ))}
          . Cada factura se convierte con la cotización de su fecha de factura.
        </p>
      ) : (
        <p>
          <span className="font-medium text-foreground">Todavía no hay cotizaciones guardadas.</span> Las facturas en pesos no
          se pueden pasar a dólares hasta que se actualicen.
        </p>
      )}
      {data.cotizacionesAtrasadas.length > 0 && (
        <p className="text-warning">
          La cotización de {data.cotizacionesAtrasadas.join(" y ")} tiene más de una semana: puede que la fuente no esté
          respondiendo.
        </p>
      )}
      {data.sinCotizacion > 0 && (
        <p className="text-warning">
          {data.sinCotizacion === 1 ? "1 factura no se cuenta" : `${data.sinCotizacion} facturas no se cuentan`} porque no hay
          cotización para pasarla a dólares.
        </p>
      )}
      {data.sinFecha > 0 && (
        <p>
          {data.sinFecha === 1 ? "1 factura no se cuenta" : `${data.sinFecha} facturas no se cuentan`} porque no tienen fecha de
          factura (ni de registro): no se pueden ubicar en un año.
        </p>
      )}
    </div>
  );
}
