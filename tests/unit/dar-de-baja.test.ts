import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  bajaSchema,
  decidirBaja,
  deudaVisible,
  importeEnJuego,
  planDeCuotasDeBaja,
  type CuotaParaBaja,
  type InscripcionParaBaja,
} from "@/lib/enrollment-withdraw";
import {
  estadoDeAcceso,
  referenciaDeCohorte,
  diaCalendario,
} from "@/lib/access-expiry";
import { conDeudaPorBaja, deudaVigente, inscripcionVigente } from "@/lib/db/enrollment-baja";
import { schema } from "@/lib/db";
import { cuentaParaLicenciasDelGrupo } from "@/lib/group-licenses";

/**
 * "Dar de baja": el alumno sale del grupo SIN borrar nada (pagos, notas,
 * certificados quedan) y deja de ver el contenido. La decisión, el plan de
 * cuotas y la regla de acceso son puros; el servidor los aplica.
 */

const TZ = "America/Montevideo";

function base(over: Partial<InscripcionParaBaja> = {}): InscripcionParaBaja {
  return {
    contacto: "Ana Pérez",
    grupo: "Revit 2026-1",
    tieneGrupo: true,
    esHija: false,
    esTaller: false,
    yaDeBaja: false,
    modulos: 0,
    ...over,
  };
}

const cuota = (id: string, amount: number, paid: number, canceledAt: Date | null = null): CuotaParaBaja => ({
  id,
  amount,
  paid,
  canceledAt,
});

describe("bajaSchema", () => {
  it("exige motivo de al menos 3 caracteres, recortado", () => {
    expect(bajaSchema.safeParse({ reason: "  ", pendingInstallments: "keep" }).success).toBe(false);
    expect(bajaSchema.safeParse({ reason: "ab", pendingInstallments: "keep" }).success).toBe(false);
    const ok = bajaSchema.parse({ reason: "  Se mudó  ", pendingInstallments: "cancel" });
    expect(ok.reason).toBe("Se mudó");
  });

  it("el modo de las cuotas es obligatorio y solo cancel | keep", () => {
    expect(bajaSchema.safeParse({ reason: "Se mudó" }).success).toBe(false);
    expect(bajaSchema.safeParse({ reason: "Se mudó", pendingInstallments: "borrar" }).success).toBe(false);
  });

  it("no acepta campos de más (strict)", () => {
    expect(bajaSchema.safeParse({ reason: "Se mudó", pendingInstallments: "keep", id: "x" }).success).toBe(false);
  });
});

describe("decidirBaja", () => {
  it("una inscripción común de un grupo se puede dar de baja, con o sin historial", () => {
    const d = decidirBaja(base());
    expect(d.ok).toBe(true);
  });

  it("ya dada de baja: 409, no se vuelve a dar", () => {
    const d = decidirBaja(base({ yaDeBaja: true }));
    expect(d).toMatchObject({ ok: false, status: 409, code: "ya_de_baja" });
  });

  it("el lead general (sin grupo) no es una cursada: 422", () => {
    expect(decidirBaja(base({ tieneGrupo: false }))).toMatchObject({
      ok: false,
      status: 422,
      code: "no_es_de_un_grupo",
    });
  });

  it("un módulo hijo se da de baja desde la inscripción a la especialización", () => {
    const d = decidirBaja(base({ esHija: true }));
    expect(d).toMatchObject({ ok: false, status: 422, code: "es_un_modulo" });
    expect(d.ok ? "" : d.motivo).toContain("especialización");
  });

  it("un taller se gestiona desde Talleres", () => {
    expect(decidirBaja(base({ esTaller: true }))).toMatchObject({ ok: false, code: "es_un_taller" });
  });
});

describe("planDeCuotasDeBaja — modo keep", () => {
  it("no toca ninguna cuota y el saldo sigue siendo deuda", () => {
    const plan = planDeCuotasDeBaja([cuota("a", 10000, 0), cuota("b", 10000, 4000)], "keep");
    expect(plan.cancelar).toEqual([]);
    expect(plan.importeAnulado).toBe(0);
    expect(plan.importeQueda).toBe(16000);
  });
});

describe("planDeCuotasDeBaja — modo cancel", () => {
  it("anula las cuotas sin pagar enteras", () => {
    const plan = planDeCuotasDeBaja([cuota("a", 10000, 0), cuota("b", 10000, 0)], "cancel");
    expect(plan.cancelar).toEqual(["a", "b"]);
    expect(plan.importeAnulado).toBe(20000);
    expect(plan.importeQueda).toBe(0);
  });

  it("una cuota pagada entera no se toca", () => {
    const plan = planDeCuotasDeBaja([cuota("a", 10000, 10000), cuota("b", 10000, 0)], "cancel");
    expect(plan.cancelar).toEqual(["b"]);
    expect(plan.importeAnulado).toBe(10000);
  });

  it("una cuota con pago parcial se anula: lo pagado queda en sus pagos y solo el resto deja de deberse", () => {
    const plan = planDeCuotasDeBaja([cuota("a", 10000, 3000)], "cancel");
    expect(plan.cancelar).toEqual(["a"]);
    expect(plan.importeAnulado).toBe(7000);
    expect(plan.importeQueda).toBe(0);
  });

  it("las ya anuladas (refinanciación) no cuentan ni se vuelven a anular", () => {
    const antes = new Date("2026-01-01T00:00:00Z");
    const plan = planDeCuotasDeBaja([cuota("a", 10000, 0, antes), cuota("b", 5000, 0)], "cancel");
    expect(plan.cancelar).toEqual(["b"]);
    expect(plan.importeAnulado).toBe(5000);
  });

  it("sin cuotas: nada que anular", () => {
    expect(planDeCuotasDeBaja([], "cancel")).toEqual({ cancelar: [], importeAnulado: 0, importeQueda: 0 });
  });

  it("un pago de más no resta del total (saldo nunca negativo) y todo es entero", () => {
    const plan = planDeCuotasDeBaja([cuota("a", 10000, 12000), cuota("b", 5000, 0)], "keep");
    expect(plan.importeQueda).toBe(5000);
    expect(Number.isInteger(plan.importeQueda)).toBe(true);
  });
});

describe("importeEnJuego (lo que muestra el diálogo)", () => {
  it("suma lo que falta de las cuotas y de una venta sin plan", () => {
    expect(importeEnJuego({ pendiente: 12000, ventaSinPlan: 0 })).toBe(12000);
    expect(importeEnJuego({ pendiente: 0, ventaSinPlan: 9000 })).toBe(9000);
    expect(importeEnJuego({ pendiente: 0, ventaSinPlan: 0 })).toBe(0);
  });
});

describe("deudaVisible — quién cuenta en Cobros / morosidad / Facturación", () => {
  it("una inscripción vigente siempre cuenta", () => {
    expect(deudaVisible({ withdrawnAt: null, withdrawnDebt: null })).toBe(true);
  });
  it("de baja con cuotas dejadas pendientes: la deuda se sigue viendo y cobrando", () => {
    expect(deudaVisible({ withdrawnAt: new Date(), withdrawnDebt: "kept" })).toBe(true);
  });
  it("de baja con cuotas anuladas: no hay deuda que mostrar", () => {
    expect(deudaVisible({ withdrawnAt: new Date(), withdrawnDebt: "cancelled" })).toBe(false);
  });
});

describe("acceso: una baja es un acceso vencido (único lugar que lo decide)", () => {
  const now = new Date("2026-03-10T15:00:00Z");

  it("sin baja, todo como antes", () => {
    const e = estadoDeAcceso({ referencia: "2026-06-30", override: null }, now, TZ);
    expect(e.vencido).toBe(false);
    expect(e.origen).toBe("calculado");
  });

  it("de baja: vencido aunque la cohorte no haya terminado ni haya fecha manual", () => {
    const e = estadoDeAcceso(
      { referencia: "2026-06-30", override: "2026-12-31", withdrawnAt: new Date("2026-03-09T12:00:00Z") },
      now,
      TZ
    );
    expect(e.vencido).toBe(true);
    expect(e.origen).toBe("baja");
    expect(e.terminaEn).toBe("2026-03-09T12:00:00.000Z");
  });

  it("de baja y sin fecha de referencia (no vencía nunca): igual vencido", () => {
    const e = estadoDeAcceso({ referencia: null, override: null, withdrawnAt: new Date("2026-03-01T00:00:00Z") }, now, TZ);
    expect(e.vencido).toBe(true);
  });

  it("una prórroga aprobada no resucita una baja", () => {
    const e = estadoDeAcceso(
      { referencia: "2026-02-01", override: null, prorroga: "2026-09-01", withdrawnAt: new Date("2026-03-01T00:00:00Z") },
      now,
      TZ
    );
    expect(e.vencido).toBe(true);
  });

  it("referenciaDeCohorte no cambia (sanity)", () => {
    expect(
      referenciaDeCohorte({ id: "c", endDate: new Date("2026-05-02T00:00:00Z"), lastClassDate: null })
    ).toBe(diaCalendario(new Date("2026-05-02T00:00:00Z")));
  });
});

describe("licencias del grupo", () => {
  const base = { archived: false, hadOwnLicense: false, parentHadOwnLicense: false };
  it("una baja ya no cuenta para las licencias del grupo (se liberan al sincronizar)", () => {
    expect(cuentaParaLicenciasDelGrupo(base)).toBe(true);
    expect(cuentaParaLicenciasDelGrupo({ ...base, withdrawn: true })).toBe(false);
    expect(cuentaParaLicenciasDelGrupo({ ...base, withdrawn: false })).toBe(true);
  });
});

describe("SQL de las lecturas", () => {
  const dialect = new PgDialect();

  it("inscripcionVigente = withdrawn_at IS NULL", () => {
    expect(dialect.sqlToQuery(inscripcionVigente()).sql).toBe('"enrollment"."withdrawn_at" is null');
  });

  it("conDeudaPorBaja = baja con cuotas anuladas (para sacarla de las deudas)", () => {
    const q = dialect.sqlToQuery(conDeudaPorBaja());
    expect(q.sql).toContain('"enrollment"."withdrawn_at" is not null');
    expect(q.sql).toContain('"enrollment"."withdrawn_debt" = $1');
    expect(q.params).toEqual(["cancelled"]);
  });

  it("deudaVigente = sin baja, o baja con cuotas dejadas pendientes (nunca excluye por NULL)", () => {
    const q = dialect.sqlToQuery(deudaVigente());
    expect(q.sql).toContain('"enrollment"."withdrawn_at" is null');
    expect(q.sql).toContain('"enrollment"."withdrawn_debt" <> $1');
    expect(q.sql).toContain(" or ");
    expect(q.params).toEqual(["cancelled"]);
  });

  it("el esquema tiene las columnas de la baja", () => {
    expect(schema.enrollment.withdrawnAt).toBeDefined();
    expect(schema.enrollment.withdrawnBy).toBeDefined();
    expect(schema.enrollment.withdrawnReason).toBeDefined();
    expect(schema.enrollment.withdrawnDebt).toBeDefined();
  });
});
