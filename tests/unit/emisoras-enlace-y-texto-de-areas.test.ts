import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const leer = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");

/**
 * 2026-12-03 — Dos restos de cambios anteriores que tenían efecto visible:
 *
 * - Desde que «Nuestras empresas» tiene capacidad propia (`emisoras.editar`),
 *   Facturación tenía que ofrecer el enlace a esa pantalla con ELLA y no con
 *   `configuracion.editar`: quien tiene solo `emisoras.editar` no lo veía.
 * - La pantalla de Áreas le decía a Administración que recibía «cada inscripción
 *   nueva»: ese correo ahora va solo al vendedor.
 */
describe("Facturación ofrece el enlace a Nuestras empresas con emisoras.editar", () => {
  const page = leer("src/app/(app)/facturacion/page.tsx");

  it("la página decide con la capacidad propia", () => {
    expect(page).toMatch(/puedeConfigurarEmisoras=\{caps\.includes\("emisoras\.editar"\)\}/);
  });

  it("y ya no con configuracion.editar", () => {
    expect(page).not.toMatch(/puedeConfigurarEmisoras=\{caps\.includes\("configuracion\.editar"\)\}/);
  });
});

describe("el texto del área Administración dice lo que de verdad recibe", () => {
  const src = leer("src/lib/area-config-form.ts");
  const texto = /administracion:\s*\n?\s*"([^"]+)"/.exec(src)?.[1] ?? "";

  it("no promete «cada inscripción nueva»", () => {
    expect(texto).not.toMatch(/inscripci[oó]n nueva/i);
  });

  it("sigue nombrando lo que sí recibe: pagos, morosidad y facturación pendiente", () => {
    expect(texto).toMatch(/pago registrado/);
    expect(texto).toMatch(/morosidad/);
    expect(texto).toMatch(/facturación pendiente/);
  });
});
