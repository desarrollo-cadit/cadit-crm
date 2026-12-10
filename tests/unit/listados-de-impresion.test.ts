import { describe, expect, it } from "vitest";
import type { FilaFacturacion, ResumenDeCobro } from "@/lib/facturacion";
import type { FilaDeCobro } from "@/lib/cobros";
import { listadoDeCobros, listadoDeFacturacion } from "@/lib/listados-de-impresion";

const cobro = (pagado: number): ResumenDeCobro => ({
  cuotas: 0,
  cuotasPagadas: 0,
  cuotasVencidas: 0,
  pagado,
  saldo: null,
  estado: "sin_plan",
});

const fila = (o: Partial<FilaFacturacion> = {}): FilaFacturacion => ({
  enrollmentId: "e1",
  contactId: "c1",
  alumno: "Ana",
  cedula: null,
  celular: null,
  curso: "Revit",
  cohorte: "2026",
  cohortId: "g1",
  inicio: "2026-03-02",
  confirmada: true,
  vendedor: null,
  amount: 100000,
  currency: "UYU",
  invoiceNumber: null,
  invoiceRecordedAt: null,
  fechaFactura: null,
  emisora: null,
  empresa: null,
  cobro: cobro(0),
  venta: null,
  ...o,
});

const empresa = { id: "k1", razonSocial: "Acme SA", rut: "21111", billingEmail: null, condicion: null };
const COBRADO = 5;

describe("listadoDeFacturacion", () => {
  it("prints what an individual student paid (not a dash)", () => {
    const l = listadoDeFacturacion([fila({ cobro: cobro(40000) })], "pendientes", [], "hoy");
    expect(l.filas[0]![COBRADO]).not.toBe("—");
    expect(l.filas[0]![COBRADO]).toContain("400");
  });

  it("does not print the whole company's collection on a covered student shown alone", () => {
    const venta = { titularId: "t", esTitular: false, amount: 900000, currency: "UYU" as const, cobro: cobro(900000) };
    const l = listadoDeFacturacion([fila({ amount: null, empresa, venta })], "pendientes", [], "hoy");
    expect(l.filas[0]![4]).toBe("Incluido en la venta de la empresa");
    expect(l.filas[0]![COBRADO]).toBe("—");
  });

  it("sums what each student paid when a company group has no single sale", () => {
    const a = fila({ enrollmentId: "a", alumno: "A", empresa, cobro: cobro(10000) });
    const b = fila({ enrollmentId: "b", alumno: "B", empresa, cobro: cobro(20000) });
    const l = listadoDeFacturacion([a, b], "pendientes", [], "hoy");
    expect(l.tipos).toEqual(["grupo", "sub", "sub"]);
    expect(l.filas[0]![COBRADO]).toContain("300");
  });

  it("keeps each student's invoice data when the number is shared but date or issuer differ", () => {
    const e1 = { id: "e1", nombre: "Emisora Uno", pais: "uruguay" as const, archivada: false };
    const e2 = { id: "e2", nombre: "Emisora Dos", pais: "uruguay" as const, archivada: false };
    const a = fila({ enrollmentId: "a", alumno: "A", empresa, invoiceNumber: "F-1", fechaFactura: "2026-05-01", emisora: e1 });
    const b = fila({ enrollmentId: "b", alumno: "B", empresa, invoiceNumber: "F-1", fechaFactura: "2026-06-02", emisora: e2 });
    const l = listadoDeFacturacion([a, b], "facturadas", [], "hoy");
    const texto = l.filas.map((f) => f.join("|")).join("\n");
    expect(texto).toContain("Emisora Uno");
    expect(texto).toContain("Emisora Dos");
    expect(l.filas[0]!.slice(-2)).toEqual(["Varias", "Varias"]);
  });

  it("blanks the student rows only when number, date and issuer are all shared", () => {
    const e1 = { id: "e1", nombre: "Emisora Uno", pais: "uruguay" as const, archivada: false };
    const mk = (id: string) =>
      fila({ enrollmentId: id, alumno: id, empresa, invoiceNumber: "F-1", fechaFactura: "2026-05-01", emisora: e1 });
    const l = listadoDeFacturacion([mk("a"), mk("b")], "facturadas", [], "hoy");
    expect(l.filas[0]!.at(-1)).toBe("Emisora Uno");
    expect(l.filas[1]!.slice(-3)).toEqual(["", "", ""]);
  });
});

describe("listadoDeCobros", () => {
  const venta = (o: Record<string, unknown>) =>
    ({
      ventaId: "v1",
      quien: "Acme SA",
      esEmpresa: true,
      alumnos: 3,
      empresa: null,
      curso: "Revit",
      cohorte: "2026",
      cohortId: "g1",
      pactado: 300000,
      pagado: 100000,
      saldo: 200000,
      currency: "UYU",
      estado: "parcial",
      cuotas: { total: 0, pagadas: 0, vencidas: 0 },
      proximoVencimiento: null,
      ultimoCobro: null,
      facturada: false,
      ...o,
    }) as unknown as FilaDeCobro;

  it("names the company and its student count, and totals per currency", () => {
    const l = listadoDeCobros([venta({})], ["Vencidas"], "hoy");
    expect(l.filas[0]![0]).toBe("Acme SA (empresa, 3 alumnos)");
    expect(l.filas[0]![5]).toBe("Parcial");
    expect(l.filas[0]![7]).toBe("Sin cobros");
    expect(l.totales).toHaveLength(1);
    expect(l.totales[0]).toContain("UYU");
    expect(l.filtros).toEqual(["Vencidas"]);
  });
});
