"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, HandCoins, Printer } from "lucide-react";
import { imprimirListado } from "@/lib/listado-imprimible";
import { listadoDeCobros } from "@/lib/listados-de-impresion";
import { BillingPanel } from "@/components/cohorts/billing-panel";
import { BillingNotes } from "@/components/cohorts/billing-notes";
import { CreditNotes } from "@/components/cohorts/credit-notes";
import { SenasPanel } from "@/components/cobros/senas-panel";
import {
  Buscador,
  Desplegable,
  OpcionUnica,
  RangoDeFechas,
  Resaltado,
  ResumenDeFiltros,
  Segmentado,
  SinCoincidencias,
  TarjetaDeFiltros,
  type FiltroActivo,
} from "@/components/listados/filtros";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal, useDirty } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MontoDeCobro, type ValorDeCobro } from "@/components/cobros/monto-de-cobro";
import {
  cobrosCsv,
  esACuenta,
  evaluarMontoDeCobro,
  filtrarCobros,
  ordenarPorClave,
  totalesDeCobros,
  type ClaveDeOrden,
  type EstadoDeCobro,
  type FilaDeCobro,
  type FiltroDeEstado,
  type FiltroDeFactura,
  type SentidoDeOrden,
} from "@/lib/cobros";
import { formatAmount } from "@/lib/money";
import { ETIQUETA_DE_MEDIO, MEDIOS_DE_PAGO, MEDIOS_DE_PAGO_ELEGIBLES, etiquetaDeMedio } from "@/lib/medios-de-pago";
import { notify } from "@/lib/notify";
import { formatearDiaCorto } from "@/lib/objetivo-facturacion";
import { useRefetchOnReturn } from "@/components/use-refetch-on-return";

/**
 * 2026-12-03 — COBROS: quién pagó de verdad. Facturar es el documento fiscal;
 * cobrar es que la plata entró. Una fila por venta (la de una empresa es una),
 * con lo pactado, lo cobrado, el saldo, el estado, el próximo vencimiento y el
 * último cobro. Los pagos y las cuotas se ven y se corrigen en el mismo panel de
 * Facturación (`BillingPanel`); acá se suma «Cobrar», que registra el saldo
 * completo o un monto parcial y deja el resto para después.
 */

const dinero = (n: number, c: string) => formatAmount(n, c);

const ESTADO: Record<EstadoDeCobro, { texto: string; variante: "success-strong" | "warning-strong" | "destructive-strong" }> = {
  pagada: { texto: "Pagada", variante: "success-strong" },
  parcial: { texto: "Parcial", variante: "warning-strong" },
  vencida: { texto: "Vencida", variante: "destructive-strong" },
  pendiente: { texto: "Sin cobrar", variante: "destructive-strong" },
};

const FILTRO_DE_FACTURA: { clave: FiltroDeFactura; etiqueta: string }[] = [
  { clave: "todas", etiqueta: "Con o sin factura" },
  { clave: "con", etiqueta: "Con factura" },
  { clave: "sin", etiqueta: "Sin factura" },
];

const ORDENES: { clave: ClaveDeOrden; sentido: SentidoDeOrden; etiqueta: string }[] = [
  { clave: "defecto", sentido: "asc", etiqueta: "Lo más urgente primero" },
  { clave: "mes_de_cobro", sentido: "asc", etiqueta: "Mes de cobro: más antiguo primero" },
  { clave: "mes_de_cobro", sentido: "desc", etiqueta: "Mes de cobro: más reciente primero" },
  { clave: "monto", sentido: "asc", etiqueta: "Monto: menor a mayor" },
  { clave: "monto", sentido: "desc", etiqueta: "Monto: mayor a menor" },
];

const FILTRO_DE_ESTADO: { clave: FiltroDeEstado; etiqueta: string }[] = [
  { clave: "todos", etiqueta: "Todas" },
  { clave: "con_saldo", etiqueta: "Con saldo" },
  { clave: "a_cuenta", etiqueta: "A cuenta" },
  { clave: "vencida", etiqueta: "Vencidas" },
  { clave: "pagada", etiqueta: "Pagadas" },
];

const COLUMNAS = 9;

export function CobrosClient({
  puedeRegistrar,
  puedeCorregir,
  puedeCorregirMedio,
  puedeAnotarRecibo,
  puedeNotas = false,
}: {
  puedeRegistrar: boolean;
  puedeCorregir: boolean;
  /** `cobranza.medio`: corregir el medio y el banco de un cobro. */
  puedeCorregirMedio: boolean;
  puedeAnotarRecibo: boolean;
  /** `facturacion.notas`: escribir notas de cobranza en la venta. */
  puedeNotas?: boolean;
}) {
  const [filas, setFilas] = useState<FilaDeCobro[] | null>(null);
  const [error, setError] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [estado, setEstado] = useState<FiltroDeEstado>("todos");
  const [cohortId, setCohortId] = useState("");
  const [medio, setMedio] = useState("");
  const [factura, setFactura] = useState<FiltroDeFactura>("todas");
  const [facturaDesde, setFacturaDesde] = useState("");
  const [facturaHasta, setFacturaHasta] = useState("");
  const [pagoDesde, setPagoDesde] = useState("");
  const [pagoHasta, setPagoHasta] = useState("");
  const [orden, setOrden] = useState(0);
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [cobrando, setCobrando] = useState<FilaDeCobro | null>(null);

  const cargar = useCallback(async (silent = false) => {
    const res = await fetch("/api/cobros").catch(() => null);
    if (!res?.ok) {
      if (!silent) setError(true);
      return;
    }
    setError(false);
    setFilas(((await res.json()) as { filas: FilaDeCobro[] }).filas);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);
  useRefetchOnReturn(() => cargar(true));

  const grupos = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of filas ?? []) m.set(f.cohortId, f.cohorte ? `${f.curso} — ${f.cohorte}` : f.curso);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [filas]);

  const visibles = useMemo(() => {
    const o = ORDENES[orden]!;
    return ordenarPorClave(
      filtrarCobros(filas ?? [], { busqueda, estado, cohortId, medio, factura, facturaDesde, facturaHasta, pagoDesde, pagoHasta }),
      o.clave,
      o.sentido
    );
  }, [filas, busqueda, estado, cohortId, medio, factura, facturaDesde, facturaHasta, pagoDesde, pagoHasta, orden]);
  const totales = useMemo(() => totalesDeCobros(visibles), [visibles]);

  const nombreDeGrupo = grupos.find(([id]) => id === cohortId)?.[1];
  const filtrosActivos: FiltroActivo[] = [
    ...(busqueda.trim() ? [{ clave: "busqueda", etiqueta: `«${busqueda.trim()}»`, quitar: () => setBusqueda("") }] : []),
    ...(estado !== "todos"
      ? [{ clave: "estado", etiqueta: FILTRO_DE_ESTADO.find((o) => o.clave === estado)!.etiqueta, quitar: () => setEstado("todos") }]
      : []),
    ...(cohortId ? [{ clave: "grupo", etiqueta: nombreDeGrupo ?? "Grupo", quitar: () => setCohortId("") }] : []),
    ...(medio ? [{ clave: "medio", etiqueta: `Medio: ${etiquetaDeMedio(medio)}`, quitar: () => setMedio("") }] : []),
    ...(factura !== "todas"
      ? [{ clave: "factura", etiqueta: FILTRO_DE_FACTURA.find((o) => o.clave === factura)!.etiqueta, quitar: () => setFactura("todas") }]
      : []),
    ...(facturaDesde || facturaHasta
      ? [
          {
            clave: "fecha-factura",
            etiqueta: `Factura ${facturaDesde ? `desde ${formatearDiaCorto(facturaDesde)}` : ""}${facturaDesde && facturaHasta ? " " : ""}${facturaHasta ? `hasta ${formatearDiaCorto(facturaHasta)}` : ""}`,
            quitar: () => {
              setFacturaDesde("");
              setFacturaHasta("");
            },
          },
        ]
      : []),
    ...(pagoDesde || pagoHasta
      ? [
          {
            clave: "fecha-pago",
            etiqueta: `Pago ${pagoDesde ? `desde ${formatearDiaCorto(pagoDesde)}` : ""}${pagoDesde && pagoHasta ? " " : ""}${pagoHasta ? `hasta ${formatearDiaCorto(pagoHasta)}` : ""}`,
            quitar: () => {
              setPagoDesde("");
              setPagoHasta("");
            },
          },
        ]
      : []),
  ];
  const limpiar = () => {
    setBusqueda("");
    setEstado("todos");
    setCohortId("");
    setMedio("");
    setFactura("todas");
    setFacturaDesde("");
    setFacturaHasta("");
    setPagoDesde("");
    setPagoHasta("");
  };

  function exportar() {
    // BOM: Excel abre el UTF-8 con tildes sin preguntar.
    const blob = new Blob(["\uFEFF", cobrosCsv(visibles)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cobros-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const alternar = (id: string) =>
    setAbiertas((a) => {
      const n = new Set(a);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="mx-auto w-full max-w-[1240px] space-y-4 px-4 pb-12 pt-5 md:px-7">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <HandCoins className="h-5 w-5" aria-hidden />
            Cobros
          </h1>
          <p className="text-sm text-muted-foreground">
            Seguimiento de los cobros de cada venta: monto acordado, monto cobrado y saldo. La factura se gestiona en Facturación.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={visibles.length === 0}
            onClick={() =>
              imprimirListado(
                listadoDeCobros(
                  visibles,
                  filtrosActivos.map((f) => f.etiqueta),
                  new Date().toLocaleString("es-UY")
                )
              )
            }
          >
            <Printer className="mr-1.5 h-4 w-4" />
            Imprimir
          </Button>
          <Button variant="outline" size="sm" disabled={visibles.length === 0} onClick={exportar}>
            <Download className="mr-1.5 h-4 w-4" />
            Exportar a Excel
          </Button>
          <Segmentado<FiltroDeEstado>
            etiqueta="Estado del cobro"
            opciones={FILTRO_DE_ESTADO}
            encendida={(k) => estado === k}
            onElegir={setEstado}
          />
        </div>
      </header>

      {filas && (
        <SenasPanel filas={filas} puedeRegistrar={puedeRegistrar} puedeDevolver={puedeCorregir} onApplied={() => void cargar()} />
      )}

      {error && (
        <p className="text-sm text-destructive">No pudimos cargar los cobros. Podés recargar la página en un momento.</p>
      )}
      {!filas && !error && <Skeleton className="h-64 w-full" />}

      {filas && (
        <>
          {totales.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {totales.map((t) => (
                <div key={t.currency} className="min-w-[16rem] flex-1 rounded-lg border bg-card px-4 py-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t.currency} · {t.ventas} {t.ventas === 1 ? "venta" : "ventas"}
                  </p>
                  <dl className="mt-1 grid grid-cols-3 gap-2 text-sm">
                    <div>
                      <dt className="text-xs text-muted-foreground">Pactado</dt>
                      <dd className="font-semibold tabular-nums">{dinero(t.pactado, t.currency)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Cobrado</dt>
                      <dd className="font-semibold tabular-nums text-success">{dinero(t.pagado, t.currency)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Saldo</dt>
                      <dd className="font-semibold tabular-nums">{dinero(t.saldo, t.currency)}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          )}

          <TarjetaDeFiltros
            pie={
              <ResumenDeFiltros
                mostrando={visibles.length}
                total={filas.length}
                sustantivo={{ uno: "venta", varios: "ventas" }}
                activos={filtrosActivos}
                onLimpiar={limpiar}
              />
            }
          >
            <Buscador value={busqueda} onChange={setBusqueda} placeholder="Buscar por alumno, empresa, curso o grupo…" />
            <Desplegable etiqueta="Grupo" valor={nombreDeGrupo ?? "Todos"} activo={cohortId !== ""}>
              {(cerrar) => (
                <>
                  <OpcionUnica
                    elegida={cohortId === ""}
                    onElegir={() => {
                      setCohortId("");
                      cerrar();
                    }}
                  >
                    Todos los grupos
                  </OpcionUnica>
                  {grupos.map(([id, nombre]) => (
                    <OpcionUnica
                      key={id}
                      elegida={cohortId === id}
                      onElegir={() => {
                        setCohortId(id);
                        cerrar();
                      }}
                    >
                      {nombre}
                    </OpcionUnica>
                  ))}
                </>
              )}
            </Desplegable>
            {/* Medio del ÚLTIMO cobro de la venta. */}
            <Desplegable etiqueta="Medio" valor={medio ? etiquetaDeMedio(medio) : "Todos"} activo={medio !== ""}>
              {(cerrar) => (
                <>
                  <OpcionUnica
                    elegida={medio === ""}
                    onElegir={() => {
                      setMedio("");
                      cerrar();
                    }}
                  >
                    Todos los medios
                  </OpcionUnica>
                  {MEDIOS_DE_PAGO.map((m) => (
                    <OpcionUnica
                      key={m}
                      elegida={medio === m}
                      onElegir={() => {
                        setMedio(m);
                        cerrar();
                      }}
                    >
                      {ETIQUETA_DE_MEDIO[m]}
                    </OpcionUnica>
                  ))}
                </>
              )}
            </Desplegable>
            <Desplegable etiqueta="Factura" valor={FILTRO_DE_FACTURA.find((o) => o.clave === factura)!.etiqueta} activo={factura !== "todas"}>
              {(cerrar) => (
                <>
                  {FILTRO_DE_FACTURA.map((o) => (
                    <OpcionUnica
                      key={o.clave}
                      elegida={factura === o.clave}
                      onElegir={() => {
                        setFactura(o.clave);
                        cerrar();
                      }}
                    >
                      {o.etiqueta}
                    </OpcionUnica>
                  ))}
                </>
              )}
            </Desplegable>
            <RangoDeFechas etiqueta="Fecha de factura desde" desde={facturaDesde} hasta={facturaHasta} onDesde={setFacturaDesde} onHasta={setFacturaHasta} />
            <RangoDeFechas etiqueta="Fecha de pago desde" desde={pagoDesde} hasta={pagoHasta} onDesde={setPagoDesde} onHasta={setPagoHasta} />
            <Desplegable etiqueta="Ordenar" valor={ORDENES[orden]!.etiqueta} activo={orden !== 0}>
              {(cerrar) => (
                <>
                  {ORDENES.map((o, i) => (
                    <OpcionUnica
                      key={`${o.clave}-${o.sentido}`}
                      elegida={orden === i}
                      onElegir={() => {
                        setOrden(i);
                        cerrar();
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {o.clave !== "defecto" && (o.sentido === "asc" ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />)}
                        {o.etiqueta}
                      </span>
                    </OpcionUnica>
                  ))}
                </>
              )}
            </Desplegable>
          </TarjetaDeFiltros>

          {filas.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-sm text-muted-foreground">
              Todavía no hay ventas con monto para cobrar.
            </p>
          ) : visibles.length === 0 ? (
            <SinCoincidencias mensaje="Ninguna venta coincide con la búsqueda y los filtros." onLimpiar={limpiar} />
          ) : (
            <div className="overflow-hidden rounded-lg border bg-card">
              <Table conScroll>
                <TableHeader fijo>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Quién paga</TableHead>
                    <TableHead>Curso y grupo</TableHead>
                    <TableHead className="text-right">Pactado</TableHead>
                    <TableHead className="text-right">Cobrado</TableHead>
                    <TableHead className="text-right">Saldo</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Próx. vencimiento</TableHead>
                    <TableHead>Último cobro</TableHead>
                    <TableHead>
                      <span className="sr-only">Acciones</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibles.map((f) => {
                    const abierta = abiertas.has(f.ventaId);
                    return (
                      <Fragment key={f.ventaId}>
                        <TableRow
                          className={f.pagado > 0 ? "bg-success-soft hover:bg-success-soft" : "hover:bg-subtle"}
                          data-cobrado={f.pagado > 0 ? "true" : undefined}
                        >
                          <TableCell className="align-top">
                            <p className="font-medium">
                              <Resaltado texto={f.quien} busqueda={busqueda} />
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {f.esEmpresa
                                ? `Empresa · ${f.alumnos} ${f.alumnos === 1 ? "alumno" : "alumnos"}`
                                : f.empresa
                                  ? `Empresa: ${f.empresa}`
                                  : "Particular"}
                            </p>
                          </TableCell>
                          <TableCell className="align-top text-text-2">
                            <Resaltado texto={f.cohorte ? `${f.curso} — ${f.cohorte}` : f.curso} busqueda={busqueda} />
                          </TableCell>
                          <TableCell className="text-right align-top tabular-nums">{dinero(f.pactado, f.currency)}</TableCell>
                          <TableCell className={`text-right align-top tabular-nums ${f.pagado > 0 ? "font-semibold text-success" : ""}`}>
                            {dinero(f.pagado, f.currency)}
                          </TableCell>
                          <TableCell className="text-right align-top font-medium tabular-nums">
                            {f.saldo > 0 ? dinero(f.saldo, f.currency) : "—"}
                          </TableCell>
                          <TableCell className="align-top">
                            <Badge variant={ESTADO[f.estado].variante}>{ESTADO[f.estado].texto}</Badge>
                            {esACuenta(f) && f.estado !== "parcial" && (
                              <Badge variant="warning" className="ml-1">
                                A cuenta
                              </Badge>
                            )}
                            <p className="mt-1 text-xs text-muted-foreground">
                              {f.cuotas.total > 0
                                ? `${f.cuotas.pagadas}/${f.cuotas.total} cuotas${f.cuotas.vencidas > 0 ? ` · ${f.cuotas.vencidas} vencida${f.cuotas.vencidas === 1 ? "" : "s"}` : ""}`
                                : "Sin plan de cuotas"}
                            </p>
                          </TableCell>
                          <TableCell className="align-top tabular-nums">
                            {f.proximoVencimiento ? formatearDiaCorto(f.proximoVencimiento) : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className="align-top text-xs">
                            {f.ultimoCobro ? (
                              <>
                                <span className="tabular-nums">{formatearDiaCorto(f.ultimoCobro.fecha)}</span>
                                <span className="block text-muted-foreground">
                                  {etiquetaDeMedio(f.ultimoCobro.medio)}
                                  {f.ultimoCobro.banco ? ` · ${f.ultimoCobro.banco}` : ""}
                                </span>
                                {f.ultimoCobro.recibido && (
                                  <span className="block text-muted-foreground">
                                    Pagó {dinero(f.ultimoCobro.recibido.amount, f.ultimoCobro.recibido.currency)}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-muted-foreground">Sin cobros</span>
                            )}
                          </TableCell>
                          <TableCell className="align-top">
                            <div className="flex flex-col items-end gap-1">
                              {puedeRegistrar && f.saldo > 0 && (
                                <Button size="sm" onClick={() => setCobrando(f)}>
                                  Cobrar
                                </Button>
                              )}
                              <button
                                type="button"
                                aria-expanded={abierta}
                                className="inline-flex items-center gap-0.5 text-xs text-muted-foreground underline hover:text-foreground"
                                onClick={() => alternar(f.ventaId)}
                              >
                                {abierta ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                                Cuotas y pagos
                              </button>
                              <Link
                                href={`/facturacion?tab=${f.facturada ? "facturadas" : "pendientes"}&grupo=${encodeURIComponent(f.cohortId)}`}
                                className="text-xs text-muted-foreground underline hover:text-foreground"
                              >
                                Ver factura
                              </Link>
                            </div>
                          </TableCell>
                        </TableRow>
                        {abierta && (
                          <TableRow className="hover:bg-transparent">
                            <TableCell colSpan={COLUMNAS} className="bg-subtle">
                              <BillingPanel
                                enrollmentId={f.ventaId}
                                currency={f.currency}
                                puedeRegistrar={puedeRegistrar}
                                puedeCorregir={puedeCorregir}
                                puedeCorregirMedio={puedeCorregirMedio}
                                puedeAnotarRecibo={puedeAnotarRecibo}
                                onChanged={() => void cargar()}
                              />
                              <div className="mt-3">
                                <BillingNotes enrollmentId={f.ventaId} puedeEscribir={puedeNotas} />
                              </div>
                              <div className="mt-3">
                                <CreditNotes
                                  enrollmentId={f.ventaId}
                                  tieneFactura={f.facturada}
                                  puedeEmitir={puedeAnotarRecibo}
                                  onChanged={() => void cargar()}
                                />
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}

      {cobrando && (
        <CobroDialog
          fila={cobrando}
          onClose={() => setCobrando(null)}
          onSaved={() => {
            setCobrando(null);
            void cargar();
          }}
        />
      )}
    </div>
  );
}

/**
 * Cobra una venta: el saldo completo (el monto viene precargado, así que cobrar
 * todo es un clic y confirmar) o un monto menor, y después el resto. Con plan de
 * cuotas se aplica a las pendientes de la más próxima a la última (la última
 * tocada queda parcial); sin plan, queda como un pago a cuenta. El monto, la otra
 * moneda y «saldar» son los mismos que en los demás cobros (`MontoDeCobro`). Una
 * clave por intento: un doble clic no cobra dos veces.
 */
function CobroDialog({ fila, onClose, onSaved }: { fila: FilaDeCobro; onClose: () => void; onSaved: () => void }) {
  const [paidAt, setPaidAt] = useState(new Date().toISOString().slice(0, 10));
  const [valor, setValor] = useState<ValorDeCobro>({ amount: fila.saldo, foreign: null, saldar: false });
  const [method, setMethod] = useState("transferencia");
  const [bank, setBank] = useState("");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [saving, setSaving] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const dirty = useDirty({ paidAt, monto: valor.amount, method, bank, receiptNumber });

  const evaluacion = valor.amount === null ? null : evaluarMontoDeCobro(fila.saldo, valor.amount);
  const parcial = evaluacion?.ok === true && evaluacion.parcial;

  async function enviar() {
    if (!evaluacion?.ok) return;
    setSaving(true);
    const res = await fetch(`/api/enrollments/${fila.ventaId}/payments/total`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        // Sin monto = el saldo completo, igual que siempre.
        ...(evaluacion.parcial ? { amount: evaluacion.monto } : {}),
        paidAt,
        method,
        bank: bank.trim() || null,
        receiptNumber: receiptNumber.trim() || null,
        idempotencyKey,
        foreign: valor.foreign ? { ...valor.foreign, saldar: valor.saldar } : null,
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
      notify.error(body?.error?.message ?? "No se pudo registrar el cobro.");
      return;
    }
    notify.success(evaluacion.parcial ? "Cobro parcial registrado." : "Cobro registrado.");
    onSaved();
  }

  return (
    <Modal onClose={onClose} dirty={dirty} busy={saving} labelledBy="cobro-title" className="max-w-md">
      <h3 id="cobro-title" className="mb-1 font-semibold">
        Cobrar
      </h3>
      <p className="mb-1 text-sm">
        <span className="font-medium">{fila.quien}</span> · {fila.cohorte ? `${fila.curso} — ${fila.cohorte}` : fila.curso}
      </p>
      <p className="mb-4 text-xs text-muted-foreground">
        Saldo de la venta: <strong className="text-foreground">{dinero(fila.saldo, fila.currency)}</strong>. Podés cobrarlo
        completo o un monto menor y cobrar el resto después.
        {fila.cuotas.total > 0
          ? " Se aplica a las cuotas pendientes, desde la más próxima hasta la última."
          : " Como la venta no tiene plan de cuotas, se registra como un pago a cuenta."}
      </p>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="ct-fecha">Fecha del cobro</Label>
          <Input id="ct-fecha" type="date" value={paidAt} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setPaidAt(e.target.value)} />
        </div>

        <MontoDeCobro
          idBase="ct"
          acreditada={fila.currency}
          saldo={fila.saldo}
          fecha={paidAt}
          valor={valor}
          onChange={setValor}
        />
        {!valor.foreign && (
          <p className="text-sm" aria-live="polite">
            {evaluacion === null ? (
              <span className="text-muted-foreground">Escribí el monto a cobrar.</span>
            ) : evaluacion.ok ? (
              evaluacion.queda === 0 ? (
                <span className="text-primary">Queda saldado</span>
              ) : (
                <>
                  Queda <strong>{dinero(evaluacion.queda, fila.currency)}</strong>
                </>
              )
            ) : evaluacion.code === "monto_mayor_al_saldo" ? (
              <span className="text-destructive">El monto supera el saldo ({dinero(fila.saldo, fila.currency)}).</span>
            ) : (
              <span className="text-destructive">El monto debe ser mayor a cero.</span>
            )}
          </p>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="ct-medio">Medio</Label>
          <Select id="ct-medio" value={method} onChange={(e) => setMethod(e.target.value)}>
            {MEDIOS_DE_PAGO_ELEGIBLES.map((m) => (
              <option key={m} value={m}>
                {ETIQUETA_DE_MEDIO[m]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ct-banco">Banco</Label>
          <Input id="ct-banco" value={bank} maxLength={120} placeholder="Ej.: Itaú, BROU, Santander…" onChange={(e) => setBank(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ct-recibo">Recibo</Label>
          <Input id="ct-recibo" value={receiptNumber} maxLength={60} onChange={(e) => setReceiptNumber(e.target.value)} />
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button disabled={saving || !paidAt || !evaluacion?.ok} onClick={() => void enviar()}>
          {saving ? "Registrando…" : parcial ? "Registrar cobro parcial" : "Registrar el cobro"}
        </Button>
      </div>
    </Modal>
  );
}
