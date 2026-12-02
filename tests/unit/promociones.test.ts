import { describe, expect, it } from "vitest";
import {
  aplicaAlCurso,
  hoyEnZona,
  leyendaDePromo,
  precioVigente,
  promocionSchema,
  vigenteEn,
  type CursoDePrecio,
  type Promocion,
} from "@/lib/promociones";

/**
 * Promociones: la regla pura del precio vigente. Lo que más importa y por eso se
 * fija acá: el ÚLTIMO DÍA es inclusivo ("hasta el 14/12" vale el 14, no el 15),
 * gana la promo que más ahorra sin acumular, el precio nunca baja de cero y un
 * descuento fijo no cruza monedas.
 */

const CURSO: CursoDePrecio = { id: "crs_1", categoryId: "cat_1", kind: "curso" };

function promo(over: Partial<Promocion> = {}): Promocion {
  return {
    id: "promo_1",
    name: "Cyber",
    kind: "percent",
    discountPct: 30,
    discountAmount: null,
    currency: null,
    scope: "all",
    categoryId: null,
    courseIds: [],
    startDate: "2026-12-01",
    endDate: "2026-12-14",
    active: true,
    ...over,
  };
}

const precio = (promociones: Promocion[], hoy: string, over: Partial<Parameters<typeof precioVigente>[0]> = {}) =>
  precioVigente({ lista: 1000000, moneda: "UYU", curso: CURSO, promociones, hoy, ...over });

describe("vigencia por día de calendario inclusivo", () => {
  it("el último día todavía vale (14/12) y el siguiente ya no (15/12)", () => {
    const p = promo();
    expect(vigenteEn(p, "2026-12-14")).toBe(true);
    expect(vigenteEn(p, "2026-12-15")).toBe(false);
  });

  it("el primer día vale y el anterior no", () => {
    const p = promo();
    expect(vigenteEn(p, "2026-12-01")).toBe(true);
    expect(vigenteEn(p, "2026-11-30")).toBe(false);
  });

  it("una promoción desactivada no vale aunque esté en fecha", () => {
    expect(vigenteEn(promo({ active: false }), "2026-12-05")).toBe(false);
  });

  it("el día se mide en la zona de la organización, no en UTC", () => {
    // 15/12 01:30 UTC sigue siendo 14/12 22:30 en Montevideo (UTC−3).
    const instante = new Date("2026-12-15T01:30:00Z");
    expect(hoyEnZona(instante, "America/Montevideo")).toBe("2026-12-14");
    expect(precio([promo()], hoyEnZona(instante, "America/Montevideo"))?.promotion?.id).toBe("promo_1");
    // Con el día UTC (15/12) la promo ya habría vencido: ese es el error que se evita.
    expect(precio([promo()], instante.toISOString().slice(0, 10))?.promotion).toBeNull();
  });
});

describe("precioVigente", () => {
  it("porcentaje: descuenta y informa el porcentaje", () => {
    const r = precio([promo()], "2026-12-05")!;
    expect(r).toMatchObject({ list: 1000000, final: 700000, saved: 300000, discountPct: 30, currency: "UYU" });
    expect(r.promotion?.id).toBe("promo_1");
  });

  it("monto fijo en la misma moneda", () => {
    const fija = promo({ kind: "fixed", discountPct: null, discountAmount: 150000, currency: "UYU" });
    const r = precio([fija], "2026-12-05")!;
    expect(r).toMatchObject({ final: 850000, saved: 150000, discountPct: 15 });
  });

  it("monto fijo en otra moneda se ignora (no se convierte)", () => {
    const enDolares = promo({ kind: "fixed", discountPct: null, discountAmount: 5000, currency: "USD" });
    const r = precio([enDolares], "2026-12-05")!;
    expect(r.promotion).toBeNull();
    expect(r.final).toBe(r.list);
  });

  it("un porcentaje aplica a cualquier moneda", () => {
    const r = precio([promo()], "2026-12-05", { lista: 400000000, moneda: "PYG" })!;
    expect(r).toMatchObject({ final: 280000000, currency: "PYG" });
  });

  it("nunca baja de cero", () => {
    const enorme = promo({ kind: "fixed", discountPct: null, discountAmount: 99999999, currency: "UYU" });
    const r = precio([enorme], "2026-12-05")!;
    expect(r.final).toBe(0);
    expect(r.saved).toBe(r.list);
  });

  it("gana la que más ahorra y NO se acumulan", () => {
    const treinta = promo({ id: "promo_a", discountPct: 30 });
    const veinte = promo({ id: "promo_b", discountPct: 20 });
    const fija = promo({ id: "promo_c", kind: "fixed", discountPct: null, discountAmount: 350000, currency: "UYU" });
    expect(precio([veinte, treinta], "2026-12-05")?.promotion?.id).toBe("promo_a");
    // La fija (350.000) ahorra más que el 30% (300.000): gana ella, sola.
    const r = precio([treinta, fija, veinte], "2026-12-05")!;
    expect(r.promotion?.id).toBe("promo_c");
    expect(r.final).toBe(650000);
  });

  it("con igual ahorro gana la que vence antes, y después el id", () => {
    const larga = promo({ id: "promo_z", endDate: "2026-12-31" });
    const corta = promo({ id: "promo_y", endDate: "2026-12-14" });
    expect(precio([larga, corta], "2026-12-05")?.promotion?.id).toBe("promo_y");
    const a = promo({ id: "promo_a" });
    const b = promo({ id: "promo_b" });
    expect(precio([b, a], "2026-12-05")?.promotion?.id).toBe("promo_a");
  });

  it("una vencida no compite con una vigente", () => {
    const vieja = promo({ id: "promo_old", discountPct: 90, startDate: "2026-10-01", endDate: "2026-10-31" });
    expect(precio([vieja, promo()], "2026-12-05")?.promotion?.id).toBe("promo_1");
  });

  it("los guaraníes quedan en unidades enteras", () => {
    const r = precio([promo({ discountPct: 33 })], "2026-12-05", { lista: 100001, moneda: "PYG" })!;
    expect(r.final % 100).toBe(0);
  });

  it("sin precio de lista no hay precio (no es cero)", () => {
    expect(precio([promo()], "2026-12-05", { lista: null })).toBeNull();
    expect(precio([promo()], "2026-12-05", { lista: 0 })).toBeNull();
  });

  it("sin promoción aplicable devuelve la lista tal cual", () => {
    const r = precio([], "2026-12-05")!;
    expect(r).toMatchObject({ final: 1000000, saved: 0, discountPct: null, promotion: null });
  });
});

describe("alcance", () => {
  it("todos: cualquier curso, pero no módulos ni talleres", () => {
    const p = promo();
    expect(aplicaAlCurso(p, CURSO)).toBe(true);
    expect(aplicaAlCurso(p, { ...CURSO, kind: "modulo" })).toBe(false);
    expect(aplicaAlCurso(p, { ...CURSO, kind: "taller" })).toBe(false);
  });

  it("categoría: solo los de esa categoría", () => {
    const p = promo({ scope: "category", categoryId: "cat_1" });
    expect(aplicaAlCurso(p, CURSO)).toBe(true);
    expect(aplicaAlCurso(p, { ...CURSO, categoryId: "cat_2" })).toBe(false);
    expect(aplicaAlCurso(p, { ...CURSO, categoryId: null })).toBe(false);
  });

  it("una categoría borrada (null) no aplica a nada", () => {
    const p = promo({ scope: "category", categoryId: null });
    expect(aplicaAlCurso(p, { ...CURSO, categoryId: null })).toBe(false);
  });

  it("cursos puntuales: solo los elegidos", () => {
    const p = promo({ scope: "courses", courseIds: ["crs_1", "crs_9"] });
    expect(aplicaAlCurso(p, CURSO)).toBe(true);
    expect(aplicaAlCurso(p, { ...CURSO, id: "crs_2" })).toBe(false);
  });
});

describe("promocionSchema (formulario de Configuración)", () => {
  const base = {
    name: "  Cyber Uruguay ",
    kind: "percent",
    discountPct: 30,
    scope: "all",
    startDate: "2026-12-01",
    endDate: "2026-12-14",
  };

  it("normaliza: recorta el nombre y deja en null lo que no corresponde", () => {
    const r = promocionSchema.parse({ ...base, discountAmount: 5000, currency: "UYU", categoryId: "cat_1", courseIds: ["x"] });
    expect(r).toMatchObject({
      name: "Cyber Uruguay",
      discountPct: 30,
      discountAmount: null,
      currency: null,
      categoryId: null,
      courseIds: [],
      active: true,
    });
  });

  it("porcentaje sin número y monto fijo sin moneda se rechazan", () => {
    expect(promocionSchema.safeParse({ ...base, discountPct: null }).success).toBe(false);
    expect(promocionSchema.safeParse({ ...base, kind: "fixed", discountPct: null, discountAmount: 1000 }).success).toBe(false);
    expect(
      promocionSchema.safeParse({ ...base, kind: "fixed", discountPct: null, discountAmount: 1000, currency: "UYU" }).success
    ).toBe(true);
  });

  it("el porcentaje va de 1 a 99", () => {
    expect(promocionSchema.safeParse({ ...base, discountPct: 100 }).success).toBe(false);
    expect(promocionSchema.safeParse({ ...base, discountPct: 0 }).success).toBe(false);
  });

  it("el último día no puede ser anterior al primero y las fechas tienen que existir", () => {
    expect(promocionSchema.safeParse({ ...base, endDate: "2026-11-30" }).success).toBe(false);
    expect(promocionSchema.safeParse({ ...base, endDate: "2026-02-30" }).success).toBe(false);
    expect(promocionSchema.safeParse({ ...base, startDate: "2026-12-14" }).success).toBe(true);
  });

  it("categoría y cursos exigen su elección", () => {
    expect(promocionSchema.safeParse({ ...base, scope: "category" }).success).toBe(false);
    expect(promocionSchema.safeParse({ ...base, scope: "courses", courseIds: [] }).success).toBe(false);
    const r = promocionSchema.parse({ ...base, scope: "courses", courseIds: ["a", "a", "b"] });
    expect(r.courseIds).toEqual(["a", "b"]);
  });

  it("el enlace del botón tiene que ser http(s): jamás javascript:", () => {
    expect(promocionSchema.safeParse({ ...base, ctaUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(promocionSchema.safeParse({ ...base, ctaUrl: "https://cadit.com.uy/cyber" }).success).toBe(true);
  });
});

describe("leyendaDePromo", () => {
  it("arma el aviso del formulario de inscripción", () => {
    expect(leyendaDePromo("Cyber", 30, "2026-12-14")).toBe("Promo Cyber −30% hasta 14/12");
    expect(leyendaDePromo("Cyber", null, "2026-12-14")).toBe("Promo Cyber hasta 14/12");
  });
});
