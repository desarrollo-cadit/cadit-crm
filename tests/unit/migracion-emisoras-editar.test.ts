import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 2026-12-03 — Migración 0106: `emisoras.editar` (Nuestras empresas) con
 * capacidad propia. Nadie pierde nada: la reciben Dirección y los roles propios
 * que hoy configuran la instancia (`configuracion.editar`).
 */
const sql = readFileSync(path.join(process.cwd(), "drizzle", "0106_emisoras_editar.sql"), "utf8");

describe("0106 — emisoras.editar", () => {
  it("la capacidad va a Dirección, por llave y sin repetir", () => {
    expect(sql).toContain(`jsonb_build_array('emisoras.editar')`);
    expect(sql).toContain(`where "key" = 'direccion'`);
    expect(sql).toMatch(/not \("capabilities" @> jsonb_build_array\('emisoras\.editar'\)\)/);
  });

  it("los roles propios que ya podían configurar la instancia no pierden el acceso", () => {
    expect(sql).toMatch(/"system" = false/);
    expect(sql).toMatch(/"capabilities" @> jsonb_build_array\('configuracion\.editar'\)/);
  });

  it("no toca a Coordinación ni a ningún otro rol de sistema por llave", () => {
    for (const key of ["coordinacion", "soporte", "administracion", "ventas"]) {
      expect(sql).not.toContain(`'${key}'`);
    }
  });
});
