import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { STAFF_NOTICE_KINDS } from "@/lib/staff-notices";

/**
 * 2026-12-15 — Migración 0111: el aviso `disciplinas_sin_asignar` en `staff_notice`.
 * Re-ejecutable, y la lista del CHECK es la completa (la del código).
 */
const sql = readFileSync(path.join(process.cwd(), "drizzle", "0111_aviso_disciplinas_sin_asignar.sql"), "utf8");
const journal = JSON.parse(readFileSync(path.join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8")) as {
  entries: { idx: number; when: number; tag: string }[];
};

describe("0111 — aviso de disciplinas sin asignar", () => {
  it("el CHECK de tipos nombra TODOS los tipos del código (la última migración que lo reescribe)", () => {
    // 0111 dejó de nombrarlos todos cuando nacieron tipos nuevos (0114, 0118): la vigente es la última.
    const ultima = readFileSync(path.join(process.cwd(), "drizzle", "0118_aviso_inscripcion_comercial.sql"), "utf8");
    const check = ultima.slice(ultima.indexOf("staff_notice_kind_valid"), ultima.indexOf("staff_notice_subject_valid"));
    for (const k of STAFF_NOTICE_KINDS) expect(check, k).toContain(`'${k}'`);
  });

  it("el aviso cuelga de la especialización: exige cohort_id", () => {
    const subject = sql.slice(sql.indexOf("add constraint \"staff_notice_subject_valid\""));
    expect(subject).toMatch(/'disciplinas_sin_asignar'[\s\S]*"cohort_id" is not null/);
  });

  it("es re-ejecutable: reemplaza los CHECK solo si no tienen lo nuevo", () => {
    expect(sql.match(/not like '%disciplinas_sin_asignar%'/g)?.length).toBe(2);
    expect(sql).toContain("if not exists (select 1 from pg_constraint where conname = 'staff_notice_kind_valid')");
  });

  it("no toca roles ni tablas (sin RLS nueva: staff_notice ya la tiene)", () => {
    expect(sql).not.toMatch(/create table/i);
    expect(sql).not.toMatch(/update "role"/);
  });

  it("el journal la registra con un `when` mayor que el de la 0110", () => {
    const e110 = journal.entries.find((e) => e.tag === "0110_disciplinas_asignar")!;
    const e111 = journal.entries.find((e) => e.tag === "0111_aviso_disciplinas_sin_asignar");
    expect(e111).toBeDefined();
    expect(e111!.idx).toBe(e110.idx + 1);
    expect(e111!.when).toBeGreaterThan(e110.when);
  });
});
