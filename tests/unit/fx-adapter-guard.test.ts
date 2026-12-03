import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 2026-12-03 (constitución 1.11.0, principio II) — Las cotizaciones de moneda
 * viven SOLO en `src/lib/fx`. Mismo espíritu que `zoom-adapter-guard.test.ts`:
 * la regla se rompe con un `fetch` rapidito en otro módulo y no se nota hasta
 * que el dominio quedó acoplado a un servicio externo.
 */
const SRC = path.join(process.cwd(), "src");
const ADAPTER = path.join(SRC, "lib", "fx");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|js|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

const dentro = (file: string, dir: string) => file.startsWith(dir + path.sep);
const rel = (f: string) => path.relative(process.cwd(), f).replace(/\\/g, "/");

describe("Frankfurter solo en src/lib/fx", () => {
  it("el adaptador existe y tiene su punto de entrada", () => {
    expect(existsSync(path.join(ADAPTER, "index.ts"))).toBe(true);
  });

  it("ninguna URL de Frankfurter fuera del adaptador", () => {
    const culpables = walk(SRC)
      .filter((f) => !dentro(f, ADAPTER))
      .filter((f) => /frankfurter/i.test(readFileSync(f, "utf8")))
      .map(rel)
      // `env.ts` DECLARA la variable; no llama a nadie. Los comentarios que
      // nombran la fuente tampoco: lo que se prohíbe es una URL o un fetch.
      .filter((f) => f !== "src/lib/env.ts")
      .filter((f) => /https?:\/\/[^\s"'`]*frankfurter|FX_API_BASE_URL/i.test(readFileSync(path.join(process.cwd(), f), "utf8")));
    expect(culpables, `Frankfurter fuera del adaptador: ${culpables.join(", ")}`).toEqual([]);
  });

  it("el adaptador es de SOLO LECTURA: sin verbos de escritura ni métodos distintos de GET", () => {
    for (const f of walk(ADAPTER)) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/export\s+(?:async\s+)?function\*?\s+(\w+)/g)) {
        expect(m[1], rel(f)).not.toMatch(/^(create|update|delete|patch|post|remove|put)/i);
      }
      expect(src, rel(f)).not.toMatch(/method:\s*["'](POST|PUT|PATCH|DELETE)["']/);
    }
  });

  it("el adaptador no importa la base ni los módulos del servidor", () => {
    for (const f of walk(ADAPTER)) {
      expect(readFileSync(f, "utf8"), rel(f)).not.toMatch(/from\s+["']@\/(server|lib\/db)\//);
    }
  });
});
