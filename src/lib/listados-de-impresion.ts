import { totalesDeCobros, type EstadoDeCobro, type FilaDeCobro } from "@/lib/cobros";
import { SIN_ASIGNAR } from "@/lib/emisoras";
import {
  agruparPorEmpresa,
  facturaComun,
  totalesPorMoneda,
  type FilaFacturacion,
} from "@/lib/facturacion";
import type { ListadoImprimible } from "@/lib/listado-imprimible";
import { formatAmount } from "@/lib/money";
import { etiquetaDeMedio } from "@/lib/medios-de-pago";
import { formatearDiaCorto } from "@/lib/objetivo-facturacion";

/**
 * Printable versions of the Cobros and Facturación tables. They take the rows
 * the screen is showing (filters already applied), so paper and screen can
 * never disagree.
 */

const ESTADO_DE_COBRO: Record<EstadoDeCobro, string> = {
  pagada: "Pagada",
  parcial: "Parcial",
  vencida: "Vencida",
  pendiente: "Sin cobrar",
};

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function listadoDeCobros(
  visibles: readonly FilaDeCobro[],
  filtros: string[],
  emitido: string
): ListadoImprimible {
  return {
    titulo: "Cobros",
    filtros,
    emitido,
    columnas: [
      { titulo: "Quién paga" },
      { titulo: "Curso y grupo" },
      { titulo: "Pactado", derecha: true },
      { titulo: "Cobrado", derecha: true },
      { titulo: "Saldo", derecha: true },
      { titulo: "Estado" },
      { titulo: "Próx. vencimiento" },
      { titulo: "Último cobro" },
    ],
    filas: visibles.map((f) => [
      f.esEmpresa ? `${f.quien} (empresa, ${plural(f.alumnos, "alumno", "alumnos")})` : f.quien,
      f.cohorte ? `${f.curso} — ${f.cohorte}` : f.curso,
      formatAmount(f.pactado, f.currency),
      formatAmount(f.pagado, f.currency),
      f.saldo > 0 ? formatAmount(f.saldo, f.currency) : "—",
      ESTADO_DE_COBRO[f.estado],
      f.proximoVencimiento ? formatearDiaCorto(f.proximoVencimiento) : "—",
      f.ultimoCobro
        ? `${formatearDiaCorto(f.ultimoCobro.fecha)} · ${etiquetaDeMedio(f.ultimoCobro.medio)}${f.ultimoCobro.banco ? ` · ${f.ultimoCobro.banco}` : ""}`
        : "Sin cobros",
    ]),
    totales: totalesDeCobros([...visibles]).map(
      (t) =>
        `${t.currency} · ${plural(t.ventas, "venta", "ventas")} · Pactado ${formatAmount(t.pactado, t.currency)} · Cobrado ${formatAmount(t.pagado, t.currency)} · Saldo ${formatAmount(t.saldo, t.currency)}`
    ),
  };
}

/**
 * Same structure as the screen: a company sale is ONE header row in the
 * company's name (total, collected, invoice) with its students indented below
 * and without amounts, so nobody reads the total as one student's debt.
 */
export function listadoDeFacturacion(
  visibles: readonly FilaFacturacion[],
  estado: "pendientes" | "facturadas",
  filtros: string[],
  emitido: string
): ListadoImprimible {
  const { totales, sinMonto } = totalesPorMoneda(visibles);
  const filas: string[][] = [];
  const tipos: NonNullable<ListadoImprimible["tipos"]> = [];
  const curso = (f: FilaFacturacion) => (f.cohorte ? `${f.curso} — ${f.cohorte}` : f.curso);
  const montoPropio = (f: FilaFacturacion) => (f.amount === null ? "Sin monto" : formatAmount(f.amount, f.currency));
  const datosDeFactura = (f: FilaFacturacion) => [
    f.invoiceNumber ?? "—",
    f.invoiceNumber === null ? "—" : f.fechaFactura ? formatearDiaCorto(f.fechaFactura) : "Sin fecha",
    f.invoiceNumber === null ? "—" : (f.emisora?.nombre ?? SIN_ASIGNAR),
  ];

  for (const b of agruparPorEmpresa(visibles)) {
    if (b.tipo === "fila") {
      const f = b.fila;
      // A covered student (not the holder) has no amount or collection of their
      // own: both belong to the company sale. The holder shows the sale's.
      const cubierta = Boolean(f.venta && !f.venta.esTitular);
      filas.push([
        f.empresa ? `${f.alumno} (empresa: ${f.empresa.razonSocial})` : f.alumno,
        curso(f),
        formatearDiaCorto(f.inicio),
        f.vendedor ?? "—",
        cubierta ? "Incluido en la venta de la empresa" : montoPropio(f),
        cubierta ? "—" : f.venta ? formatAmount(f.venta.cobro.pagado, f.venta.currency) : formatAmount(f.cobro.pagado, f.currency),
        ...datosDeFactura(f),
      ]);
      tipos.push(undefined);
      continue;
    }

    const primera = b.filas[0]!;
    const monedas = new Set(b.filas.map((f) => f.currency));
    const sumaPropia =
      !b.venta && monedas.size === 1 && b.filas.every((f) => f.amount !== null)
        ? formatAmount(
            b.filas.reduce((s, f) => s + (f.amount ?? 0), 0),
            primera.currency
          )
        : "—";
    const monto = b.venta
      ? b.venta.amount === null
        ? "Sin monto"
        : formatAmount(b.venta.amount, b.venta.currency)
      : sumaPropia;
    const numero = facturaComun(b.filas);
    const hayFactura = b.filas.some((f) => f.invoiceNumber !== null);
    const varias = hayFactura ? "Varias" : "—";
    const fechaIgual = new Set(b.filas.map((f) => f.fechaFactura)).size === 1;
    const emisoraIgual = new Set(b.filas.map((f) => f.emisora?.id ?? null)).size === 1;
    // Only when number, date and issuer are all shared can the header say it
    // for everyone; otherwise each student keeps their own data.
    const compartida = numero !== null && fechaIgual && emisoraIgual;
    const cobradoSinVenta =
      monedas.size === 1
        ? formatAmount(
            b.filas.reduce((s, f) => s + f.cobro.pagado, 0),
            primera.currency
          )
        : "—";
    filas.push([
      `${b.empresa.razonSocial}${b.empresa.rut ? ` · RUT ${b.empresa.rut}` : ""} — ${plural(b.filas.length, "alumno", "alumnos")}`,
      curso(primera),
      formatearDiaCorto(primera.inicio),
      "",
      monto,
      b.venta ? formatAmount(b.venta.cobro.pagado, b.venta.currency) : cobradoSinVenta,
      numero ?? varias,
      numero === null ? varias : fechaIgual ? (primera.fechaFactura ? formatearDiaCorto(primera.fechaFactura) : "Sin fecha") : "Varias",
      numero === null ? varias : emisoraIgual ? (primera.emisora?.nombre ?? SIN_ASIGNAR) : "Varias",
    ]);
    tipos.push("grupo");
    for (const f of b.filas) {
      filas.push([
        f.alumno,
        "",
        "",
        f.vendedor ?? "—",
        b.venta ? "—" : montoPropio(f),
        b.venta ? "—" : formatAmount(f.cobro.pagado, f.currency),
        ...(compartida ? ["", "", ""] : datosDeFactura(f)),
      ]);
      tipos.push("sub");
    }
  }

  return {
    titulo: `Facturación — ${estado === "pendientes" ? "Pendientes de facturar" : "Facturadas"}`,
    filtros,
    emitido,
    columnas: [
      { titulo: "Alumno / Empresa" },
      { titulo: "Curso y grupo" },
      { titulo: "Inicio" },
      { titulo: "Vendedor" },
      { titulo: "Monto", derecha: true },
      { titulo: "Cobrado", derecha: true },
      { titulo: "Factura" },
      { titulo: "Fecha factura" },
      { titulo: "Emisora" },
    ],
    filas,
    tipos,
    totales: [
      ...totales.map((t) => `${t.currency} · ${plural(t.cantidad, "venta", "ventas")} · Total ${formatAmount(t.total, t.currency)}`),
      ...(sinMonto > 0 ? [`${plural(sinMonto, "venta", "ventas")} sin monto pactado`] : []),
    ],
  };
}
