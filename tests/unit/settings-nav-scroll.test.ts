import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_TABS } from "@/lib/nav";

/**
 * 2026-12-03 — La barra lateral de Configuración tiene muchas pestañas (hoy 17).
 * Sin `overflow-y-auto` las últimas quedaban fuera de la pantalla, sin forma de
 * llegar: el scroll tiene que vivir en la propia barra, con el alto acotado por
 * el contenedor, para que la página de al lado siga scrolleando por su cuenta.
 */
const leer = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");

describe("barra lateral de Configuración", () => {
  const nav = leer("src/components/settings/settings-nav.tsx");
  const layout = leer("src/app/(app)/settings/layout.tsx");

  it("scrollea en vertical cuando no entran todas las pestañas", () => {
    expect(nav).toMatch(/<nav[^>]*className="[^"]*overflow-y-auto/);
  });

  it("tiene un nombre accesible", () => {
    expect(nav).toMatch(/<nav[^>]*aria-label="Configuración"/);
  });

  it("el contenedor acota el alto (min-h-0) para que el scroll sea de la barra y no de la página", () => {
    expect(layout).toMatch(/<div className="flex min-h-0 flex-1">/);
  });

  it("hay pestañas de sobra como para justificarlo", () => {
    expect(SETTINGS_TABS.length).toBeGreaterThan(10);
  });
});
