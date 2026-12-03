import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 2026-12-03 — El bloque «Objetivo de facturación» del inicio solo existe si el
 * año en curso TIENE objetivo. Sin objetivo no se muestra nada (ni un aviso ni
 * una tarjeta vacía): el inicio no se llena de bloques sin información.
 */
const src = readFileSync(
  path.join(process.cwd(), "src/components/dashboard/objetivo-facturacion-panel.tsx"),
  "utf8"
);

describe("ObjetivoFacturacionPanel — oculto sin objetivo", () => {
  it("no dibuja nada mientras carga ni cuando el año no tiene objetivo", () => {
    expect(src).toMatch(/data\.objetivo\s*===\s*null\)\s*return null|!data\s*\|\|\s*data\.objetivo\s*===\s*null/);
  });

  it("ya no muestra el aviso «todavía no hay un objetivo»", () => {
    expect(src).not.toMatch(/Todavía no hay un objetivo/);
  });

  it("ni un esqueleto de carga que aparezca y desaparezca", () => {
    expect(src).not.toMatch(/Skeleton/);
  });
});
