import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { alumnosDelBloqueVisibles } from "@/lib/facturacion";

/**
 * 2026-12-03 — En Facturación, cuando una factura es de una EMPRESA, los alumnos
 * van plegados (acordeón): el encabezado de la empresa (total, cobro y factura
 * única) queda a la vista y los alumnos se abren a pedido. Así la tabla no se
 * llena de filas cuando una empresa tiene muchos alumnos en el grupo.
 */
describe("alumnosDelBloqueVisibles", () => {
  it("por defecto un bloque de empresa está plegado", () => {
    expect(alumnosDelBloqueVisibles("coh_1|emp_1", new Set(), "")).toBe(false);
  });

  it("se abre cuando se lo pide, y solo ese bloque", () => {
    const abiertos = new Set(["coh_1|emp_1"]);
    expect(alumnosDelBloqueVisibles("coh_1|emp_1", abiertos, "")).toBe(true);
    expect(alumnosDelBloqueVisibles("coh_1|emp_2", abiertos, "")).toBe(false);
  });

  it("con una búsqueda activa se muestra abierto: no se esconde lo que se buscó", () => {
    expect(alumnosDelBloqueVisibles("coh_1|emp_1", new Set(), "moreno")).toBe(true);
  });

  it("una búsqueda de solo espacios no cuenta", () => {
    expect(alumnosDelBloqueVisibles("coh_1|emp_1", new Set(), "   ")).toBe(false);
  });
});

describe("la pantalla de Facturación usa el acordeón", () => {
  const src = readFileSync(path.join(process.cwd(), "src/components/facturacion/facturacion-client.tsx"), "utf8");

  it("los alumnos del bloque solo se dibujan si el bloque está abierto", () => {
    expect(src).toMatch(/alumnosDelBloqueVisibles\(b\.clave, gruposAbiertos, busqueda\)\s*&&\s*b\.filas\.map/);
  });

  it("el encabezado tiene un botón accesible que pliega y despliega", () => {
    expect(src).toMatch(/aria-expanded=\{alumnosVisibles\}/);
  });
});
