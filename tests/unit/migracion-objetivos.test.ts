import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 2026-12-03 — Migración 0107: objetivo de facturación (`billing_goal`), cotizaciones
 * (`fx_rate`) y la capacidad `objetivos.editar`. Re-ejecutable y con RLS.
 */
const sql = readFileSync(path.join(process.cwd(), "drizzle", "0107_objetivo_de_facturacion.sql"), "utf8");

describe("0107 — objetivo de facturación", () => {
  it.each(["billing_goal", "fx_rate"])("%s nace con RLS y su política de aislamiento", (tabla) => {
    expect(sql).toContain(`alter table "${tabla}" enable row level security`);
    expect(sql).toMatch(new RegExp(`create policy tenant_isolation on "${tabla}"`));
  });

  it("es re-ejecutable: tablas e índices con if not exists, política con drop previo", () => {
    expect(sql).not.toMatch(/create table "/);
    expect(sql).not.toMatch(/create (unique )?index "/);
    expect(sql).toContain('drop policy if exists tenant_isolation on "billing_goal"');
    expect(sql).toContain('drop policy if exists tenant_isolation on "fx_rate"');
  });

  it("un solo objetivo por año y una sola cotización por moneda y día", () => {
    expect(sql).toMatch(/unique index if not exists "billing_goal_org_year_uq"[^;]*"organization_id","year"/);
    expect(sql).toMatch(/unique index if not exists "fx_rate_org_currency_date_uq"[^;]*"organization_id","currency","rate_date"/);
  });

  it("la capacidad va a Dirección por llave y a los roles propios que ya configuraban", () => {
    expect(sql).toContain("jsonb_build_array('objetivos.editar')");
    expect(sql).toContain(`where "key" = 'direccion'`);
    expect(sql).toMatch(/"system" = false/);
    expect(sql).toMatch(/"capabilities" @> jsonb_build_array\('configuracion\.editar'\)/);
  });

  it("no toca a ningún otro rol de sistema por llave", () => {
    for (const key of ["coordinacion", "soporte", "administracion", "ventas"]) {
      expect(sql).not.toContain(`'${key}'`);
    }
  });
});
