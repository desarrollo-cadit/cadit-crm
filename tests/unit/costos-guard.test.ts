import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALIAS_DEL_GRUPO, pestanasDelGrupo } from "@/lib/pestanas";

/**
 * 2026-12-03 — Costos de un grupo: es lo que la academia le PAGA a otros (el
 * profesor, los proveedores). Reglas que no se pueden romper sin que nadie lo note.
 */
const leer = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("quién ve y quién carga", () => {
  it("leer pide costos.ver; cargar, corregir y borrar piden costos.editar", () => {
    const lista = leer("src/app/api/cohorts/[id]/costs/route.ts");
    expect(lista).toMatch(/export const GET = requireCapability\("costos\.ver"/);
    expect(lista).toMatch(/export const POST = requireCapability\("costos\.editar"/);
    const uno = leer("src/app/api/cohort-costs/[id]/route.ts");
    expect(uno).toMatch(/export const PUT = requireCapability\("costos\.editar"/);
    expect(uno).toMatch(/export const DELETE = requireCapability\("costos\.editar"/);
  });

  it("no usan las capacidades de cobranza: es plata que se paga, no que se cobra", () => {
    for (const f of ["src/app/api/cohorts/[id]/costs/route.ts", "src/app/api/cohort-costs/[id]/route.ts"]) {
      expect(sinComentarios(leer(f)), f).not.toMatch(/cobranza\./);
    }
  });

  it("la página decide la pestaña y las acciones con las capacidades propias", () => {
    const page = leer("src/app/(app)/cohorts/[id]/page.tsx");
    expect(page).toMatch(/verCostos: caps\.includes\("costos\.ver"\)/);
    expect(page).toMatch(/canViewCosts=\{caps\.includes\("costos\.ver"\)\}/);
    expect(page).toMatch(/canEditCosts=\{caps\.includes\("costos\.editar"\)\}/);
  });

  it("los botones de cargar, editar y borrar solo se ofrecen a quien puede", () => {
    const c = leer("src/components/cohorts/costs-client.tsx");
    expect(c).toMatch(/\{canEdit && \(\s*<Button onClick=\{\(\) => setEditando\("nuevo"\)\}/);
    expect(c).toMatch(/canEdit &&\s*\(borrando === c\.id/);
  });
});

describe("la pestaña Costos", () => {
  const base = { esEspecializacion: false, verCursosOffline: true };

  it("sin costos.ver no existe", () => {
    expect(pestanasDelGrupo(base)).not.toContain("costos");
    expect(pestanasDelGrupo({ ...base, verCostos: false })).not.toContain("costos");
  });

  it("con costos.ver va AL FINAL: es plata de la academia, no gestión de la cursada", () => {
    const p = pestanasDelGrupo({ ...base, verCostos: true });
    expect(p.at(-1)).toBe("costos");
  });

  it("también en una especialización o un módulo (cada grupo tiene sus costos)", () => {
    expect(pestanasDelGrupo({ esEspecializacion: true, verCursosOffline: false, verCostos: true })).toContain("costos");
  });

  it("se puede abrir por ?tab=costs (alias)", () => {
    expect(ALIAS_DEL_GRUPO.costs).toBe("costos");
  });
});

describe("lo que lee el servidor", () => {
  const src = sinComentarios(leer("src/server/cohort-costs.ts"));

  it("el costo por hora de los profesores NO viaja: solo id y nombre", () => {
    expect(src).not.toMatch(/hourlyRate/);
  });

  it("lo cobrado no cuenta los pagos anulados", () => {
    expect(src).toMatch(/isNull\(schema\.payment\.voidedAt\)/);
  });

  it("todo va dentro de la organización", () => {
    for (const m of src.matchAll(/\.where\(\s*scoped\(/g)) expect(m[0]).toBeTruthy();
    expect((src.match(/scoped\(/g) ?? []).length).toBeGreaterThanOrEqual(7);
  });
});
