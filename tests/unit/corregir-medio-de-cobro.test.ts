import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SYSTEM_ROLES, capabilitiesFor } from "@/lib/capabilities";

const leer = (ruta: string) => readFileSync(join(__dirname, "..", "..", ruta), "utf8");
const roles = (key: string) => SYSTEM_ROLES.find((r) => r.key === key)?.capabilities ?? [];

describe("la capacidad cobranza.medio", () => {
  it("la tienen Dirección y Administración, y nadie más de fábrica", () => {
    expect(roles("direccion")).toContain("cobranza.medio");
    expect(roles("administracion")).toContain("cobranza.medio");
    for (const key of ["coordinacion", "soporte", "ventas"]) {
      expect(roles(key), key).not.toContain("cobranza.medio");
    }
    expect(capabilitiesFor("owner")).toContain("cobranza.medio");
  });

  it("Administración sigue SIN anular ni corregir plata (cobranza.editar)", () => {
    expect(roles("administracion")).not.toContain("cobranza.editar");
  });
});

describe("la ruta de corrección", () => {
  const ruta = leer("src/app/api/payments/[id]/method/route.ts");

  it("pide cobranza.medio y no deja entrar monto, fecha ni cuota", () => {
    expect(ruta).toContain('"cobranza.medio"');
    expect(ruta).toContain(".strict()");
    expect(ruta).not.toMatch(/amount|paidAt|installmentId|currency/);
  });
});

describe("corregirMedioDePago", () => {
  const servidor = leer("src/server/billing.ts");
  const cuerpo = servidor.slice(servidor.indexOf("export async function corregirMedioDePago"));
  const fin = cuerpo.indexOf("export async function listPayments");

  it("solo escribe medio, banco y la nota de la corrección", () => {
    const set = cuerpo.slice(0, fin).match(/\.set\(\{([\s\S]*?)\}\)/)?.[1] ?? "";
    expect(set).toMatch(/method:/);
    expect(set).toMatch(/bank/);
    expect(set).toMatch(/notes:/);
    expect(set).not.toMatch(/amount|paidAt|installmentId|currency|voided/);
  });

  it("rechaza un pago anulado (409) y no lo toca", () => {
    expect(cuerpo.slice(0, fin)).toMatch(/voidedAt[\s\S]*409/);
  });
});

describe("la migración 0115", () => {
  const sql = leer("drizzle/0115_corregir_medio_de_cobro.sql");

  it("es re-ejecutable y reparte la capacidad a dirección y administración", () => {
    expect(sql).toContain("'direccion'");
    expect(sql).toContain("'administracion'");
    expect(sql.match(/not \("capabilities" @> jsonb_build_array\('cobranza.medio'\)\)/g)).toHaveLength(2);
  });
});
