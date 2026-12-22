import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { capabilitiesFor, SYSTEM_ROLES } from "@/lib/capabilities";
import {
  armarAvisoNota,
  notaBodySchema,
  notaIdDe,
  ordenarNotas,
  sujetoDeNota,
} from "@/lib/notas-de-cobro";
import { recordatorioQueToca } from "@/lib/recordatorios-aviso";
import { claveDeAviso, columnasDelSujeto, sujetoDeRegistro } from "@/lib/staff-notices";

const nota = (o: Partial<{ dueDate: string | null; createdAt: string; doneAt: string | null }>) => ({
  dueDate: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  doneAt: null,
  ...o,
});

describe("notaBodySchema", () => {
  it("acepta una nota sin fecha (la promesa es opcional)", () => {
    const r = notaBodySchema.parse({ body: "  Pagará en 2 facturas  " });
    expect(r).toEqual({ body: "Pagará en 2 facturas", dueDate: null });
  });

  it("acepta una fecha real y rechaza una inventada o vacía de texto", () => {
    expect(notaBodySchema.parse({ body: "x", dueDate: "2027-03-15" }).dueDate).toBe("2027-03-15");
    expect(notaBodySchema.safeParse({ body: "x", dueDate: "2027-02-30" }).success).toBe(false);
    expect(notaBodySchema.safeParse({ body: "   " }).success).toBe(false);
    expect(notaBodySchema.safeParse({ body: "x".repeat(1001) }).success).toBe(false);
  });
});

describe("ordenarNotas", () => {
  it("promesas pendientes primero (la más próxima arriba), después lo demás, lo nuevo arriba", () => {
    const orden = ordenarNotas([
      { id: "sinFecha", ...nota({ createdAt: "2026-12-10T10:00:00.000Z" }) },
      { id: "marzo", ...nota({ dueDate: "2027-03-15" }) },
      { id: "enero", ...nota({ dueDate: "2027-01-10" }) },
      { id: "cumplida", ...nota({ dueDate: "2026-12-05", doneAt: "2026-12-06T10:00:00.000Z" }) },
      { id: "sinFechaVieja", ...nota({ createdAt: "2026-11-01T10:00:00.000Z" }) },
    ]).map((n) => n.id);
    expect(orden).toEqual(["enero", "marzo", "sinFecha", "cumplida", "sinFechaVieja"]);
  });
});

describe("el aviso del día de la promesa", () => {
  it("la llave lleva la nota y el día: mover la fecha reabre el aviso", () => {
    const a = sujetoDeNota("enr_1", "bnt_1", "2027-03-15");
    const b = sujetoDeNota("enr_1", "bnt_1", "2027-03-20");
    expect(claveDeAviso(a)).toBe("nota_de_cobro:enr_1:bnt_1:2027-03-15");
    expect(claveDeAviso(a)).not.toBe(claveDeAviso(b));
    expect(notaIdDe(a)).toBe("bnt_1");
  });

  it("cuelga de la venta (enrollment_id) y la fila vuelve a ser el mismo sujeto", () => {
    const s = sujetoDeNota("enr_1", "bnt_1", "2027-03-15");
    expect(columnasDelSujeto(s)).toMatchObject({ enrollmentId: "enr_1", cohortId: null, contactId: null });
    expect(sujetoDeRegistro({ kind: "nota_de_cobro", enrollmentId: "enr_1", dedupKey: claveDeAviso(s), cohortId: null, paymentId: null, periodKey: null })).toEqual(s);
    expect(sujetoDeRegistro({ kind: "nota_de_cobro", enrollmentId: null, dedupKey: claveDeAviso(s), cohortId: null, paymentId: null, periodKey: null })).toBeNull();
  });

  it("usa el mismo horario que los recordatorios: el día, desde las 08:00 de la academia", () => {
    const tz = "America/Montevideo";
    const r = { dueDate: "2027-03-15", doneAt: null, createdAt: new Date("2027-03-01T12:00:00Z") };
    expect(recordatorioQueToca(r, new Date("2027-03-15T10:00:00Z"), tz)).toBe(false); // 07:00 Montevideo, todavía no
    expect(recordatorioQueToca(r, new Date("2027-03-15T11:00:00Z"), tz)).toBe(true); // 08:00 en punto
    expect(recordatorioQueToca(r, new Date("2027-03-15T12:00:00Z"), tz)).toBe(true); // 09:00, un servidor apagado se pone al día
    expect(recordatorioQueToca(r, new Date("2027-03-14T12:00:00Z"), tz)).toBe(false); // el día antes
    expect(recordatorioQueToca({ ...r, doneAt: new Date() }, new Date("2027-03-15T12:00:00Z"), tz)).toBe(false);
  });

  it("el correo escapa el texto y no inventa filas vacías", () => {
    const { subject, html } = armarAvisoNota({
      alumno: "Ana <b>Pérez</b>",
      curso: null,
      cohorte: null,
      nota: "Pagará 1 en marzo\ny otra después",
      dueDate: "2027-03-15",
      autor: null,
      baseUrl: "https://crm.example.com/",
    });
    expect(subject).toBe("Nota de cobranza para hoy: Ana <b>Pérez</b>");
    expect(html).not.toContain("<b>Pérez</b>");
    expect(html).toContain("Pagará 1 en marzo<br>y otra después");
    expect(html).toContain("15/03/2027");
    expect(html).not.toContain("Escrita por");
    expect(html).toContain("https://crm.example.com/cobros");
  });
});

describe("la capacidad facturacion.notas", () => {
  const roles = (key: string) => SYSTEM_ROLES.find((r) => r.key === key)?.capabilities ?? [];

  it("la tienen Dirección y Administración, y nadie más de fábrica", () => {
    expect(roles("direccion")).toContain("facturacion.notas");
    expect(roles("administracion")).toContain("facturacion.notas");
    for (const key of ["coordinacion", "soporte", "ventas"]) {
      expect(roles(key), key).not.toContain("facturacion.notas");
    }
    expect(capabilitiesFor("soporte")).not.toContain("facturacion.notas");
    expect(capabilitiesFor("owner")).toContain("facturacion.notas");
  });
});

describe("migración 0114", () => {
  const sql = readFileSync(join(process.cwd(), "drizzle", "0114_notas_de_cobro.sql"), "utf8");

  it("la tabla nace con RLS y la política de aislamiento", () => {
    expect(sql).toMatch(/alter table "billing_note" enable row level security/i);
    expect(sql).toMatch(/create policy tenant_isolation on "billing_note"/i);
  });

  it("agrega el tipo de aviso a los dos CHECK de staff_notice, colgado de la venta", () => {
    expect(sql).toMatch(/staff_notice_kind_valid/);
    expect(sql).toMatch(/staff_notice_subject_valid/);
    expect(sql).toMatch(/"kind" in \('inscripcion_nueva', 'nota_de_cobro'\) and "enrollment_id" is not null/);
  });

  it("la capacidad se reparte sin repetirla (re-ejecutable)", () => {
    expect(sql.match(/not \("capabilities" @> jsonb_build_array\('facturacion.notas'\)\)/g)).toHaveLength(2);
  });
});
