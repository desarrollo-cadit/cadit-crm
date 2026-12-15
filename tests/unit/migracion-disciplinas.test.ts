import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 2026-12-15 — Migración 0110: la capacidad `disciplinas.asignar` (bifurcación de una
 * especialización). Re-ejecutable, por llave, solo Dirección y Coordinación, y sin
 * tablas nuevas (una bifurcación es la misma `position` en módulos hermanos).
 */
const sql = readFileSync(path.join(process.cwd(), "drizzle", "0110_disciplinas_asignar.sql"), "utf8");
const journal = JSON.parse(readFileSync(path.join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8")) as {
  entries: { idx: number; when: number; tag: string }[];
};

describe("0110 — disciplinas.asignar", () => {
  it.each([["direccion"], ["coordinacion"]])("a %s se le da, por llave y sin repetir", (key) => {
    const updates = [...sql.matchAll(/update "role"[\s\S]*?;/g)].map((m) => m[0]);
    const suyo = updates.find(
      (u) => u.includes(`where "key" = '${key}'`) && u.includes("jsonb_build_array('disciplinas.asignar')")
    );
    expect(suyo, key).toBeDefined();
    expect(suyo).toContain(`not ("capabilities" @> jsonb_build_array('disciplinas.asignar'))`);
  });

  it("no se la da a ningún otro rol ni a los roles propios, y no crea tablas", () => {
    for (const key of ["administracion", "soporte", "ventas"]) expect(sql).not.toContain(`'${key}'`);
    expect(sql).not.toMatch(/"system" = false/);
    expect(sql).not.toMatch(/create table|alter table/i);
  });

  it("el diario la registra con un `when` mayor que el de la anterior", () => {
    const i = journal.entries.findIndex((e) => e.tag === "0110_disciplinas_asignar");
    expect(i).toBeGreaterThan(0);
    expect(journal.entries[i]!.when).toBeGreaterThan(journal.entries[i - 1]!.when);
  });
});
