import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  claveDeRazonSocial,
  emisoraDeRecibo,
  emisoraSchema,
  normalizarRazonSocial,
  reglaDeEmisora,
  SIN_ASIGNAR,
} from "@/lib/emisoras";
import {
  avisoDeFacturaRepetida,
  contadoresDeFacturacion,
  emisoraComun,
  facturacionCsv,
  filtrarFacturacion,
  totalesPorEmisora,
  type FilaFacturacion,
  type FiltrosFacturacion,
} from "@/lib/facturacion";

/**
 * Nuestras empresas (las razones sociales PROPIAS que emiten facturas) y la
 * emisora de cada factura. Reglas puras; lo que toca la base está en
 * `empresas-emisoras-servidor.test.ts`.
 */

const leer = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

describe("la lista de nuestras empresas", () => {
  it("la razón social se compara sin mayúsculas ni espacios sobrantes", () => {
    expect(normalizarRazonSocial("  Flusor   SA ")).toBe("Flusor SA");
    expect(claveDeRazonSocial("  Flusor   SA ")).toBe(claveDeRazonSocial("flusor sa"));
    expect(claveDeRazonSocial("Leravo")).not.toBe(claveDeRazonSocial("Leravo SA"));
  });

  it("acepta Uruguay y Paraguay, y el RUT/RUC es opcional", () => {
    const ok = emisoraSchema.safeParse({ legalName: " Leravo ", country: "uruguay", taxId: "  " });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.legalName).toBe("Leravo");
      expect(ok.data.taxId).toBeNull();
    }
    expect(emisoraSchema.safeParse({ legalName: "CadIT PY", country: "paraguay", taxId: "80012345-6" }).success).toBe(true);
  });

  it("rechaza razón social vacía y países que no son los dos", () => {
    expect(emisoraSchema.safeParse({ legalName: "  ", country: "uruguay" }).success).toBe(false);
    expect(emisoraSchema.safeParse({ legalName: "X", country: "argentina" }).success).toBe(false);
  });
});

describe("reglaDeEmisora — con número de factura la emisora es obligatoria", () => {
  const base = { numeroActual: null, emisoraActual: null };

  it("anotar un número sin emisora → error con código", () => {
    const r = reglaDeEmisora({ ...base, numeroNuevo: "F-1", emisoraPedida: undefined });
    expect(r).toMatchObject({ ok: false, code: "emisora_requerida" });
    expect(reglaDeEmisora({ ...base, numeroNuevo: "F-1", emisoraPedida: null })).toMatchObject({ ok: false });
  });

  it("anotar un número con emisora → hay que verificar que exista y esté activa", () => {
    expect(reglaDeEmisora({ ...base, numeroNuevo: "F-1", emisoraPedida: "emi_1" })).toEqual({
      ok: true,
      emisoraId: "emi_1",
      verificar: true,
      cambiaDocumento: true,
    });
  });

  it("cambiar el número conservando la emisora ya asignada no pide nada más", () => {
    expect(
      reglaDeEmisora({ numeroNuevo: "F-2", numeroActual: "F-1", emisoraActual: "emi_1", emisoraPedida: undefined })
    ).toEqual({ ok: true, emisoraId: "emi_1", verificar: false, cambiaDocumento: true });
  });

  it("la emisora ya asignada se conserva aunque hoy esté archivada (no se vuelve a verificar)", () => {
    expect(
      reglaDeEmisora({ numeroNuevo: "F-1", numeroActual: "F-1", emisoraActual: "emi_1", emisoraPedida: "emi_1" })
    ).toEqual({ ok: true, emisoraId: "emi_1", verificar: false, cambiaDocumento: false });
  });

  it("una factura vieja sin emisora se puede ASIGNAR sin tocar el número", () => {
    expect(
      reglaDeEmisora({ numeroNuevo: "F-1", numeroActual: "F-1", emisoraActual: null, emisoraPedida: "emi_2" })
    ).toEqual({ ok: true, emisoraId: "emi_2", verificar: true, cambiaDocumento: true });
  });

  it("guardar sin cambios una factura vieja sin emisora no la obliga ni escribe (nada se adivina)", () => {
    expect(
      reglaDeEmisora({ numeroNuevo: "F-1", numeroActual: "F-1", emisoraActual: null, emisoraPedida: undefined })
    ).toEqual({ ok: true, emisoraId: null, verificar: false, cambiaDocumento: false });
  });

  it("no se puede volver a «Sin asignar» una factura que tiene número", () => {
    expect(
      reglaDeEmisora({ numeroNuevo: "F-1", numeroActual: "F-1", emisoraActual: "emi_1", emisoraPedida: null })
    ).toMatchObject({ ok: false, code: "emisora_requerida" });
  });

  it("borrar el número borra la emisora, y se cuenta como corrección", () => {
    expect(
      reglaDeEmisora({ numeroNuevo: null, numeroActual: "F-1", emisoraActual: "emi_1", emisoraPedida: undefined })
    ).toEqual({ ok: true, emisoraId: null, verificar: false, cambiaDocumento: true });
    // Aunque se mande una emisora, sin número no se guarda.
    expect(
      reglaDeEmisora({ numeroNuevo: null, numeroActual: null, emisoraActual: null, emisoraPedida: "emi_1" })
    ).toEqual({ ok: true, emisoraId: null, verificar: false, cambiaDocumento: false });
  });
});

describe("el recibo toma la emisora de la factura", () => {
  it("con emisora → su nombre; sin factura o sin emisora → «Sin asignar»", () => {
    expect(emisoraDeRecibo({ nombre: "Flusor SA" })).toBe("Flusor SA");
    expect(emisoraDeRecibo(null)).toBe(SIN_ASIGNAR);
    expect(SIN_ASIGNAR).toBe("Sin asignar");
  });
});

/* ============================================================
 * Facturación: filas, filtro, totales y CSV
 * ============================================================ */

const flusor = { id: "emi_f", nombre: "Flusor SA", pais: "uruguay" as const, archivada: false };
const leravo = { id: "emi_l", nombre: "Leravo", pais: "uruguay" as const, archivada: false };
const paraguay = { id: "emi_p", nombre: "CadIT Solution Provider Paraguay", pais: "paraguay" as const, archivada: true };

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

const filas = [
  fila({ enrollmentId: "a", alumno: "Ana", emisora: flusor }),
  fila({ enrollmentId: "b", alumno: "Bruno", emisora: leravo, currency: "USD", amount: 5000 }),
  fila({ enrollmentId: "c", alumno: "Carla", emisora: null }),
  fila({ enrollmentId: "d", alumno: "Diego", emisora: flusor, currency: "PYG", amount: 700000 }),
  fila({ enrollmentId: "e", alumno: "Elena", invoiceNumber: null, emisora: null }),
];

describe("filtro por emisora", () => {
  it("por una emisora", () => {
    expect(filtrarFacturacion(filas, { ...sinFiltros, emisora: "emi_f" }).map((f) => f.enrollmentId)).toEqual(["a", "d"]);
  });

  it("«Sin asignar» solo cuenta filas facturadas (una pendiente no tiene emisora que asignar)", () => {
    expect(filtrarFacturacion(filas, { ...sinFiltros, emisora: "sin" }).map((f) => f.enrollmentId)).toEqual(["c"]);
  });

  it("sin el filtro (o «todas») no filtra", () => {
    expect(filtrarFacturacion(filas, sinFiltros)).toHaveLength(5);
    expect(filtrarFacturacion(filas, { ...sinFiltros, emisora: "todas" })).toHaveLength(5);
  });

  it("la búsqueda de texto encuentra por el nombre de la emisora", () => {
    expect(filtrarFacturacion(filas, { ...sinFiltros, busqueda: "leravo" }).map((f) => f.enrollmentId)).toEqual(["b"]);
  });

  it("las cantidades del desplegable cuentan con los demás filtros y sin el suyo", () => {
    const c = contadoresDeFacturacion(filas, { ...sinFiltros, emisora: "emi_l" });
    expect(c.emisoras.get("emi_f")).toBe(2);
    expect(c.emisoras.get("emi_l")).toBe(1);
    expect(c.emisoras.get("sin")).toBe(1);
    expect(c.todasLasEmisoras).toBe(5);
  });
});

describe("emisoraComun", () => {
  it("el id compartido por todo el bloque, o null si alguna falta o difieren", () => {
    expect(emisoraComun([fila({ emisora: flusor }), fila({ emisora: flusor })])).toBe("emi_f");
    expect(emisoraComun([fila({ emisora: flusor }), fila({ emisora: leravo })])).toBeNull();
    expect(emisoraComun([fila({ emisora: flusor }), fila({ emisora: null })])).toBeNull();
  });
});

describe("una emisora archivada sigue figurando en sus facturas", () => {
  it("el total la nombra igual (el archivo solo la saca de las opciones nuevas)", () => {
    const t = totalesPorEmisora([fila({ emisora: paraguay, currency: "PYG", amount: 900000 })]);
    expect(t).toEqual([
      { emisoraId: "emi_p", emisora: "CadIT Solution Provider Paraguay", currency: "PYG", total: 900000, cantidad: 1 },
    ]);
  });
});

describe("totales por emisora y moneda", () => {
  it("una línea por emisora y moneda, nunca monedas mezcladas; «Sin asignar» al final", () => {
    const t = totalesPorEmisora(filas);
    expect(t).toEqual([
      { emisoraId: "emi_f", emisora: "Flusor SA", currency: "UYU", total: 100000, cantidad: 1 },
      { emisoraId: "emi_f", emisora: "Flusor SA", currency: "PYG", total: 700000, cantidad: 1 },
      { emisoraId: "emi_l", emisora: "Leravo", currency: "USD", total: 5000, cantidad: 1 },
      { emisoraId: null, emisora: "Sin asignar", currency: "UYU", total: 100000, cantidad: 1 },
    ]);
  });

  it("ignora las ventas sin factura y las que no tienen monto", () => {
    expect(totalesPorEmisora([fila({ invoiceNumber: null }), fila({ amount: null, emisora: flusor })])).toEqual([]);
  });
});

describe("CSV con la emisora", () => {
  it("lleva la columna «Empresa emisora» justo después de la factura", () => {
    const [cab, ...lineas] = facturacionCsv(filas.slice(0, 3)).split("\r\n");
    const cols = cab!.split(",");
    expect(cols[cols.indexOf("Factura") + 2]).toBe("Empresa emisora");
    const celdas = lineas.map((l) => l.split(",")[cols.indexOf("Empresa emisora")]);
    expect(celdas).toEqual(["Flusor SA", "Leravo", "Sin asignar"]);
  });

  it("una venta sin factura sale con la celda vacía, no con «Sin asignar»", () => {
    const [cab, linea] = facturacionCsv([filas[4]!]).split("\r\n");
    expect(linea!.split(",")[cab!.split(",").indexOf("Empresa emisora")]).toBe("");
  });
});

describe("aviso de factura repetida: se compara dentro de la misma emisora", () => {
  const propia = { contactId: "ct_1", companyId: null, emisoraId: "emi_f" };
  const otra = (emisoraId: string | null) => [{ contactId: "ct_2", companyId: null, alumno: "Bruno", emisoraId }];

  it("mismo número y misma emisora → aviso", () => {
    expect(avisoDeFacturaRepetida(propia, otra("emi_f"))).not.toBeNull();
  });

  it("mismo número y emisoras distintas → nada (es otra serie de facturas)", () => {
    expect(avisoDeFacturaRepetida(propia, otra("emi_l"))).toBeNull();
  });

  it("si cualquiera de las dos no tiene emisora, se compara solo por el número", () => {
    expect(avisoDeFacturaRepetida(propia, otra(null))).not.toBeNull();
    expect(avisoDeFacturaRepetida({ ...propia, emisoraId: null }, otra("emi_l"))).not.toBeNull();
  });

  it("sin dato de emisora (llamadores viejos) sigue comparando solo por número", () => {
    expect(avisoDeFacturaRepetida({ contactId: "ct_1", companyId: null }, [{ contactId: "ct_2", companyId: null, alumno: "B" }])).not.toBeNull();
  });
});

/* ============================================================
 * Estructura: lo que no puede pasar
 * ============================================================ */

describe("estructura", () => {
  it("la emisora no viaja a los portales del alumno y del profesor", () => {
    for (const f of ["src/server/student-portal.ts", "src/server/teacher-portal.ts", "src/lib/portal-api.ts"]) {
      expect(leer(f)).not.toMatch(/issuingCompany|issuing_company|emisora/i);
    }
  });

  it("la lista de Ajustes pide configuracion.editar y la de facturar, capacidades de facturación", () => {
    // 2026-12-03 — Capacidad PROPIA (`emisoras.editar`), no `configuracion.editar`:
    // así el dueño puede dársela a un rol sin abrirle toda la Configuración.
    expect(leer("src/app/api/settings/issuing-companies/route.ts")).toMatch(/requireCapability\(\s*"emisoras\.editar"/);
    expect(leer("src/app/api/settings/issuing-companies/[id]/route.ts")).toMatch(/requireCapability\(\s*"emisoras\.editar"/);
    expect(leer("src/app/(app)/settings/empresas-emisoras/page.tsx")).toContain('"emisoras.editar"');
    expect(leer("src/lib/nav.ts")).toMatch(/"\/settings\/empresas-emisoras"[^}]*capability: "emisoras\.editar"/);
    expect(leer("src/app/api/issuing-companies/route.ts")).toMatch(/requireCapability\(\s*"inscripciones\.editar"/);
  });

  it("TODA escritura de invoiceNumber pasa por la misma regla de emisora", () => {
    const enr = leer("src/server/enrollments.ts");
    // El alta y la edición comercial; Facturación la usa por registrarFactura.
    expect(enr.match(/resolverDocumentoDeFactura\(/g)?.length).toBe(2);
    expect(leer("src/server/facturacion.ts")).toMatch(/resolverDocumentoDeFactura\(\s*organizationId/);
    expect(leer("src/app/api/enrollments/route.ts")).toMatch(/issuingCompanyId/);
    expect(leer("src/app/api/enrollments/[id]/route.ts")).toMatch(/issuingCompanyId/);
    // Ninguna otra pieza de src/server escribe el número de factura de una inscripción.
    for (const f of ["src/server/venta-empresa.ts", "src/server/company-merge.ts"]) {
      expect(leer(f)).not.toMatch(/invoiceNumber/);
    }
  });

  it("la emisora viaja con la factura al unificar contactos", () => {
    expect(leer("src/lib/contact-merge.ts")).toMatch(/dato\("factura", "Factura", \[[^\]]*"issuingCompanyId"/);
  });

  it("la emisora de una inscripción solo la escriben las rutas con número de factura", () => {
    const rutaFactura = leer("src/app/api/enrollments/[id]/invoice/route.ts");
    expect(rutaFactura).toMatch(/issuingCompanyId/);
    expect(leer("src/app/api/facturacion/empresa/route.ts")).toMatch(/issuingCompanyId/);
  });
});
