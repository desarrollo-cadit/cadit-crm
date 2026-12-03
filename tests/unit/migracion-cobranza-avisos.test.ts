import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 2026-12-03 — Migración 0108: la capacidad `cobranza.avisos` (pagos próximos a
 * vencer en «Para resolver»). Solo Administración y Dirección, por llave; ningún
 * rol propio la recibe solo.
 */
const sql = readFileSync(path.join(process.cwd(), "drizzle", "0108_cobranza_avisos.sql"), "utf8");

describe("0108 — cobranza.avisos", () => {
  it.each(["direccion", "administracion"])("se la da a %s, por llave y sin repetir", (key) => {
    const updates = [...sql.matchAll(/update "role"[\s\S]*?;/g)].map((m) => m[0]);
    const suyo = updates.find((u) => u.includes(`where "key" = '${key}'`));
    expect(suyo, key).toBeDefined();
    expect(suyo).toContain("jsonb_build_array('cobranza.avisos')");
    expect(suyo).toMatch(/not \("capabilities" @> jsonb_build_array\('cobranza\.avisos'\)\)/);
  });

  it("no se la da a ningún otro rol de sistema ni a los roles propios", () => {
    for (const key of ["coordinacion", "soporte", "ventas"]) expect(sql).not.toContain(`'${key}'`);
    expect(sql).not.toMatch(/"system" = false/);
  });
});
