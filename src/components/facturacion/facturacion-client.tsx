"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Building2, ChevronDown, ChevronRight, Download, Printer, Receipt, User } from "lucide-react";
import { NotasPopover } from "@/components/facturacion/notas-popover";
import { imprimirListado } from "@/lib/listado-imprimible";
import { listadoDeFacturacion } from "@/lib/listados-de-impresion";
import { BillingPanel } from "@/components/cohorts/billing-panel";
import { BillingNotes } from "@/components/cohorts/billing-notes";
import { CreditNotes } from "@/components/cohorts/credit-notes";
import { CobroContadoDialog, type CobroDeContado } from "@/components/cobros/cobro-contado-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAmount } from "@/lib/money";
import { notify } from "@/lib/notify";
import type { PestanaFacturacion } from "@/lib/pestanas";
import { usePestanaEnUrl } from "@/components/use-pestana-en-url";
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
import {
  MAX_NUMERO,
  agruparPorEmpresa,
  alumnosDelBloqueVisibles,
  contadoresDeFacturacion,
  emisoraComun,
  facturaComun,
  fechaComun,
  facturacionCsv,
  filtrarFacturacion,
  normalizarNumero,
  totalesPorEmisora,
  totalesPorMoneda,
  type BloqueDeFacturacion,
  type EstadoFacturacion,
  type FilaFacturacion,
  type FiltrosFacturacion,
  type ResumenDeCobro,
} from "@/lib/facturacion";
import { PAIS_DE_EMISORA, SIN_ASIGNAR, type EmisoraDeFila } from "@/lib/emisoras";
import { useRefetchOnReturn } from "@/components/use-refetch-on-return";

/**
 * 042 — Facturación: las ventas que faltan facturar, y las facturadas para
 * corregir.
 *
 * - Quién está en "Pendientes" lo decide el servidor con la MISMA regla que
 *   el correo de T-7/T-2 (`pendienteDeFacturar`): la pantalla y el correo no
 *   pueden discrepar.
 * - Los filtros se aplican acá con `filtrarFacturacion`, y el CSV exporta
 *   exactamente la lista filtrada que se ve.
 * - Un total por moneda y ningún total general (026).
 * - Anotar el número saca la fila de Pendientes AL INSTANTE (optimista); si
 *   el servidor dice que no, la fila vuelve a su lugar y se avisa.
 */

/** Una de nuestras empresas, como la manda `GET /api/facturacion`. */
type Emisora = { id: string; legalName: string; country: EmisoraDeFila["pais"]; archived: boolean };

type Respuesta = { estado: EstadoFacturacion; filas: FilaFacturacion[]; emisoras: Emisora[] };

/** Centésimos → "$5.245,32" (`src/lib/money.ts`). */
const dinero = (n: number, c: string) => formatAmount(n, c);
const dia = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-UY", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });

const ETIQUETA_DE_EMPRESA: Record<FiltrosFacturacion["empresa"], string> = {
  todas: "Con y sin",
  con: "Con empresa",
  sin: "Sin empresa",
};
const OPCION_DE_EMPRESA: Record<FiltrosFacturacion["empresa"], string> = {
  todas: "Con y sin empresa",
  con: "Solo con empresa",
  sin: "Solo sin empresa",
};

/** Tipo, alumno, curso, inicio, confirmación, vendedor, monto, empresa, cobro, notas, fecha de factura, emisora, factura. */
const COLUMNAS = 13;

const FILTROS_INICIALES: FiltrosFacturacion = {
  cohortId: null,
  desde: null,
  hasta: null,
  soloConfirmadas: false,
  empresa: "todas",
  busqueda: "",
};

async function mensajeDeError(res: Response | null, fallback: string): Promise<string> {
  const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

export function FacturacionClient({
  puedeFacturar,
  puedeRegistrarCobro = false,
  puedeCorregirCobro = false,
  puedeCorregirMedio = false,
  initialTab = "pendientes",
  initialCohortId = null,
  puedeConfigurarEmisoras = false,
  puedeNotas = false,
}: {
  puedeFacturar: boolean;
  /** `cobranza.registrar`: armar el plan y registrar pagos desde la venta. */
  puedeRegistrarCobro?: boolean;
  /** `cobranza.editar`: refinanciar y anular pagos desde la venta. */
  puedeCorregirCobro?: boolean;
  /** `cobranza.medio`: corregir el medio y el banco de un cobro. */
  puedeCorregirMedio?: boolean;
  /** 2026-10-26 — De `?tab=pendientes|facturadas`, validada por el servidor. */
  initialTab?: PestanaFacturacion;
  /** 2026-10-26 — De `?grupo=<id>`: abre filtrada por ese grupo. */
  initialCohortId?: string | null;
  /** `emisoras.editar`: ofrecer el enlace a la pantalla donde se cargan nuestras empresas. */
  puedeConfigurarEmisoras?: boolean;
  /** `facturacion.notas`: escribir notas de cobranza (con promesa opcional) en la venta. */
  puedeNotas?: boolean;
}) {
  const [estado, setEstado] = usePestanaEnUrl<EstadoFacturacion>(initialTab);
  const [filas, setFilas] = useState<FilaFacturacion[]>([]);
  /** Nuestras empresas (con las archivadas): para elegir la que emite y para el filtro. */
  const [emisoras, setEmisoras] = useState<Emisora[]>([]);
  /** La emisora elegida en cada fila (id de inscripción) o bloque de empresa (clave); sin elegir = la que ya tiene. */
  const [emisorasElegidas, setEmisorasElegidas] = useState<Record<string, string>>({});
  /** La fecha de factura escrita en cada fila o bloque (sin elegir = la que ya tiene). Sin prellenar. */
  const [fechasElegidas, setFechasElegidas] = useState<Record<string, string>>({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtros, setFiltros] = useState<FiltrosFacturacion>({
    ...FILTROS_INICIALES,
    cohortId: initialCohortId,
  });
  /** Lo que se está escribiendo en cada fila, por id de inscripción. */
  const [borradores, setBorradores] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState<Record<string, boolean>>({});
  /** Las ventas con el seguimiento de pagos abierto (por id de inscripción). */
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  /** Los bloques de empresa con sus alumnos desplegados (por clave de bloque); arrancan plegados. */
  const [gruposAbiertos, setGruposAbiertos] = useState<Set<string>>(new Set());
  /** El bloque de empresa que se está pasando a una sola venta (diálogo abierto). */
  const [pasando, setPasando] = useState<Extract<BloqueDeFacturacion, { tipo: "empresa" }> | null>(null);
  /** Lo que se está escribiendo en la factura única de cada empresa, por clave de bloque. */
  const [borradoresDeEmpresa, setBorradoresDeEmpresa] = useState<Record<string, string>>({});
  /** 2026-12-18 — La forma de pago elegida en cada fila (sin elegir = la de la empresa; particular = crédito). */
  const [formasDePago, setFormasDePago] = useState<Record<string, "credito" | "contado">>({});
  /** La factura de contado que espera que se diga cómo se pagó (diálogo abierto). */
  const [cobrando, setCobrando] = useState<{ fila: FilaFacturacion; numero: string } | null>(null);

  /** The tab on screen: a response for another one is stale and gets dropped. */
  const estadoActual = useRef(estado);
  estadoActual.current = estado;

  const cargar = useCallback(
    async (silencioso = false) => {
      if (!silencioso) {
        setCargando(true);
        setError(null);
      }
      const res = await fetch(`/api/facturacion?estado=${estado}`).catch(() => null);
      if (estado !== estadoActual.current) return;
      if (!silencioso) setCargando(false);
      if (!res?.ok) {
        if (!silencioso) {
          setError("No pudimos cargar las ventas. Si al reintentar sigue igual, avisale a quien administra la instancia.");
        }
        return;
      }
      const data = (await res.json()) as Respuesta;
      if (estado !== estadoActual.current) return;
      setError(null);
      setFilas(data.filas);
      setEmisoras(data.emisoras ?? []);
      if (!silencioso) {
        setBorradores({});
        setEmisorasElegidas({});
        setFechasElegidas({});
      }
    },
    [estado]
  );

  useRefetchOnReturn(() => cargar(true));

  /** Tras registrar un pago o armar un plan: refresca el resumen sin parpadear. */
  const refrescarCobro = useCallback(() => void cargar(true), [cargar]);

  function alternar(id: string) {
    setAbiertas((a) => {
      const n = new Set(a);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function alternarGrupo(clave: string) {
    setGruposAbiertos((a) => {
      const n = new Set(a);
      if (n.has(clave)) n.delete(clave);
      else n.add(clave);
      return n;
    });
  }

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const cohortes = useMemo(() => {
    const vistas = new Map<string, string>();
    for (const f of filas) {
      if (!vistas.has(f.cohortId)) vistas.set(f.cohortId, f.cohorte ? `${f.curso} — ${f.cohorte}` : f.curso);
    }
    return [...vistas.entries()].sort((a, b) => a[1].localeCompare(b[1], "es"));
  }, [filas]);

  const visibles = useMemo(() => filtrarFacturacion(filas, filtros), [filas, filtros]);
  const bloques = useMemo(() => agruparPorEmpresa(visibles), [visibles]);
  const totales = useMemo(() => totalesPorMoneda(visibles), [visibles]);
  const totalesDeEmisora = useMemo(() => totalesPorEmisora(visibles), [visibles]);
  const contadores = useMemo(() => contadoresDeFacturacion(filas, filtros), [filas, filtros]);
  const nombreDeGrupo = filtros.cohortId
    ? (cohortes.find(([id]) => id === filtros.cohortId)?.[1] ?? "Otro grupo")
    : null;
  const busqueda = filtros.busqueda ?? "";
  const etiquetaDeFiltroDeEmisora = (k: string) =>
    k === "sin" ? SIN_ASIGNAR : (emisoras.find((e) => e.id === k)?.legalName ?? "Otra");
  const filtrosActivos: FiltroActivo[] = [
    ...(busqueda.trim()
      ? [{ clave: "q", etiqueta: `“${busqueda.trim()}”`, quitar: () => setFiltro("busqueda", "") }]
      : []),
    ...(nombreDeGrupo
      ? [{ clave: "grupo", etiqueta: `Grupo: ${nombreDeGrupo}`, quitar: () => setFiltro("cohortId", null) }]
      : []),
    ...(filtros.empresa !== "todas"
      ? [{ clave: "empresa", etiqueta: OPCION_DE_EMPRESA[filtros.empresa], quitar: () => setFiltro("empresa", "todas") }]
      : []),
    ...(filtros.emisora && filtros.emisora !== "todas"
      ? [
          {
            clave: "emisora",
            etiqueta: `Emisora: ${etiquetaDeFiltroDeEmisora(filtros.emisora)}`,
            quitar: () => setFiltro("emisora", "todas"),
          },
        ]
      : []),
    ...(filtros.facturaDesde || filtros.facturaHasta
      ? [
          {
            clave: "fecha-factura",
            etiqueta: [
              filtros.facturaDesde ? `Factura desde ${dia(filtros.facturaDesde)}` : null,
              filtros.facturaHasta ? `${filtros.facturaDesde ? "hasta" : "Factura hasta"} ${dia(filtros.facturaHasta)}` : null,
            ]
              .filter(Boolean)
              .join(" "),
            quitar: () => setFiltros((f) => ({ ...f, facturaDesde: null, facturaHasta: null })),
          },
        ]
      : []),
    ...(filtros.soloConfirmadas
      ? [{ clave: "confirmadas", etiqueta: "Solo grupos confirmados", quitar: () => setFiltro("soloConfirmadas", false) }]
      : []),
    ...(filtros.desde || filtros.hasta
      ? [
          {
            clave: "fechas",
            etiqueta: [
              filtros.desde ? `Inicio desde ${dia(filtros.desde)}` : null,
              filtros.hasta ? `${filtros.desde ? "hasta" : "Inicio hasta"} ${dia(filtros.hasta)}` : null,
            ]
              .filter(Boolean)
              .join(" "),
            quitar: () => setFiltros((f) => ({ ...f, desde: null, hasta: null })),
          },
        ]
      : []),
  ];
  function limpiarFiltros() {
    setFiltros(FILTROS_INICIALES);
  }

  function setFiltro<K extends keyof FiltrosFacturacion>(k: K, v: FiltrosFacturacion[K]) {
    setFiltros((f) => ({ ...f, [k]: v }));
  }

  const emisorasActivas = emisoras.filter((e) => !e.archived);
  /** Las que se pueden elegir para una factura nueva, más la que esta ya tiene aunque se haya archivado. */
  const opcionesDeEmisora = (actualId: string | null) =>
    emisoras.filter((e) => !e.archived || e.id === actualId);
  const emisoraDeId = (id: string | null): EmisoraDeFila | null => {
    const e = id ? emisoras.find((x) => x.id === id) : undefined;
    return e ? { id: e.id, nombre: e.legalName, pais: e.country, archivada: e.archived } : null;
  };
  /** El nombre con su país: dos emisoras pueden llamarse parecido en países distintos. */
  const rotuloDeEmisora = (e: Emisora) => `${e.legalName} (${PAIS_DE_EMISORA[e.country]})${e.archived ? " · archivada" : ""}`;
  const sinEmisorasConfiguradas = emisorasActivas.length === 0;

  function selectorDeEmisora(opts: {
    id: string;
    etiqueta: string;
    actualId: string | null;
    elegidaId: string;
    onChange: (v: string) => void;
  }) {
    return (
      <Select
        className="h-8 w-44"
        id={opts.id}
        aria-label={opts.etiqueta}
        value={opts.elegidaId}
        onChange={(e) => opts.onChange(e.target.value)}
      >
        <option value="">Elegí la empresa emisora</option>
        {opcionesDeEmisora(opts.actualId).map((e) => (
          <option key={e.id} value={e.id}>
            {rotuloDeEmisora(e)}
          </option>
        ))}
      </Select>
    );
  }

  /** ¿Esta venta se puede cobrar al registrar la factura? Hace falta el permiso, un saldo y no ser parte de una venta de empresa. */
  const admiteCobroDeContado = (f: FilaFacturacion) =>
    estado === "pendientes" &&
    puedeRegistrarCobro &&
    !f.venta &&
    f.amount !== null &&
    f.amount > 0 &&
    (f.cobro.saldo ?? 0) > 0;
  const formaDePago = (f: FilaFacturacion): "credito" | "contado" =>
    formasDePago[f.enrollmentId] ?? (f.empresa?.condicion?.toLowerCase().startsWith("contado") ? "contado" : "credito");

  async function guardar(fila: FilaFacturacion, cobro: CobroDeContado | null = null) {
    const numero = normalizarNumero(borradores[fila.enrollmentId] ?? fila.invoiceNumber ?? "");
    const emisoraId = numero === null ? "" : (emisorasElegidas[fila.enrollmentId] ?? fila.emisora?.id ?? "");
    const fecha = numero === null ? "" : (fechasElegidas[fila.enrollmentId] ?? fila.fechaFactura ?? "");
    if (numero === fila.invoiceNumber && emisoraId === (fila.emisora?.id ?? "") && fecha === (fila.fechaFactura ?? "")) return;
    if (estado === "pendientes" && numero === null) return;
    // Con número, la emisora y la fecha son obligatorias (el servidor también lo exige).
    if (numero !== null && !emisoraId) {
      notify.error("Elegí qué empresa emitió la factura.");
      return;
    }
    if (numero !== null && !fecha) {
      notify.error("Indicá la fecha de la factura.");
      return;
    }

    // Optimista: en Pendientes, una fila con número se va; en Facturadas, una
    // fila a la que se le borra el número vuelve a Pendientes (se va de acá).
    const anterior = filas;
    const sale = (estado === "pendientes") === (numero !== null);
    setFilas((fs) =>
      sale
        ? fs.filter((f) => f.enrollmentId !== fila.enrollmentId)
        : fs.map((f) =>
            f.enrollmentId === fila.enrollmentId
              ? { ...f, invoiceNumber: numero, emisora: emisoraDeId(emisoraId || null), fechaFactura: fecha || null }
              : f
          )
    );
    setGuardando((g) => ({ ...g, [fila.enrollmentId]: true }));

    const res = await fetch(`/api/enrollments/${fila.enrollmentId}/invoice`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        invoiceNumber: numero,
        issuingCompanyId: emisoraId || null,
        invoiceDate: fecha || null,
        ...(cobro ? { cobro } : {}),
      }),
    }).catch(() => null);
    setGuardando((g) => ({ ...g, [fila.enrollmentId]: false }));

    if (!res?.ok) {
      setFilas(anterior);
      notify.error(await mensajeDeError(res, "No se pudo guardar el número de factura. La venta quedó como estaba."));
      return;
    }
    setCobrando(null);
    const data = (await res.json()) as { aviso: string | null; avisoDeCobro?: string | null };
    if (data.avisoDeCobro) notify.warning(data.avisoDeCobro);
    setBorradores((b) => {
      const { [fila.enrollmentId]: _, ...resto } = b;
      return resto;
    });
    setEmisorasElegidas((b) => {
      const { [fila.enrollmentId]: _, ...resto } = b;
      return resto;
    });
    setFechasElegidas((b) => {
      const { [fila.enrollmentId]: _, ...resto } = b;
      return resto;
    });
    if (data.aviso) notify.warning(data.aviso);
    else if (numero === null) notify.success(`Se borró la factura de ${fila.alumno}: vuelve a Pendientes.`);
    else notify.success(cobro ? `Factura ${numero} y cobro registrados para ${fila.alumno}.` : `Factura ${numero} anotada para ${fila.alumno}.`);
  }

  /** Una sola factura para todos los alumnos de una empresa en el grupo. */
  async function guardarDeEmpresa(b: Extract<BloqueDeFacturacion, { tipo: "empresa" }>) {
    const numero = normalizarNumero(borradoresDeEmpresa[b.clave] ?? facturaComun(b.filas) ?? "");
    if (estado === "pendientes" && numero === null) return;
    const emisoraId = numero === null ? "" : (emisorasElegidas[b.clave] ?? emisoraComun(b.filas) ?? "");
    if (numero !== null && !emisoraId) {
      notify.error("Elegí qué empresa emitió la factura.");
      return;
    }
    const fecha = numero === null ? "" : (fechasElegidas[b.clave] ?? fechaComun(b.filas) ?? "");
    if (numero !== null && !fecha) {
      notify.error("Indicá la fecha de la factura.");
      return;
    }
    const ids = b.filas.map((f) => f.enrollmentId);
    const anterior = filas;
    const sale = (estado === "pendientes") === (numero !== null);
    setFilas((fs) =>
      sale
        ? fs.filter((f) => !ids.includes(f.enrollmentId))
        : fs.map((f) =>
            ids.includes(f.enrollmentId)
              ? { ...f, invoiceNumber: numero, emisora: emisoraDeId(emisoraId || null), fechaFactura: fecha || null }
              : f
          )
    );
    setGuardando((g) => ({ ...g, [b.clave]: true }));
    const res = await fetch("/api/facturacion/empresa", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        enrollmentIds: ids,
        invoiceNumber: numero,
        issuingCompanyId: emisoraId || null,
        invoiceDate: fecha || null,
      }),
    }).catch(() => null);
    setGuardando((g) => ({ ...g, [b.clave]: false }));
    if (!res?.ok) {
      setFilas(anterior);
      notify.error(await mensajeDeError(res, "No se pudo guardar la factura de la empresa. Las ventas quedaron como estaban."));
      return;
    }
    const data = (await res.json()) as { avisos: string[] };
    setBorradoresDeEmpresa((d) => {
      const { [b.clave]: _, ...resto } = d;
      return resto;
    });
    setEmisorasElegidas((d) => {
      const { [b.clave]: _, ...resto } = d;
      return resto;
    });
    setFechasElegidas((d) => {
      const { [b.clave]: _, ...resto } = d;
      return resto;
    });
    for (const aviso of data.avisos) notify.warning(aviso);
    if (numero === null) notify.success(`Se borró la factura de ${b.empresa.razonSocial}: vuelve a Pendientes.`);
    else notify.success(`Factura ${numero} anotada para ${ids.length} alumnos de ${b.empresa.razonSocial}.`);
  }

  function exportar() {
    const csv = facturacionCsv(visibles);
    // BOM: Excel abre el UTF-8 con tildes sin preguntar.
    const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `facturacion-${estado}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }


  /** Prints exactly what the table shows now (tab + filters applied). */
  function imprimir() {
    imprimirListado(
      listadoDeFacturacion(
        visibles,
        estado,
        filtrosActivos.map((f) => f.etiqueta),
        new Date().toLocaleString("es-UY")
      )
    );
  }

  /** Cobro de la venta: cuánto va pagado y cómo viene el plan (de las cuotas y pagos de Cobranza). */
  function celdaDeCobro(f: FilaFacturacion, ventaEnBloque: boolean) {
    // Venta de empresa: el cobro es de la venta, no de cada persona. Dentro de su
    // bloque se gestiona en el encabezado; suelta (otros alumnos filtrados), se
    // aclara de quién es.
    if (f.venta && !f.venta.esTitular) {
      return (
        <span className="text-xs text-muted-foreground">
          Incluido en la venta de la empresa
          {!ventaEnBloque && (
            <span className="block tabular-nums">
              Cobrado {dinero(f.venta.cobro.pagado, f.venta.currency)}
              {f.venta.amount !== null && <> de {dinero(f.venta.amount, f.venta.currency)}</>}
            </span>
          )}
        </span>
      );
    }
    if (f.venta?.esTitular && ventaEnBloque) {
      return <span className="text-xs text-muted-foreground">Titular de la venta de la empresa</span>;
    }
    const c: ResumenDeCobro = f.cobro;
    const abierta = abiertas.has(f.enrollmentId);
    return (
      <div className="space-y-1 text-xs">
        {c.estado === "sin_plan" && c.pagado === 0 ? (
          <span className="text-muted-foreground">Sin pagos ni plan</span>
        ) : (
          <>
            <span className="block tabular-nums">
              {dinero(c.pagado, f.currency)}
              {f.amount !== null && <span className="text-muted-foreground"> de {dinero(f.amount, f.currency)}</span>}
            </span>
            <span className="flex flex-wrap items-center gap-1">
              {c.estado === "pagada" ? (
                <Badge variant="success">Pagada</Badge>
              ) : c.estado === "vencida" ? (
                <Badge variant="destructive">
                  {c.cuotasVencidas} {c.cuotasVencidas === 1 ? "cuota vencida" : "cuotas vencidas"}
                </Badge>
              ) : c.estado === "al_dia" ? (
                <Badge variant="secondary">Al día</Badge>
              ) : (
                <Badge variant="secondary">Sin plan</Badge>
              )}
              {c.cuotas > 0 && (
                <span className="text-muted-foreground">
                  {c.cuotasPagadas}/{c.cuotas} cuotas
                </span>
              )}
            </span>
          </>
        )}
        <button
          type="button"
          className="inline-flex items-center gap-0.5 text-muted-foreground underline hover:text-foreground"
          aria-expanded={abierta}
          onClick={() => alternar(f.enrollmentId)}
        >
          {abierta ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          Seguimiento de pagos
        </button>
      </div>
    );
  }

  /** El día en que se emitió la factura: «Sin fecha» si es anterior a la columna; «—» si todavía no hay factura. */
  function celdaDeFecha(f: FilaFacturacion) {
    if (f.invoiceNumber === null) return <span className="text-muted-foreground">—</span>;
    if (!f.fechaFactura) return <span className="text-warning">Sin fecha</span>;
    return <span className="whitespace-nowrap">{dia(f.fechaFactura)}</span>;
  }

  /** El texto del botón de una factura ya cargada según lo que le falte. */
  const etiquetaDeCorreccion = (sinEmisora: boolean, sinFecha: boolean, todos: boolean) => {
    const faltan = sinEmisora && sinFecha ? "empresa y fecha" : sinEmisora ? "empresa" : sinFecha ? "fecha" : null;
    return faltan ? (todos ? "Asignar a todos" : `Asignar ${faltan}`) : todos ? "Corregir a todos" : "Corregir";
  };

  /** La emisora de la factura: «Sin asignar» si la factura es anterior a la lista; «—» si todavía no hay factura. */
  function celdaDeEmisora(f: FilaFacturacion) {
    if (f.invoiceNumber === null) return <span className="text-muted-foreground">—</span>;
    if (!f.emisora) return <span className="text-warning">{SIN_ASIGNAR}</span>;
    return (
      <>
        <span className="block text-sm">
          <Resaltado texto={f.emisora.nombre} busqueda={busqueda} />
        </span>
        <span className="block text-muted-foreground">
          {PAIS_DE_EMISORA[f.emisora.pais]}
          {f.emisora.archivada && " · archivada"}
        </span>
      </>
    );
  }

  /** Una venta; `enGrupo` = va debajo del encabezado de su empresa, que lleva la factura única. */
  function renderVenta(f: FilaFacturacion, enGrupo: boolean, ventaEnBloque = false) {
    const borrador = borradores[f.enrollmentId] ?? f.invoiceNumber ?? "";
    const emisoraElegida = emisorasElegidas[f.enrollmentId] ?? f.emisora?.id ?? "";
    const fechaElegida = fechasElegidas[f.enrollmentId] ?? f.fechaFactura ?? "";
    return (
      <>
      <TableRow key={f.enrollmentId} className="hover:bg-subtle">
                            <TableCell className="w-10 px-2 text-center">
                              {f.empresa ? (
                                <span
                                  className="inline-flex text-primary"
                                  title={`Factura a la empresa ${f.empresa.razonSocial}`}
                                  role="img"
                                  aria-label={`Factura a la empresa ${f.empresa.razonSocial}`}
                                >
                                  <Building2 className="h-4 w-4" aria-hidden />
                                </span>
                              ) : (
                                <span
                                  className="inline-flex text-muted-foreground"
                                  title="Factura a nombre del alumno"
                                  role="img"
                                  aria-label="Factura a nombre del alumno"
                                >
                                  <User className="h-4 w-4" aria-hidden />
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="font-medium">
                              <Link href={`/contacts/${f.contactId}`} className="hover:underline">
                                <Resaltado texto={f.alumno} busqueda={busqueda} />
                              </Link>
                              {f.cedula && (
                                <span className="block text-xs font-normal tabular-nums text-muted-foreground">
                                  CI <Resaltado texto={f.cedula} busqueda={busqueda} />
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              <span>
                                <Resaltado texto={f.curso} busqueda={busqueda} />
                              </span>
                              {f.cohorte && (
                                <span className="block text-xs text-muted-foreground">
                                  <Resaltado texto={f.cohorte} busqueda={busqueda} />
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">{dia(f.inicio)}</TableCell>
                            <TableCell className="whitespace-nowrap">
                              {f.confirmada ? (
                                <Badge variant="success">Confirmado</Badge>
                              ) : (
                                <Badge variant="secondary">Sin confirmar</Badge>
                              )}
                            </TableCell>
                            <TableCell>
                              {f.vendedor ? (
                                <Resaltado texto={f.vendedor} busqueda={busqueda} />
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right tabular-nums">
                              {f.venta && !f.venta.esTitular ? (
                                <span className="text-muted-foreground">En la venta</span>
                              ) : f.amount === null ? (
                                <span className="text-muted-foreground">Sin monto</span>
                              ) : (
                                dinero(f.amount, f.currency)
                              )}
                            </TableCell>
                            <TableCell className="text-xs">
                              {f.empresa ? (
                                <>
                                  <span className="block text-sm">
                                    <Resaltado texto={f.empresa.razonSocial} busqueda={busqueda} />
                                  </span>
                                  {f.empresa.rut && (
                                    <span className="block text-muted-foreground">
                                      RUT <Resaltado texto={f.empresa.rut} busqueda={busqueda} />
                                    </span>
                                  )}
                                  {f.empresa.billingEmail && (
                                    <span className="block text-muted-foreground">{f.empresa.billingEmail}</span>
                                  )}
                                  {f.empresa.condicion && (
                                    <span className="block text-muted-foreground">{f.empresa.condicion}</span>
                                  )}
                                </>
                              ) : (
                                <span className="text-muted-foreground">Particular</span>
                              )}
                            </TableCell>
                            <TableCell>{celdaDeCobro(f, ventaEnBloque)}</TableCell>
                            <TableCell className="text-center">
                              <NotasPopover notas={f.notas ?? []} />
                            </TableCell>
                            <TableCell className="text-xs">{celdaDeFecha(f)}</TableCell>
                            <TableCell className="text-xs">{celdaDeEmisora(f)}</TableCell>
                            <TableCell>
                              {enGrupo ? (
                                (f.invoiceNumber ?? <span className="text-muted-foreground">—</span>)
                              ) : puedeFacturar ? (
                                <form
                                  className="flex items-center gap-1.5"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    // Contado: antes de anotar la factura se pregunta cómo se pagó.
                                    const numero = normalizarNumero(borrador);
                                    if (numero !== null && admiteCobroDeContado(f) && formaDePago(f) === "contado") {
                                      setCobrando({ fila: f, numero });
                                      return;
                                    }
                                    void guardar(f);
                                  }}
                                >
                                  {selectorDeEmisora({
                                    id: `emisora-${f.enrollmentId}`,
                                    etiqueta: `Empresa emisora de la factura de ${f.alumno}`,
                                    actualId: f.emisora?.id ?? null,
                                    elegidaId: emisoraElegida,
                                    onChange: (v) => setEmisorasElegidas((m) => ({ ...m, [f.enrollmentId]: v })),
                                  })}
                                  <Input
                                    type="date"
                                    className="h-8 w-36"
                                    aria-label={`Fecha de la factura de ${f.alumno}`}
                                    value={fechaElegida}
                                    onChange={(e) => setFechasElegidas((m) => ({ ...m, [f.enrollmentId]: e.target.value }))}
                                  />
                                  <Input
                                    className="h-8 w-32"
                                    maxLength={MAX_NUMERO}
                                    placeholder="N.º de factura"
                                    aria-label={`Número de factura de ${f.alumno}`}
                                    value={borrador}
                                    onChange={(e) =>
                                      setBorradores((b) => ({ ...b, [f.enrollmentId]: e.target.value }))
                                    }
                                  />
                                  {admiteCobroDeContado(f) && (
                                    <Select
                                      className="h-8 w-28"
                                      aria-label={`Forma de pago de la factura de ${f.alumno}`}
                                      value={formaDePago(f)}
                                      onChange={(e) =>
                                        setFormasDePago((m) => ({
                                          ...m,
                                          [f.enrollmentId]: e.target.value as "credito" | "contado",
                                        }))
                                      }
                                    >
                                      <option value="credito">Crédito</option>
                                      <option value="contado">Contado</option>
                                    </Select>
                                  )}
                                  <Button
                                    type="submit"
                                    size="sm"
                                    variant="outline"
                                    disabled={
                                      guardando[f.enrollmentId] ||
                                      (estado === "pendientes" && normalizarNumero(borrador) === null) ||
                                      (normalizarNumero(borrador) === f.invoiceNumber &&
                                        (normalizarNumero(borrador) === null ||
                                          (emisoraElegida === (f.emisora?.id ?? "") && fechaElegida === (f.fechaFactura ?? "")))) ||
                                      (normalizarNumero(borrador) !== null && (!emisoraElegida || !fechaElegida))
                                    }
                                  >
                                    {estado === "pendientes"
                                      ? admiteCobroDeContado(f) && formaDePago(f) === "contado"
                                        ? "Registrar factura y cobro"
                                        : "Registrar factura"
                                      : normalizarNumero(borrador) === f.invoiceNumber
                                        ? etiquetaDeCorreccion(!f.emisora, !f.fechaFactura, false)
                                        : "Corregir"}
                                  </Button>
                                </form>
                              ) : (
                                (f.invoiceNumber ?? <span className="text-muted-foreground">—</span>)
                              )}
                            </TableCell>
                          </TableRow>
        {abiertas.has(f.enrollmentId) && !ventaEnBloque && (
          <TableRow className="hover:bg-transparent">
            <TableCell colSpan={COLUMNAS} className="bg-subtle">
              <BillingPanel
                enrollmentId={f.enrollmentId}
                currency={f.currency}
                puedeRegistrar={puedeRegistrarCobro}
                puedeCorregir={puedeCorregirCobro}
                puedeCorregirMedio={puedeCorregirMedio}
                puedeAnotarRecibo={puedeFacturar}
                onChanged={refrescarCobro}
              />
              <div className="mt-3">
                <BillingNotes enrollmentId={f.enrollmentId} puedeEscribir={puedeNotas} onChanged={refrescarCobro} />
              </div>
              <div className="mt-3">
                <CreditNotes
                  enrollmentId={f.enrollmentId}
                  tieneFactura={(f.invoiceNumber ?? "").trim() !== ""}
                  puedeEmitir={puedeFacturar}
                  onChanged={refrescarCobro}
                />
              </div>
            </TableCell>
          </TableRow>
        )}
      </>
    );
  }

  /** El encabezado de una empresa con varios alumnos en el mismo grupo: UNA factura para todos. */
  function renderEncabezadoDeEmpresa(b: Extract<BloqueDeFacturacion, { tipo: "empresa" }>) {
    const comun = facturaComun(b.filas);
    const borrador = borradoresDeEmpresa[b.clave] ?? comun ?? "";
    const emisoraDelBloque = emisoraComun(b.filas);
    const emisoraElegida = emisorasElegidas[b.clave] ?? emisoraDelBloque ?? "";
    const fechaDelBloque = fechaComun(b.filas);
    const fechaElegida = fechasElegidas[b.clave] ?? fechaDelBloque ?? "";
    const monedas = new Set(b.filas.map((f) => f.currency));
    const unaMoneda = monedas.size === 1 ? [...monedas][0]! : null;
    const pactado = b.filas.reduce((s, f) => s + (f.amount ?? 0), 0);
    const pagado = b.filas.reduce((s, f) => s + f.cobro.pagado, 0);
    const distintos = new Set(b.filas.map((f) => f.invoiceNumber)).size > 1;
    const alumnosVisibles = alumnosDelBloqueVisibles(b.clave, gruposAbiertos, busqueda);
    return (
      <TableRow className="bg-subtle hover:bg-subtle">
        <TableCell className="w-10 px-2 text-center align-top">
          <span
            className="inline-flex text-primary"
            title={`Factura a la empresa ${b.empresa.razonSocial}`}
            role="img"
            aria-label={`Factura a la empresa ${b.empresa.razonSocial}`}
          >
            <Building2 className="h-4 w-4" aria-hidden />
          </span>
        </TableCell>
        <TableCell colSpan={COLUMNAS - 2} className="text-sm">
          <span className="font-medium">
            <Resaltado texto={b.empresa.razonSocial} busqueda={busqueda} />
          </span>
          {b.venta && (
            <span className="ml-1 inline-block align-middle">
              <NotasPopover notas={b.filas[0]?.notas ?? []} />
            </span>
          )}
          <span className="text-muted-foreground">
            {" "}
            ·{" "}
            <button
              type="button"
              className="inline-flex items-center gap-0.5 underline hover:text-foreground"
              aria-expanded={alumnosVisibles}
              onClick={() => alternarGrupo(b.clave)}
            >
              {alumnosVisibles ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              {b.filas.length} alumnos en este grupo
            </button>
            {b.venta ? (
              <>
                {" "}
                · venta única{b.venta.amount !== null && <> {dinero(b.venta.amount, b.venta.currency)}</>} · cobrado{" "}
                {dinero(b.venta.cobro.pagado, b.venta.currency)}
                {b.venta.cobro.saldo !== null && <> · saldo {dinero(b.venta.cobro.saldo, b.venta.currency)}</>}
              </>
            ) : (
              unaMoneda && (
                <>
                  {" "}
                  · pactado {dinero(pactado, unaMoneda)} · cobrado {dinero(pagado, unaMoneda)}
                </>
              )
            )}
          </span>
          {b.venta ? (
            <span className="mt-1 flex flex-wrap items-center gap-2 text-xs">
              {b.venta.cobro.estado === "pagada" ? (
                <Badge variant="success">Pagada</Badge>
              ) : b.venta.cobro.estado === "vencida" ? (
                <Badge variant="destructive">
                  {b.venta.cobro.cuotasVencidas} {b.venta.cobro.cuotasVencidas === 1 ? "cuota vencida" : "cuotas vencidas"}
                </Badge>
              ) : b.venta.cobro.estado === "al_dia" ? (
                <Badge variant="secondary">Al día</Badge>
              ) : (
                <Badge variant="secondary">Sin plan</Badge>
              )}
              {b.venta.cobro.cuotas > 0 && (
                <span className="text-muted-foreground">
                  {b.venta.cobro.cuotasPagadas}/{b.venta.cobro.cuotas} cuotas
                </span>
              )}
              <button
                type="button"
                className="inline-flex items-center gap-0.5 text-muted-foreground underline hover:text-foreground"
                aria-expanded={abiertas.has(b.venta.titularId)}
                onClick={() => alternar(b.venta!.titularId)}
              >
                {abiertas.has(b.venta.titularId) ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                Seguimiento de pagos de la empresa
              </button>
            </span>
          ) : (
            puedeRegistrarCobro && (
              <span className="mt-1 block text-xs">
                <button
                  type="button"
                  className="underline text-muted-foreground hover:text-foreground"
                  onClick={() => setPasando(b)}
                >
                  Pasar a una sola venta
                </button>
                <span className="text-muted-foreground"> · el total, las cuotas y los pagos se gestionan una vez, no por persona</span>
              </span>
            )
          )}
          {distintos && (
            <span className="block text-xs text-warning">
              Tienen números de factura distintos: anotar uno acá los unifica.
            </span>
          )}
          {!distintos && comun !== null && (emisoraDelBloque === null || fechaDelBloque === null) && (
            <span className="block text-xs text-warning">
              A la factura le falta la empresa emisora o la fecha: completalas y tocá «Asignar a todos».
            </span>
          )}
        </TableCell>
        <TableCell>
          {puedeFacturar ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void guardarDeEmpresa(b);
              }}
            >
              {selectorDeEmisora({
                id: `emisora-${b.clave}`,
                etiqueta: `Empresa emisora de la factura de ${b.empresa.razonSocial}`,
                actualId: emisoraDelBloque,
                elegidaId: emisoraElegida,
                onChange: (v) => setEmisorasElegidas((m) => ({ ...m, [b.clave]: v })),
              })}
              <Input
                type="date"
                className="h-8 w-36"
                aria-label={`Fecha de la factura de ${b.empresa.razonSocial}`}
                value={fechaElegida}
                onChange={(e) => setFechasElegidas((m) => ({ ...m, [b.clave]: e.target.value }))}
              />
              <Input
                className="h-8 w-32"
                maxLength={MAX_NUMERO}
                placeholder="N.º de factura"
                aria-label={`Número de factura de ${b.empresa.razonSocial}`}
                value={borrador}
                onChange={(e) => setBorradoresDeEmpresa((d) => ({ ...d, [b.clave]: e.target.value }))}
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={
                  guardando[b.clave] ||
                  (estado === "pendientes" && normalizarNumero(borrador) === null) ||
                  (normalizarNumero(borrador) === comun &&
                    (normalizarNumero(borrador) === null ||
                      (emisoraElegida === (emisoraDelBloque ?? "") && fechaElegida === (fechaDelBloque ?? "")))) ||
                  (normalizarNumero(borrador) !== null && (!emisoraElegida || !fechaElegida))
                }
              >
                {estado === "pendientes"
                  ? "Registrar a todos"
                  : normalizarNumero(borrador) === comun
                    ? etiquetaDeCorreccion(emisoraDelBloque === null, fechaDelBloque === null, true)
                    : "Corregir a todos"}
              </Button>
            </form>
          ) : (
            (comun ?? <span className="text-muted-foreground">—</span>)
          )}
        </TableCell>
      </TableRow>
    );
  }

  return (
    <div className="space-y-5 p-6">
      {cobrando && (
        <CobroContadoDialog
          alumno={cobrando.fila.alumno}
          numeroDeFactura={cobrando.numero}
          saldo={cobrando.fila.cobro.saldo ?? 0}
          currency={cobrando.fila.currency}
          fechaInicial={fechasElegidas[cobrando.fila.enrollmentId] ?? new Date().toISOString().slice(0, 10)}
          guardando={guardando[cobrando.fila.enrollmentId] === true}
          onCancel={() => setCobrando(null)}
          onConfirm={(cobro) => void guardar(cobrando.fila, cobro)}
        />
      )}
      {pasando && (
        <PasarAVentaUnica
          bloque={pasando}
          onClose={() => setPasando(null)}
          onHecho={() => {
            setPasando(null);
            void cargar(true);
          }}
        />
      )}
      <header className="space-y-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Receipt className="h-5 w-5" />
            Facturación
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Las ventas que todavía no tienen número de factura. Es la misma lista que
            Administración recibe por correo 7 y 2 días antes del inicio de cada grupo
            confirmado.
            {puedeFacturar
              ? " Anotá el número y la venta sale de la lista."
              : " Para anotar números hace falta el permiso de registrar facturas."}
          </p>
        </div>

        {sinEmisorasConfiguradas && (
          <p className="rounded-md border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning" role="status">
            Todavía no hay empresas emisoras cargadas, y toda factura con número lleva la empresa que la emitió.
            {puedeConfigurarEmisoras ? (
              <>
                {" "}
                Cargalas en <Link href="/settings/empresas-emisoras" className="font-medium underline">Ajustes → Nuestras empresas</Link>.
              </>
            ) : (
              " Pedile a quien administra la instancia que las cargue en Ajustes → Nuestras empresas."
            )}
          </p>
        )}

        {/* 2026-10-30 — Las pestañas siguen en la URL (`?tab=`); se ven como control segmentado. */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmentado<EstadoFacturacion>
            etiqueta="Ventas"
            opciones={[
              { clave: "pendientes", etiqueta: "Pendientes" },
              { clave: "facturadas", etiqueta: "Facturadas" },
            ]}
            encendida={(k) => estado === k}
            onElegir={setEstado}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={visibles.length === 0} onClick={imprimir}>
              <Printer className="mr-1.5 h-4 w-4" />
              Imprimir
            </Button>
            <Button variant="outline" size="sm" disabled={visibles.length === 0} onClick={exportar}>
              <Download className="mr-1.5 h-4 w-4" />
              Exportar CSV
            </Button>
          </div>
        </div>

        <TarjetaDeFiltros
          pie={
            <ResumenDeFiltros
              mostrando={visibles.length}
              total={filas.length}
              sustantivo={{ uno: "venta", varios: "ventas" }}
              activos={filtrosActivos}
              onLimpiar={limpiarFiltros}
            />
          }
        >
          <Buscador
            value={filtros.busqueda ?? ""}
            onChange={(v) => setFiltro("busqueda", v)}
            placeholder="Buscar por alumno, curso, vendedor, empresa o factura…"
          />
          <Desplegable etiqueta="Grupo" valor={nombreDeGrupo ?? "Todos"} activo={filtros.cohortId !== null}>
            {(cerrar) => (
              <>
                <OpcionUnica
                  elegida={filtros.cohortId === null}
                  cantidad={contadores.todosLosGrupos}
                  onElegir={() => {
                    setFiltro("cohortId", null);
                    cerrar();
                  }}
                >
                  Todos los grupos
                </OpcionUnica>
                {cohortes.map(([id, nombre]) => (
                  <OpcionUnica
                    key={id}
                    elegida={filtros.cohortId === id}
                    cantidad={contadores.grupos.get(id) ?? 0}
                    onElegir={() => {
                      setFiltro("cohortId", id);
                      cerrar();
                    }}
                  >
                    {nombre}
                  </OpcionUnica>
                ))}
              </>
            )}
          </Desplegable>
          <Desplegable
            etiqueta="Empresa"
            valor={ETIQUETA_DE_EMPRESA[filtros.empresa]}
            activo={filtros.empresa !== "todas"}
          >
            {(cerrar) => (
              <>
                {(["todas", "con", "sin"] as const).map((k) => (
                  <OpcionUnica
                    key={k}
                    elegida={filtros.empresa === k}
                    cantidad={contadores.empresa[k]}
                    onElegir={() => {
                      setFiltro("empresa", k);
                      cerrar();
                    }}
                  >
                    {OPCION_DE_EMPRESA[k]}
                  </OpcionUnica>
                ))}
              </>
            )}
          </Desplegable>
          {estado === "facturadas" && emisoras.length > 0 && (
            <Desplegable
              etiqueta="Emisora"
              valor={!filtros.emisora || filtros.emisora === "todas" ? "Todas" : etiquetaDeFiltroDeEmisora(filtros.emisora)}
              activo={!!filtros.emisora && filtros.emisora !== "todas"}
            >
              {(cerrar) => (
                <>
                  <OpcionUnica
                    elegida={!filtros.emisora || filtros.emisora === "todas"}
                    cantidad={contadores.todasLasEmisoras}
                    onElegir={() => {
                      setFiltro("emisora", "todas");
                      cerrar();
                    }}
                  >
                    Todas las emisoras
                  </OpcionUnica>
                  {emisoras.map((e) => (
                    <OpcionUnica
                      key={e.id}
                      elegida={filtros.emisora === e.id}
                      cantidad={contadores.emisoras.get(e.id) ?? 0}
                      onElegir={() => {
                        setFiltro("emisora", e.id);
                        cerrar();
                      }}
                    >
                      {rotuloDeEmisora(e)}
                    </OpcionUnica>
                  ))}
                  <OpcionUnica
                    elegida={filtros.emisora === "sin"}
                    cantidad={contadores.emisoras.get("sin") ?? 0}
                    onElegir={() => {
                      setFiltro("emisora", "sin");
                      cerrar();
                    }}
                  >
                    {SIN_ASIGNAR}
                  </OpcionUnica>
                </>
              )}
            </Desplegable>
          )}
          <Desplegable
            etiqueta="Grupos"
            valor={filtros.soloConfirmadas ? "Solo confirmados" : "Todos"}
            activo={filtros.soloConfirmadas}
          >
            {(cerrar) => (
              <>
                <OpcionUnica
                  elegida={!filtros.soloConfirmadas}
                  cantidad={contadores.confirmacion.todas}
                  onElegir={() => {
                    setFiltro("soloConfirmadas", false);
                    cerrar();
                  }}
                >
                  Confirmados y sin confirmar
                </OpcionUnica>
                <OpcionUnica
                  elegida={filtros.soloConfirmadas}
                  cantidad={contadores.confirmacion.soloConfirmadas}
                  onElegir={() => {
                    setFiltro("soloConfirmadas", true);
                    cerrar();
                  }}
                >
                  Solo grupos confirmados
                </OpcionUnica>
              </>
            )}
          </Desplegable>
          {estado === "facturadas" && (
            <RangoDeFechas
              etiqueta="Factura desde"
              desde={filtros.facturaDesde ?? ""}
              hasta={filtros.facturaHasta ?? ""}
              onDesde={(v) => setFiltro("facturaDesde", v || null)}
              onHasta={(v) => setFiltro("facturaHasta", v || null)}
            />
          )}
          <RangoDeFechas
            etiqueta="Inicio desde"
            desde={filtros.desde ?? ""}
            hasta={filtros.hasta ?? ""}
            onDesde={(v) => setFiltro("desde", v || null)}
            onHasta={(v) => setFiltro("hasta", v || null)}
          />
        </TarjetaDeFiltros>
      </header>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {cargando ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : filas.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-sm text-muted-foreground">
          {estado === "pendientes" ? "No hay ventas pendientes de facturar." : "Todavía no hay ventas facturadas."}
        </p>
      ) : visibles.length === 0 ? (
        <SinCoincidencias mensaje="Ninguna venta coincide con la búsqueda y los filtros." onLimpiar={limpiarFiltros} />
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border bg-card">
            <Table conScroll>
              <TableHeader fijo>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-10 px-2 text-center">
                    <span className="sr-only">Facturada a</span>
                    <span aria-hidden title="Facturada a una empresa o a un alumno">
                      Tipo
                    </span>
                  </TableHead>
                  <TableHead>Alumno</TableHead>
                  <TableHead>Curso y grupo</TableHead>
                  <TableHead>Inicio</TableHead>
                  <TableHead>Confirmación</TableHead>
                  <TableHead>Vendedor</TableHead>
                  <TableHead className="text-right">Monto</TableHead>
                  <TableHead>Empresa</TableHead>
                  <TableHead>Cobro</TableHead>
                  <TableHead className="text-center">Notas</TableHead>
                  <TableHead>Fecha de factura</TableHead>
                  <TableHead>Empresa emisora</TableHead>
                  <TableHead>Factura</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bloques.map((b) =>
                  b.tipo === "fila" ? (
                    <Fragment key={b.fila.enrollmentId}>{renderVenta(b.fila, false)}</Fragment>
                  ) : (
                    <Fragment key={b.clave}>
                      {renderEncabezadoDeEmpresa(b)}
                      {b.venta && abiertas.has(b.venta.titularId) && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={COLUMNAS} className="bg-subtle">
                            <BillingPanel
                              enrollmentId={b.venta.titularId}
                              currency={b.venta.currency}
                              puedeRegistrar={puedeRegistrarCobro}
                              puedeCorregir={puedeCorregirCobro}
                puedeCorregirMedio={puedeCorregirMedio}
                              puedeAnotarRecibo={puedeFacturar}
                              onChanged={refrescarCobro}
                            />
                            <div className="mt-3">
                              <BillingNotes enrollmentId={b.venta.titularId} puedeEscribir={puedeNotas} onChanged={refrescarCobro} />
                            </div>
                            <div className="mt-3">
                              <CreditNotes
                                enrollmentId={b.venta.titularId}
                                tieneFactura={b.filas.some((x) => x.enrollmentId === b.venta!.titularId && (x.invoiceNumber ?? "").trim() !== "")}
                                puedeEmitir={puedeFacturar}
                                onChanged={refrescarCobro}
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                      {alumnosDelBloqueVisibles(b.clave, gruposAbiertos, busqueda) &&
                        b.filas.map((f) => (
                          <Fragment key={f.enrollmentId}>{renderVenta(f, true, b.venta !== null)}</Fragment>
                        ))}
                    </Fragment>
                  )
                )}
              </TableBody>
            </Table>
          </div>

          <footer className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
            <span className="text-muted-foreground">
              {visibles.length} {visibles.length === 1 ? "venta" : "ventas"}
            </span>
            {totales.totales.map((t) => (
              <span key={t.currency} className="tabular-nums">
                Total {t.currency}: <strong>{dinero(t.total, t.currency)}</strong>
                <span className="text-muted-foreground"> ({t.cantidad})</span>
              </span>
            ))}
            {totales.sinMonto > 0 && (
              <span className="text-muted-foreground">
                {totales.sinMonto} sin monto pactado
              </span>
            )}
          </footer>
          {estado === "facturadas" && totalesDeEmisora.length > 0 && (
            <div className="space-y-1 text-sm" aria-label="Total facturado por empresa emisora y moneda">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Facturado por empresa emisora
              </p>
              <ul className="flex flex-wrap gap-x-6 gap-y-1">
                {totalesDeEmisora.map((t) => (
                  <li key={`${t.emisoraId ?? "sin"}-${t.currency}`} className="tabular-nums">
                    {t.emisora} · {t.currency}: <strong>{dinero(t.total, t.currency)}</strong>
                    <span className="text-muted-foreground"> ({t.cantidad})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {estado === "facturadas" && puedeFacturar && (
            <p className="text-xs text-muted-foreground">
              Para borrar un número cargado por error, vaciá el campo y tocá «Corregir»: la venta vuelve a
              Pendientes.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * 2026-11-06 — Pasa a los alumnos de una empresa en un grupo a UNA venta: un
 * total, y desde ahí las cuotas y los pagos se gestionan una vez. Solo se puede
 * si ninguno tiene cuotas ni pagos propios (el servidor lo rechaza si no).
 */
function PasarAVentaUnica({
  bloque,
  onClose,
  onHecho,
}: {
  bloque: Extract<BloqueDeFacturacion, { tipo: "empresa" }>;
  onClose: () => void;
  onHecho: () => void;
}) {
  const primera = bloque.filas[0]!;
  const [titularId, setTitularId] = useState(primera.enrollmentId);
  const [total, setTotal] = useState<number | null>(
    bloque.filas.every((f) => f.amount !== null && f.currency === primera.currency)
      ? bloque.filas.reduce((suma, f) => suma + (f.amount ?? 0), 0)
      : null
  );
  const [guardando, setGuardando] = useState(false);
  const moneda = primera.currency;

  async function confirmar() {
    if (total === null) return;
    setGuardando(true);
    const res = await fetch(`/api/cohorts/${primera.cohortId}/company-sale`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: bloque.empresa.id, titularId, total, currency: moneda }),
    }).catch(() => null);
    setGuardando(false);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No se pudo pasar a una sola venta."));
      return;
    }
    notify.success(`${bloque.empresa.razonSocial}: ahora es una sola venta.`);
    onHecho();
  }

  return (
    <Modal onClose={onClose} busy={guardando} labelledBy="venta-unica-title" className="max-w-md">
      <h3 id="venta-unica-title" className="mb-1 font-semibold">
        Pasar a una sola venta
      </h3>
      <p className="mb-4 text-xs text-muted-foreground">
        {bloque.empresa.razonSocial} · {bloque.filas.length} alumnos. El total, las cuotas y los pagos se gestionan una
        vez, en la venta de la empresa; los alumnos quedan incluidos, sin monto propio. Solo se puede si ninguno tiene
        cuotas o pagos cargados por persona.
      </p>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="venta-titular">Alumno titular de la venta</Label>
          <Select id="venta-titular" value={titularId} onChange={(e) => setTitularId(e.target.value)}>
            {bloque.filas.map((f) => (
              <option key={f.enrollmentId} value={f.enrollmentId}>
                {f.alumno}
              </option>
            ))}
          </Select>
          <p className="text-xs text-muted-foreground">
            Es solo donde se guarda la venta. Si esa persona se da de baja, pasa a otro alumno del grupo.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="venta-total">Total que se le factura a la empresa</Label>
          <MoneyInput id="venta-total" value={total} onChange={setTotal} currency={moneda} />
          <p className="text-xs text-muted-foreground">
            Si el curso no tiene costo para la empresa, poné 0: la venta sale de «Pendientes de facturar».
          </p>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button disabled={guardando || total === null} onClick={() => void confirmar()}>
          {guardando ? "Guardando…" : "Pasar a una sola venta"}
        </Button>
      </div>
    </Modal>
  );
}
