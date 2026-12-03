import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 2026-12-03 — Migración 0109: la tabla de costos de un grupo (`cohort_cost`) y las
 * capacidades `costos.ver` / `costos.editar`. Re-ejecutable, con RLS, y solo para
 * Dirección y Administración, por llave.
 */
const sql = readFileSync(path.join(process.cwd(), "drizzle", "0109_costos_del_grupo.sql"), "utf8");

describe("0109 — costos del grupo", () => {
  it("la tabla nace con RLS y su política de aislamiento", () => {
    expect(sql).toContain('alter table "cohort_cost" enable row level security');
    expect(sql).toMatch(/create policy tenant_isolation on "cohort_cost"/);
    expect(sql).toContain('drop policy if exists tenant_isolation on "cohort_cost"');
  });

  it("es re-ejecutable: tabla e índices con if not exists", () => {
    expect(sql).not.toMatch(/create table "/);
    expect(sql).not.toMatch(/create (unique )?index "/);
    expect(sql).toContain('create table if not exists "cohort_cost"');
  });

  it("el monto es positivo y «Otro» lleva su detalle (restricciones de la base)", () => {
    expect(sql).toMatch(/"cohort_cost_amount_positive"[^)]*"amount" > 0/);
    expect(sql).toMatch(/"cohort_cost_otro_con_detalle"/);
  });

  it.each([
    ["direccion", "costos.ver"],
    ["direccion", "costos.editar"],
    ["administracion", "costos.ver"],
    ["administracion", "costos.editar"],
  ])("a %s se le da %s, por llave y sin repetir", (key, cap) => {
    const updates = [...sql.matchAll(/update "role"[\s\S]*?;/g)].map((m) => m[0]);
    const suyo = updates.find((u) => u.includes(`where "key" = '${key}'`) && u.includes(`jsonb_build_array('${cap}')`));
    expect(suyo, `${key} ${cap}`).toBeDefined();
    expect(suyo).toContain(`not ("capabilities" @> jsonb_build_array('${cap}'))`);
  });

  it("no se las da a ningún otro rol de sistema ni a los roles propios", () => {
    for (const key of ["coordinacion", "soporte", "ventas"]) expect(sql).not.toContain(`'${key}'`);
    expect(sql).not.toMatch(/"system" = false/);
  });
});
