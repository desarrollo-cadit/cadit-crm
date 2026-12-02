import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 042 — Las dos escrituras de `facturacion.editar`. Lo que se prueba es la
 * frontera: el `set` que llega a la base lleva SOLO columnas de documento
 * (número + quién y cuándo), nunca monto, moneda, cuotas ni pagos.
 */

const updates: { table: unknown; set: Record<string, unknown> }[] = [];
const selectQueue: unknown[][] = [];

function thenableChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit"]) {
    chain[m] = () => chain;
  }
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getRootDb: () => ({}),
  getDb: () => ({
    select: () => thenableChain(selectQueue.shift() ?? []),
    update: (table: unknown) => ({
      set: (set: Record<string, unknown>) => {
        updates.push({ table, set });
        return {
          where: () => ({
            returning: () => Promise.resolve([{ id: "x", ...set }]),
          }),
        };
      },
    }),
  }),
  schema: new Proxy(
    {},
    {
      get: (_t, tableName) =>
        new Proxy({}, { get: (_t2, col) => `${String(tableName)}.${String(col)}` }),
    }
  ),
}));

const COLUMNAS_FACTURA = ["invoiceNumber", "issuingCompanyId", "invoiceDate", "invoiceRecordedAt", "invoiceRecordedBy", "updatedAt"];
const COLUMNAS_RECIBO = ["receiptNumber", "receiptRecordedAt", "receiptRecordedBy"];

const madre = {
  id: "en_1",
  contactId: "ct_1",
  companyId: null,
  parentEnrollmentId: null,
  invoiceNumber: null,
  issuingCompanyId: null,
  invoiceDate: null,
};

/** Una emisora activa de la organización (la fila que devuelve la verificación). */
const emisoraActiva = { id: "emi_1", archivedAt: null };

beforeEach(() => {
  updates.length = 0;
  selectQueue.length = 0;
});

describe("registrarFactura", () => {
  it("guarda el número recortado, con autor y fecha, y NADA más", async () => {
    selectQueue.push([madre], [emisoraActiva], []);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "  F-0819 ", "usr_admin", "emi_1", "2026-10-05");

    expect(r.ok).toBe(true);
    expect(updates).toHaveLength(1);
    const set = updates[0]!.set;
    expect(Object.keys(set).sort()).toEqual([...COLUMNAS_FACTURA].sort());
    expect(set.invoiceNumber).toBe("F-0819");
    expect(set.issuingCompanyId).toBe("emi_1");
    expect(set.invoiceRecordedBy).toBe("usr_admin");
    expect(set.invoiceRecordedAt).toBeInstanceOf(Date);
    if (r.ok) expect(r.aviso).toBeNull();
  });

  it("borrar es una corrección: deja el número en NULL y registra quién", async () => {
    selectQueue.push([{ ...madre, invoiceNumber: "F-1", issuingCompanyId: "emi_1" }]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "   ", "usr_admin");

    expect(r.ok).toBe(true);
    expect(updates[0]!.set.invoiceNumber).toBeNull();
    // Borrar la factura borra su emisora y su fecha.
    expect(updates[0]!.set.issuingCompanyId).toBeNull();
    expect(updates[0]!.set.invoiceDate).toBeNull();
    expect(updates[0]!.set.invoiceRecordedBy).toBe("usr_admin");
  });

  it("el mismo número que ya tenía no reescribe al autor", async () => {
    selectQueue.push([{ ...madre, invoiceNumber: "F-1" }]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", " F-1", "usr_otro");

    expect(r.ok).toBe(true);
    expect(updates).toHaveLength(0);
  });

  it("número repetido en otra persona → guarda igual y devuelve el aviso", async () => {
    selectQueue.push([madre], [emisoraActiva], [
      { contactId: "ct_2", companyId: null, issuingCompanyId: "emi_1", firstName: "Bruno", lastName: "Gómez" },
    ]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-9", "usr_admin", "emi_1", "2026-10-05");

    expect(r.ok).toBe(true);
    expect(updates).toHaveLength(1);
    if (r.ok) expect(r.aviso).toMatch(/Bruno Gómez/);
  });

  it("una inscripción hija → 422: la factura va en la madre, que lleva la plata", async () => {
    selectQueue.push([{ ...madre, parentEnrollmentId: "en_madre" }]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin");

    expect(r).toMatchObject({ ok: false, status: 422, code: "factura_en_la_madre" });
    expect(updates).toHaveLength(0);
  });

  it("inexistente (u otra organización) → 404", async () => {
    selectQueue.push([]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_x", "F-1", "usr_admin");
    expect(r).toMatchObject({ ok: false, status: 404, code: "not_found" });
    expect(updates).toHaveLength(0);
  });

  it("la respuesta no lleva plata", async () => {
    selectQueue.push([madre], [emisoraActiva], []);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin", "emi_1", "2026-10-05");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.keys(r.factura).sort()).toEqual([
        "enrollmentId",
        "invoiceDate",
        "invoiceNumber",
        "invoiceRecordedAt",
        "issuingCompanyId",
      ]);
    }
  });
});

describe("registrarFactura — la empresa emisora", () => {
  it("anotar un número sin emisora → 422 emisora_requerida y no escribe", async () => {
    selectQueue.push([madre]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin");
    expect(r).toMatchObject({ ok: false, status: 422, code: "emisora_requerida" });
    expect(updates).toHaveLength(0);
  });

  it("una emisora que no existe en la organización → 422 emisora_invalida", async () => {
    selectQueue.push([madre], []);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin", "emi_otra_org", "2026-10-05");
    expect(r).toMatchObject({ ok: false, status: 422, code: "emisora_invalida" });
    expect(updates).toHaveLength(0);
  });

  it("una emisora archivada no se puede elegir para una factura nueva → 422 emisora_archivada", async () => {
    selectQueue.push([madre], [{ id: "emi_1", archivedAt: new Date() }]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin", "emi_1", "2026-10-05");
    expect(r).toMatchObject({ ok: false, status: 422, code: "emisora_archivada" });
    expect(updates).toHaveLength(0);
  });

  it("corregir el número conserva una emisora que hoy está archivada", async () => {
    // Sin verificación: la fila de la emisora ni se consulta (la cola de la mock queda vacía).
    selectQueue.push([{ ...madre, invoiceNumber: "F-1", issuingCompanyId: "emi_vieja", invoiceDate: "2026-10-01" }], []);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-2", "usr_admin");
    expect(r.ok).toBe(true);
    expect(updates[0]!.set.issuingCompanyId).toBe("emi_vieja");
  });

  it("asignar la emisora a una factura vieja SIN cambiar el número escribe y deja autor", async () => {
    selectQueue.push([{ ...madre, invoiceNumber: "F-1" }], [emisoraActiva], []);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_nuevo", "emi_1");
    expect(r.ok).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.set.issuingCompanyId).toBe("emi_1");
    expect(updates[0]!.set.invoiceRecordedBy).toBe("usr_nuevo");
    expect(updates[0]!.set.invoiceNumber).toBe("F-1");
  });
});

describe("registrarFactura — la fecha de factura", () => {
  it("anotar un número con emisora pero sin fecha → 422 fecha_factura_requerida y no escribe", async () => {
    selectQueue.push([madre], [emisoraActiva]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin", "emi_1");
    expect(r).toMatchObject({ ok: false, status: 422, code: "fecha_factura_requerida" });
    expect(updates).toHaveLength(0);
  });

  it("una fecha futura → 422 fecha_factura_invalida", async () => {
    // Mañana en UTC+: depende de la zona, así que se consulta la de la organización.
    selectQueue.push([madre], [{ timezone: "America/Montevideo" }], [emisoraActiva]);
    const { registrarFactura } = await import("@/server/facturacion");
    const manana = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin", "emi_1", manana);
    expect(r).toMatchObject({ ok: false, status: 422, code: "fecha_factura_invalida" });
    expect(updates).toHaveLength(0);
  });

  it("guarda la fecha como día (texto AAAA-MM-DD), sin hora ni zona", async () => {
    selectQueue.push([madre], [emisoraActiva], []);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_admin", "emi_1", "2026-10-05");
    expect(r.ok).toBe(true);
    expect(updates[0]!.set.invoiceDate).toBe("2026-10-05");
    if (r.ok) expect(r.factura.invoiceDate).toBe("2026-10-05");
  });

  it("FECHAR una factura vieja SIN cambiar el número escribe y deja autor", async () => {
    selectQueue.push([{ ...madre, invoiceNumber: "F-1", issuingCompanyId: "emi_1" }], []);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_nuevo", undefined, "2026-10-05");
    expect(r.ok).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.set.invoiceDate).toBe("2026-10-05");
    expect(updates[0]!.set.invoiceRecordedBy).toBe("usr_nuevo");
  });

  it("una factura vieja sin fecha guardada igual que estaba no se rechaza ni se toca", async () => {
    selectQueue.push([{ ...madre, invoiceNumber: "F-1", issuingCompanyId: "emi_1" }]);
    const { registrarFactura } = await import("@/server/facturacion");
    const r = await registrarFactura("org_1", "en_1", "F-1", "usr_otro");
    expect(r.ok).toBe(true);
    expect(updates).toHaveLength(0);
  });

  it("cambiar la fecha reestampa autor y fecha de carga, y nunca usa invoiceRecordedAt como fecha", async () => {
    selectQueue.push(
      [{ ...madre, invoiceNumber: "F-1", issuingCompanyId: "emi_1", invoiceDate: "2026-10-01", invoiceRecordedAt: new Date("2026-11-20T00:00:00Z") }],
      []
    );
    const { registrarFactura } = await import("@/server/facturacion");
    await registrarFactura("org_1", "en_1", "F-1", "usr_2", undefined, "2026-10-02");
    expect(updates[0]!.set.invoiceDate).toBe("2026-10-02");
    expect(updates[0]!.set.invoiceRecordedBy).toBe("usr_2");
  });
});

describe("registrarFacturaDeEmpresa — la fecha", () => {
  const fila = (id: string) => ({ id, companyId: "cia_1", cohortId: "coh_1", parentEnrollmentId: null });

  it("UNA fecha para todas las ventas que cubre la factura", async () => {
    selectQueue.push(
      [fila("en_1"), fila("en_2")],
      [madre], [emisoraActiva], [],
      [{ ...madre, id: "en_2" }], [emisoraActiva], []
    );
    const { registrarFacturaDeEmpresa } = await import("@/server/facturacion");
    const r = await registrarFacturaDeEmpresa("org_1", ["en_1", "en_2"], "F-5", "usr_admin", "emi_1", "2026-10-05");
    expect(r.ok).toBe(true);
    expect(updates.map((u) => u.set.invoiceDate)).toEqual(["2026-10-05", "2026-10-05"]);
  });

  it("sin fecha → 422 antes de escribir nada", async () => {
    selectQueue.push([fila("en_1"), fila("en_2")], [madre], [emisoraActiva]);
    const { registrarFacturaDeEmpresa } = await import("@/server/facturacion");
    const r = await registrarFacturaDeEmpresa("org_1", ["en_1", "en_2"], "F-5", "usr_admin", "emi_1");
    expect(r).toMatchObject({ ok: false, status: 422, code: "fecha_factura_requerida" });
    expect(updates).toHaveLength(0);
  });
});

describe("registrarFacturaDeEmpresa — una emisora para toda la factura", () => {
  const fila = (id: string) => ({ id, companyId: "cia_1", cohortId: "coh_1", parentEnrollmentId: null });

  it("aplica la MISMA emisora a todas las ventas que cubre la factura", async () => {
    selectQueue.push(
      [fila("en_1"), fila("en_2")],
      [madre], [emisoraActiva], [],
      [{ ...madre, id: "en_2" }], [emisoraActiva], []
    );
    const { registrarFacturaDeEmpresa } = await import("@/server/facturacion");
    const r = await registrarFacturaDeEmpresa("org_1", ["en_1", "en_2"], "F-5", "usr_admin", "emi_1", "2026-10-05");
    expect(r.ok).toBe(true);
    expect(updates.map((u) => u.set.issuingCompanyId)).toEqual(["emi_1", "emi_1"]);
  });

  it("sin emisora → 422 antes de escribir nada", async () => {
    selectQueue.push([fila("en_1"), fila("en_2")], [madre]);
    const { registrarFacturaDeEmpresa } = await import("@/server/facturacion");
    const r = await registrarFacturaDeEmpresa("org_1", ["en_1", "en_2"], "F-5", "usr_admin");
    expect(r).toMatchObject({ ok: false, status: 422, code: "emisora_requerida" });
    expect(updates).toHaveLength(0);
  });
});

describe("emisoraDeLosRecibos — derivada de la factura, sin campo propio", () => {
  it("con factura y emisora → su nombre", async () => {
    selectQueue.push([{ invoiceNumber: "F-1", nombre: "Flusor SA" }]);
    const { emisoraDeLosRecibos } = await import("@/server/facturacion");
    expect(await emisoraDeLosRecibos("org_1", "en_1")).toBe("Flusor SA");
  });

  it("sin factura todavía (el recibo se anotó antes) → «Sin asignar»", async () => {
    selectQueue.push([{ invoiceNumber: null, nombre: null }]);
    const { emisoraDeLosRecibos } = await import("@/server/facturacion");
    expect(await emisoraDeLosRecibos("org_1", "en_1")).toBe("Sin asignar");
  });

  it("factura vieja sin emisora → «Sin asignar»", async () => {
    selectQueue.push([{ invoiceNumber: "F-1", nombre: null }]);
    const { emisoraDeLosRecibos } = await import("@/server/facturacion");
    expect(await emisoraDeLosRecibos("org_1", "en_1")).toBe("Sin asignar");
  });
});

describe("registrarRecibo", () => {
  it("guarda el número del recibo del PAGO (DV-006 de 008), con autor, y nada más", async () => {
    selectQueue.push([{ id: "pay_1", voidedAt: null, receiptNumber: null }]);
    const { registrarRecibo } = await import("@/server/facturacion");
    const r = await registrarRecibo("org_1", "pay_1", " R-77 ", "usr_admin");

    expect(r.ok).toBe(true);
    const set = updates[0]!.set;
    expect(Object.keys(set).sort()).toEqual([...COLUMNAS_RECIBO].sort());
    expect(set.receiptNumber).toBe("R-77");
    expect(set.receiptRecordedBy).toBe("usr_admin");
  });

  it("un pago anulado no se toca → 409", async () => {
    selectQueue.push([{ id: "pay_1", voidedAt: new Date(), receiptNumber: null }]);
    const { registrarRecibo } = await import("@/server/facturacion");
    const r = await registrarRecibo("org_1", "pay_1", "R-1", "usr_admin");
    expect(r).toMatchObject({ ok: false, status: 409, code: "pago_anulado" });
    expect(updates).toHaveLength(0);
  });

  it("inexistente → 404", async () => {
    selectQueue.push([]);
    const { registrarRecibo } = await import("@/server/facturacion");
    const r = await registrarRecibo("org_1", "pay_x", "R-1", "usr_admin");
    expect(r).toMatchObject({ ok: false, status: 404 });
  });
});
