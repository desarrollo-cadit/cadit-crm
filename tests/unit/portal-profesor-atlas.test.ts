import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mundoDelPortal } from "@/components/portal/portal-world";

/**
 * 2026-12-08 — The teacher's work screens look like the staff panel: full
 * width, staff density and the same header / tabs / list shapes.
 */

const leer = (...p: string[]) => readFileSync(path.join(process.cwd(), ...p), "utf8");
const CSS = leer("src", "app", "globals.css").replace(/\/\*[\s\S]*?\*\//g, "");

function regla(selector: string): string {
  const i = CSS.indexOf(`${selector} {`);
  if (i < 0) return "";
  return CSS.slice(CSS.indexOf("{", i), CSS.indexOf("}", i));
}

describe("which world each portal screen belongs to", () => {
  it("teacher work screens use the teacher world, even for a dual account", () => {
    for (const ruta of ["/portal/dictado", "/portal/cohortes/coh_1", "/portal/horas"]) {
      expect(mundoDelPortal(ruta, true), ruta).toBe("docente");
      expect(mundoDelPortal(ruta, false), ruta).toBe("docente");
    }
  });

  it("student screens keep campus; shared screens of a teacher-only account have no world", () => {
    expect(mundoDelPortal("/portal/cuenta", true)).toBe("campus");
    expect(mundoDelPortal("/portal/cuenta", false)).toBeUndefined();
  });
});

describe("the teacher world looks like the staff panel", () => {
  it("uses the full width and lets each screen set its own padding", () => {
    const r = regla('[data-world="docente"] .portal-contenido');
    expect(r).toContain("max-width: none");
    expect(r).toContain("padding-left: 0");
    expect(r).toContain("padding-top: 0");
    // The bottom padding belongs to the installed-app safe area.
    expect(r).not.toContain("padding-bottom");
  });

  it("restores the staff radii and neutral hover", () => {
    const r = regla('[data-world="docente"]');
    expect(r).toContain("--radius: 10px");
    expect(r).toContain("--radius-lg: 14px");
    expect(r).toContain("--bg-hover: var(--hover-neutro)");
  });

  it("teacher screens share the staff page header", () => {
    for (const archivo of ["portal-cohorts-client.tsx", "portal-hours-client.tsx"]) {
      expect(leer("src", "components", "portal", archivo), archivo).toContain("<EncabezadoDocente");
    }
  });

  it("the group screen has breadcrumbs like the staff group screen", () => {
    expect(leer("src", "components", "portal", "portal-cohort-client.tsx")).toContain("<Breadcrumb");
  });
});
