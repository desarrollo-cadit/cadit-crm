import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { esDiaValido, necesitaZona, reglaDeFechaFactura } from "@/lib/fecha-factura";
import {
  facturacionCsv,
  fechaComun,
  filtrarFacturacion,
  type FilaFacturacion,
  type FiltrosFacturacion,
} from "@/lib/facturacion";

/**
 * La fecha de factura: el DÍA real en que se emitió, distinto de
 * `invoiceRecordedAt` (cuándo se cargó). Mismas reglas que la emisora.
 */

const leer = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const HOY = "2026-12-02";

describe("esDiaValido", () => {
  it("solo AAAA-MM-DD de un día que existe", () => {
    expect(esDiaValido("2026-11-30")).toBe(true);
    expect(esDiaValido("2024-02-29")).toBe(true);
    expect(esDiaValido("2026-02-29")).toBe(false);
    expect(esDiaValido("2026-13-01")).toBe(false);
    expect(esDiaValido("30/11/2026")).toBe(false);
    expect(esDiaValido("")).toBe(false);
  });
});

describe("reglaDeFechaFactura — con número de factura la fecha es obligatoria", () => {
  const base = { numeroActual: null, fechaActual: null, hoy: HOY };

  it("anotar un número sin fecha → fecha_factura_requerida", () => {
    expect(reglaDeFechaFactura({ ...base, numeroNuevo: "F-1", fechaPedida: undefined })).toMatchObject({
      ok: false,
      code: "fecha_factura_requerida",
    });
    expect(reglaDeFechaFactura({ ...base, numeroNuevo: "F-1", fechaPedida: null })).toMatchObject({ ok: false });
  });

  it("con fecha válida y no futura → ok y cambia", () => {
    expect(reglaDeFechaFactura({ ...base, numeroNuevo: "F-1", fechaPedida: "2026-11-20" })).toEqual({
      ok: true,
      fecha: "2026-11-20",
      cambia: true,
    });
    // Hoy mismo vale.
    expect(reglaDeFechaFactura({ ...base, numeroNuevo: "F-1", fechaPedida: HOY })).toMatchObject({ ok: true });
  });

  it("una fecha futura o que no existe → fecha_factura_invalida", () => {
    expect(reglaDeFechaFactura({ ...base, numeroNuevo: "F-1", fechaPedida: "2026-12-03" })).toMatchObject({
      ok: false,
      code: "fecha_factura_invalida",
    });
    expect(reglaDeFechaFactura({ ...base, numeroNuevo: "F-1", fechaPedida: "2026-02-30" })).toMatchObject({
      ok: false,
      code: "fecha_factura_invalida",
    });
  });

  it("corregir el número conserva la fecha que ya tenía", () => {
    expect(
      reglaDeFechaFactura({ numeroNuevo: "F-2", numeroActual: "F-1", fechaActual: "2026-11-01", fechaPedida: undefined, hoy: HOY })
    ).toEqual({ ok: true, fecha: "2026-11-01", cambia: false });
  });

  it("una factura vieja sin fecha se puede FECHAR sin cambiar el número", () => {
    expect(
      reglaDeFechaFactura({ numeroNuevo: "F-1", numeroActual: "F-1", fechaActual: null, fechaPedida: "2026-10-05", hoy: HOY })
    ).toEqual({ ok: true, fecha: "2026-10-05", cambia: true });
  });

  it("guardar sin cambios una factura vieja sin fecha no la obliga ni la toca", () => {
    expect(
      reglaDeFechaFactura({ numeroNuevo: "F-1", numeroActual: "F-1", fechaActual: null, fechaPedida: undefined, hoy: HOY })
    ).toEqual({ ok: true, fecha: null, cambia: false });
  });

  it("no se puede dejar sin fecha una factura con número", () => {
    expect(
      reglaDeFechaFactura({ numeroNuevo: "F-1", numeroActual: "F-1", fechaActual: "2026-11-01", fechaPedida: null, hoy: HOY })
    ).toMatchObject({ ok: false, code: "fecha_factura_requerida" });
  });

  it("la fecha ya guardada no se revalida (aunque hoy 'cayera en el futuro' por la zona)", () => {
    expect(
      reglaDeFechaFactura({ numeroNuevo: "F-1", numeroActual: "F-1", fechaActual: "2026-12-09", fechaPedida: "2026-12-09", hoy: HOY })
    ).toEqual({ ok: true, fecha: "2026-12-09", cambia: false });
  });

  it("borrar el número borra la fecha", () => {
    expect(
      reglaDeFechaFactura({ numeroNuevo: null, numeroActual: "F-1", fechaActual: "2026-11-01", fechaPedida: undefined, hoy: HOY })
    ).toEqual({ ok: true, fecha: null, cambia: true });
    expect(
      reglaDeFechaFactura({ numeroNuevo: null, numeroActual: null, fechaActual: null, fechaPedida: "2026-11-01", hoy: HOY })
    ).toEqual({ ok: true, fecha: null, cambia: false });
  });
});

describe("necesitaZona — solo se consulta la zona de la organización cuando hace falta", () => {
  const ahora = new Date("2026-12-02T12:00:00Z");
  it("una fecha de hace más de un día no puede ser futura en ninguna zona", () => {
    expect(necesitaZona("2026-11-20", ahora)).toBe(false);
    expect(necesitaZona("2026-12-01", ahora)).toBe(false);
  });
  it("hoy, ayer UTC+ y mañana sí dependen de la zona", () => {
    expect(necesitaZona("2026-12-02", ahora)).toBe(true);
    expect(necesitaZona("2026-12-03", ahora)).toBe(true);
  });
});

/* ============================================================
 * Facturación
 * ============================================================ */

const fila = (over: Partial<FilaFacturacion>): FilaFacturacion => ({
  enrollmentId: "en_1",
  contactId: "ct_1",
  alumno: "Ana Pérez",
  cedula: null,
  celular: null,
  curso: "Revit",
  cohorte: "Octubre",
  cohortId: "coh_1",
  inicio: "2026-10-20",
  confirmada: true,
  vendedor: "Valeria",
  amount: 100000,
  currency: "UYU",
  invoiceNumber: "A-1",
  invoiceRecordedAt: null,
  fechaFactura: null,
  emisora: null,
  empresa: null,
  cobro: { cuotas: 0, cuotasPagadas: 0, cuotasVencidas: 0, pagado: 0, saldo: 100000, estado: "sin_plan" },
  venta: null,
  ...over,
});

const sinFiltros: FiltrosFacturacion = {
  cohortId: null,
  desde: null,
  hasta: null,
  soloConfirmadas: false,
  empresa: "todas",
};

describe("filtro por fecha de factura", () => {
  const filas = [
    fila({ enrollmentId: "a", fechaFactura: "2026-10-01" }),
    fila({ enrollmentId: "b", fechaFactura: "2026-11-15" }),
    fila({ enrollmentId: "c", fechaFactura: null }),
  ];
  const ids = (f: Partial<FiltrosFacturacion>) =>
    filtrarFacturacion(filas, { ...sinFiltros, ...f }).map((r) => r.enrollmentId);

  it("rango inclusive; las facturas «Sin fecha» quedan fuera cuando hay rango", () => {
    expect(ids({ facturaDesde: "2026-10-01", facturaHasta: "2026-10-01" })).toEqual(["a"]);
    expect(ids({ facturaDesde: "2026-11-01" })).toEqual(["b"]);
    expect(ids({ facturaHasta: "2026-12-31" })).toEqual(["a", "b"]);
  });

  it("sin rango no filtra", () => {
    expect(ids({})).toEqual(["a", "b", "c"]);
  });
});

describe("fechaComun", () => {
  it("la fecha que comparten todos, o null si faltan o difieren", () => {
    expect(fechaComun([fila({ fechaFactura: "2026-11-01" }), fila({ fechaFactura: "2026-11-01" })])).toBe("2026-11-01");
    expect(fechaComun([fila({ fechaFactura: "2026-11-01" }), fila({ fechaFactura: "2026-11-02" })])).toBeNull();
    expect(fechaComun([fila({ fechaFactura: "2026-11-01" }), fila({ fechaFactura: null })])).toBeNull();
  });
});

describe("CSV con la fecha de factura", () => {
  it("columna «Fecha de factura» después de «Factura»; «Sin fecha» si la factura es vieja; vacía sin factura", () => {
    const csv = facturacionCsv([
      fila({ fechaFactura: "2026-11-15" }),
      fila({ fechaFactura: null }),
      fila({ invoiceNumber: null }),
    ]);
    const [cab, ...lineas] = csv.split("\r\n");
    const cols = cab!.split(",");
    expect(cols[cols.indexOf("Factura") + 1]).toBe("Fecha de factura");
    const i = cols.indexOf("Fecha de factura");
    expect(lineas.map((l) => l.split(",")[i])).toEqual(["2026-11-15", "Sin fecha", ""]);
  });
});

describe("estructura", () => {
  it("TODA escritura de invoiceNumber lleva la fecha: las rutas y el unificador de contactos", () => {
    for (const f of [
      "src/app/api/enrollments/[id]/invoice/route.ts",
      "src/app/api/facturacion/empresa/route.ts",
      "src/app/api/enrollments/route.ts",
      "src/app/api/enrollments/[id]/route.ts",
    ]) {
      expect(leer(f)).toMatch(/invoiceDate/);
    }
    expect(leer("src/lib/contact-merge.ts")).toMatch(/dato\("factura", "Factura", \[[^\]]*"invoiceDate"/);
  });

  it("la fecha de factura no viaja a los portales", () => {
    for (const f of ["src/server/student-portal.ts", "src/server/teacher-portal.ts", "src/lib/portal-api.ts"]) {
      expect(leer(f)).not.toMatch(/invoiceDate|invoice_date|fechaFactura/);
    }
  });
});
