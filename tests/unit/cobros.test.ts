import { describe, expect, it } from "vitest";
import {
  armarFilasDeCobro,
  cobrosCsv,
  esACuenta,
  estadoDeCobro,
  filtrarCobros,
  ordenarCobros,
  ordenarPorClave,
  repartirCobroTotal,
  evaluarMontoDeCobro,
  totalesDeCobros,
  type FilaDeCobro,
} from "@/lib/cobros";
import type { FilaFacturacion, ResumenDeCobro } from "@/lib/facturacion";

/**
 * 2026-12-03 — Cobros: una pantalla propia para saber quién pagó de verdad, aparte
 * de Facturación (facturar es el documento; cobrar es que la plata entró). Una
 * fila por VENTA: la de una empresa es UNA, no una por alumno.
 */
const cobro = (over: Partial<ResumenDeCobro> = {}): ResumenDeCobro => ({
  cuotas: 0,
  cuotasPagadas: 0,
  cuotasVencidas: 0,
  pagado: 0,
  saldo: 100_000,
  estado: "sin_plan",
  ...over,
});

const fila = (over: Partial<FilaFacturacion> = {}): FilaFacturacion =>
  ({
    enrollmentId: "enr_1",
    contactId: "ct_1",
    alumno: "Ana Pérez",
    cedula: null,
    celular: null,
    curso: "Revit",
    cohorte: "Revit 12",
    cohortId: "coh_1",
    inicio: "2026-11-02",
    confirmada: true,
    vendedor: null,
    amount: 100_000,
    currency: "UYU",
    invoiceNumber: null,
    invoiceRecordedAt: null,
    fechaFactura: null,
    emisora: null,
    empresa: null,
    cobro: cobro(),
    venta: null,
    ...over,
  }) as FilaFacturacion;

describe("estadoDeCobro", () => {
  it("sin ningún pago: pendiente", () => {
    expect(estadoDeCobro({ pactado: 100_000, pagado: 0, saldo: 100_000, cuotasVencidas: 0 })).toBe("pendiente");
  });
  it("con algo pagado y saldo: parcial", () => {
    expect(estadoDeCobro({ pactado: 100_000, pagado: 40_000, saldo: 60_000, cuotasVencidas: 0 })).toBe("parcial");
  });
  it("saldo cero: pagada", () => {
    expect(estadoDeCobro({ pactado: 100_000, pagado: 100_000, saldo: 0, cuotasVencidas: 0 })).toBe("pagada");
  });
  it("una cuota vencida con saldo: vencida, aunque haya algo pagado", () => {
    expect(estadoDeCobro({ pactado: 100_000, pagado: 40_000, saldo: 60_000, cuotasVencidas: 1 })).toBe("vencida");
  });
  it("lo pagado de más no es un estado raro: sigue siendo pagada", () => {
    expect(estadoDeCobro({ pactado: 100_000, pagado: 120_000, saldo: 0, cuotasVencidas: 0 })).toBe("pagada");
  });
});

describe("armarFilasDeCobro — una fila por venta", () => {
  it("un alumno que paga solo: su fila", () => {
    const [f] = armarFilasDeCobro([fila()]);
    expect(f).toMatchObject({ ventaId: "enr_1", quien: "Ana Pérez", esEmpresa: false, pactado: 100_000, saldo: 100_000, estado: "pendiente" });
  });

  it("una venta de empresa es UNA fila, a nombre de la empresa, con cuántos alumnos cubre", () => {
    const venta = { titularId: "enr_t", esTitular: false, amount: 500_000, currency: "UYU" as const, cobro: cobro({ pagado: 100_000, saldo: 400_000 }) };
    const filas = armarFilasDeCobro([
      fila({ enrollmentId: "enr_t", alumno: "Titular", venta: { ...venta, esTitular: true }, empresa: { id: "cia_1", razonSocial: "Aladinos srl", rut: null, billingEmail: null, condicion: null } }),
      fila({ enrollmentId: "enr_2", alumno: "Otro", venta, empresa: { id: "cia_1", razonSocial: "Aladinos srl", rut: null, billingEmail: null, condicion: null } }),
      fila({ enrollmentId: "enr_3", alumno: "Otra", venta, empresa: { id: "cia_1", razonSocial: "Aladinos srl", rut: null, billingEmail: null, condicion: null } }),
    ]);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ ventaId: "enr_t", quien: "Aladinos srl", esEmpresa: true, alumnos: 3, pactado: 500_000, pagado: 100_000, saldo: 400_000, estado: "parcial" });
  });

  it("una venta sin monto o de monto 0 no tiene nada que cobrar: no figura", () => {
    expect(armarFilasDeCobro([fila({ amount: null }), fila({ enrollmentId: "enr_0", amount: 0 })])).toEqual([]);
  });

  it("lleva el grupo y si ya está facturada, para abrir la venta donde corresponde", () => {
    const [f] = armarFilasDeCobro([fila({ invoiceNumber: "8709" })]);
    expect(f).toMatchObject({ cohortId: "coh_1", facturada: true });
  });
});

describe("filtrarCobros", () => {
  const filas: FilaDeCobro[] = armarFilasDeCobro([
    fila({ enrollmentId: "a", alumno: "Ana Pérez", cohortId: "coh_1", cobro: cobro({ pagado: 0, saldo: 100_000 }) }),
    fila({ enrollmentId: "b", alumno: "Beto Ruiz", cohortId: "coh_2", cobro: cobro({ pagado: 100_000, saldo: 0 }) }),
    fila({ enrollmentId: "c", alumno: "Carla Gómez", cohortId: "coh_1", cobro: cobro({ pagado: 30_000, saldo: 70_000, cuotasVencidas: 1, cuotas: 2 }) }),
  ]);
  const sin = { busqueda: "", estado: "todos" as const, cohortId: "" };

  it("sin filtros, todas", () => expect(filtrarCobros(filas, sin)).toHaveLength(3));
  it("por estado", () => {
    expect(filtrarCobros(filas, { ...sin, estado: "pagada" }).map((f) => f.ventaId)).toEqual(["b"]);
    expect(filtrarCobros(filas, { ...sin, estado: "vencida" }).map((f) => f.ventaId)).toEqual(["c"]);
  });
  it("«con saldo» junta pendiente, parcial y vencida", () => {
    expect(filtrarCobros(filas, { ...sin, estado: "con_saldo" }).map((f) => f.ventaId).sort()).toEqual(["a", "c"]);
  });
  it("por grupo", () => {
    expect(filtrarCobros(filas, { ...sin, cohortId: "coh_2" }).map((f) => f.ventaId)).toEqual(["b"]);
  });
  it("por texto: sin tildes ni mayúsculas, en el nombre", () => {
    expect(filtrarCobros(filas, { ...sin, busqueda: "gomez" }).map((f) => f.ventaId)).toEqual(["c"]);
  });
});

describe("totalesDeCobros — por moneda, nunca mezcladas", () => {
  it("suma pactado, cobrado y saldo de cada moneda", () => {
    const filas = armarFilasDeCobro([
      fila({ enrollmentId: "a", amount: 100_000, currency: "UYU", cobro: cobro({ pagado: 40_000, saldo: 60_000 }) }),
      fila({ enrollmentId: "b", amount: 200_000, currency: "UYU", cobro: cobro({ pagado: 0, saldo: 200_000 }) }),
      fila({ enrollmentId: "c", amount: 50_000, currency: "USD", cobro: cobro({ pagado: 50_000, saldo: 0 }) }),
    ]);
    expect(totalesDeCobros(filas)).toEqual([
      { currency: "UYU", pactado: 300_000, pagado: 40_000, saldo: 260_000, ventas: 2 },
      { currency: "USD", pactado: 50_000, pagado: 50_000, saldo: 0, ventas: 1 },
    ]);
  });
});

describe("ordenarCobros", () => {
  it("primero lo vencido, después lo que vence antes, y lo ya pagado al final", () => {
    const filas = armarFilasDeCobro([
      fila({ enrollmentId: "pagada", alumno: "Z", cobro: cobro({ pagado: 100_000, saldo: 0 }) }),
      fila({ enrollmentId: "vence_tarde", alumno: "B", cobro: cobro({ cuotas: 2 }) }),
      fila({ enrollmentId: "vencida", alumno: "C", cobro: cobro({ cuotas: 2, cuotasVencidas: 1, pagado: 10_000, saldo: 90_000 }) }),
      fila({ enrollmentId: "vence_pronto", alumno: "A", cobro: cobro({ cuotas: 2 }) }),
    ]).map((f) => (f.ventaId === "vence_pronto" ? { ...f, proximoVencimiento: "2026-12-05" } : f.ventaId === "vence_tarde" ? { ...f, proximoVencimiento: "2026-12-20" } : f));
    expect(ordenarCobros(filas).map((f) => f.ventaId)).toEqual(["vencida", "vence_pronto", "vence_tarde", "pagada"]);
  });
});

describe("repartirCobroTotal — el cobro total cierra las cuotas que faltan", () => {
  const c = (number: number, balance: number) => ({ id: `i${number}`, number, balance });

  it("sin plan: un solo pago a cuenta por todo el saldo", () => {
    expect(repartirCobroTotal(100_000, [])).toEqual([{ installmentId: null, amount: 100_000 }]);
  });

  it("con plan: un pago por cada cuota que falta, de la más próxima a la última", () => {
    expect(repartirCobroTotal(90_000, [c(3, 30_000), c(1, 30_000), c(2, 30_000)])).toEqual([
      { installmentId: "i1", amount: 30_000 },
      { installmentId: "i2", amount: 30_000 },
      { installmentId: "i3", amount: 30_000 },
    ]);
  });

  it("no toca las cuotas ya pagadas", () => {
    expect(repartirCobroTotal(60_000, [c(1, 0), c(2, 30_000), c(3, 30_000)])).toEqual([
      { installmentId: "i2", amount: 30_000 },
      { installmentId: "i3", amount: 30_000 },
    ]);
  });

  it("si ya hay algo pagado a cuenta (saldo menor que la suma de las cuotas), cierra las primeras y deja parcial la última", () => {
    expect(repartirCobroTotal(50_000, [c(1, 30_000), c(2, 30_000)])).toEqual([
      { installmentId: "i1", amount: 30_000 },
      { installmentId: "i2", amount: 20_000 },
    ]);
  });

  it("si las cuotas no alcanzan para el saldo, el resto queda a cuenta", () => {
    expect(repartirCobroTotal(100_000, [c(1, 30_000)])).toEqual([
      { installmentId: "i1", amount: 30_000 },
      { installmentId: null, amount: 70_000 },
    ]);
  });

  it("sin saldo no hay nada que cobrar", () => {
    expect(repartirCobroTotal(0, [c(1, 30_000)])).toEqual([]);
    expect(repartirCobroTotal(-5, [])).toEqual([]);
  });

  it("la suma de lo repartido es exactamente el saldo", () => {
    const partes = repartirCobroTotal(77_777, [c(1, 33_333), c(2, 33_333), c(3, 33_334)]);
    expect(partes.reduce((s, p) => s + p.amount, 0)).toBe(77_777);
  });
});

describe("evaluarMontoDeCobro — total o parcial, nunca más que el saldo", () => {
  it("sin monto es el cobro total del saldo", () => {
    expect(evaluarMontoDeCobro(90_000, undefined)).toEqual({ ok: true, monto: 90_000, parcial: false, queda: 0 });
    expect(evaluarMontoDeCobro(90_000, null)).toEqual({ ok: true, monto: 90_000, parcial: false, queda: 0 });
  });

  it("un monto igual al saldo es total", () => {
    expect(evaluarMontoDeCobro(90_000, 90_000)).toMatchObject({ ok: true, parcial: false, queda: 0 });
    expect(evaluarMontoDeCobro(1, 1)).toMatchObject({ ok: true, parcial: false, queda: 0 });
  });

  it("un monto menor es parcial y dice cuánto queda (centésimos enteros)", () => {
    expect(evaluarMontoDeCobro(90_001, 30_000)).toEqual({ ok: true, monto: 30_000, parcial: true, queda: 60_001 });
  });

  it("rechaza cero, negativos, no finitos y fracciones de centésimo", () => {
    for (const x of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 10.5]) {
      expect(evaluarMontoDeCobro(90_000, x)).toMatchObject({ ok: false, code: "invalid_amount" });
    }
  });

  it("rechaza más que el saldo (nunca queda un saldo negativo)", () => {
    expect(evaluarMontoDeCobro(90_000, 90_001)).toMatchObject({ ok: false, code: "monto_mayor_al_saldo" });
  });
});

/** 2026-12-22 — filtros por fecha, factura y «a cuenta», orden elegido y export. */
describe("Cobros: filtros nuevos, orden elegido y CSV", () => {
  const base = (over: Partial<FilaDeCobro>): FilaDeCobro => ({
    ...armarFilasDeCobro([fila()])[0]!,
    ...over,
  });
  const sinFiltros = { busqueda: "", estado: "todos" as const, cohortId: "" };

  it("«a cuenta» = algo cobrado y algo por cobrar", () => {
    expect(esACuenta({ pagado: 40_000, saldo: 60_000 })).toBe(true);
    expect(esACuenta({ pagado: 0, saldo: 100_000 })).toBe(false);
    expect(esACuenta({ pagado: 100_000, saldo: 0 })).toBe(false);
    const filas = [
      base({ ventaId: "a", pagado: 40_000, saldo: 60_000, estado: "vencida" }),
      base({ ventaId: "b", pagado: 0 }),
    ];
    expect(filtrarCobros(filas, { ...sinFiltros, estado: "a_cuenta" }).map((f) => f.ventaId)).toEqual(["a"]);
  });

  it("filtra con o sin factura", () => {
    const filas = [base({ ventaId: "a", facturada: true }), base({ ventaId: "b", facturada: false })];
    expect(filtrarCobros(filas, { ...sinFiltros, factura: "con" }).map((f) => f.ventaId)).toEqual(["a"]);
    expect(filtrarCobros(filas, { ...sinFiltros, factura: "sin" }).map((f) => f.ventaId)).toEqual(["b"]);
  });

  it("filtra por fecha de factura (sin fecha queda fuera si hay rango)", () => {
    const filas = [
      base({ ventaId: "a", facturada: true, fechaFactura: "2026-11-10" }),
      base({ ventaId: "b", facturada: true, fechaFactura: null }),
      base({ ventaId: "c", facturada: true, fechaFactura: "2026-12-20" }),
    ];
    const r = filtrarCobros(filas, { ...sinFiltros, facturaDesde: "2026-11-01", facturaHasta: "2026-11-30" });
    expect(r.map((f) => f.ventaId)).toEqual(["a"]);
  });

  it("filtra por fecha de pago: alcanza con un cobro dentro del rango", () => {
    const filas = [
      base({ ventaId: "a", fechasDePago: ["2026-10-01", "2026-11-15"] }),
      base({ ventaId: "b", fechasDePago: ["2026-10-01"] }),
      base({ ventaId: "c", fechasDePago: [] }),
    ];
    const r = filtrarCobros(filas, { ...sinFiltros, pagoDesde: "2026-11-01", pagoHasta: "2026-11-30" });
    expect(r.map((f) => f.ventaId)).toEqual(["a"]);
  });

  const cobrada = (ventaId: string, fecha: string | null, pactado: number) =>
    base({
      ventaId,
      pactado,
      ultimoCobro: fecha ? { fecha, medio: "efectivo", banco: null } : null,
    });

  it("ordena por mes de cobro en los dos sentidos; sin cobros siempre al final", () => {
    const filas = [cobrada("nov", "2026-11-20", 1), cobrada("sin", null, 1), cobrada("oct", "2026-10-05", 1), cobrada("dic", "2026-12-01", 1)];
    expect(ordenarPorClave(filas, "mes_de_cobro", "asc").map((f) => f.ventaId)).toEqual(["oct", "nov", "dic", "sin"]);
    expect(ordenarPorClave(filas, "mes_de_cobro", "desc").map((f) => f.ventaId)).toEqual(["dic", "nov", "oct", "sin"]);
  });

  it("ordena por monto en los dos sentidos y no muta la entrada", () => {
    const filas = [cobrada("b", null, 200), cobrada("a", null, 100), cobrada("c", null, 300)];
    expect(ordenarPorClave(filas, "monto", "asc").map((f) => f.ventaId)).toEqual(["a", "b", "c"]);
    expect(ordenarPorClave(filas, "monto", "desc").map((f) => f.ventaId)).toEqual(["c", "b", "a"]);
    expect(filas.map((f) => f.ventaId)).toEqual(["b", "a", "c"]);
  });

  it("el CSV lleva montos con decimales y protege las fórmulas", () => {
    const csv = cobrosCsv([base({ quien: "=HYPERLINK(1)", pactado: 123_456, pagado: 100, saldo: 123_356 })]);
    const [encabezado, linea] = csv.split("\r\n");
    expect(encabezado).toContain("Quién paga");
    expect(linea).toContain("\x27=HYPERLINK(1)");
    expect(linea).toContain("1234.56");
    expect(linea).not.toContain("123456");
  });
});
