import { describe, expect, it } from "vitest";
import { escaparHtml, htmlDeListado, type ListadoImprimible } from "@/lib/listado-imprimible";

const base: ListadoImprimible = {
  titulo: "Cobros",
  filtros: [],
  emitido: "10/12/2026 10:00",
  columnas: [{ titulo: "Quién" }, { titulo: "Saldo", derecha: true }],
  filas: [["Ana <b>", "UYU 100"]],
  totales: ["UYU · 1 venta"],
};

describe("htmlDeListado", () => {
  it("escapes HTML in cells so names cannot inject markup", () => {
    expect(escaparHtml("<b>&")).toBe("&lt;b&gt;&amp;");
    const html = htmlDeListado(base);
    expect(html).toContain("Ana &lt;b&gt;");
    expect(html).not.toContain("Ana <b>");
  });

  it("says there are no filters when none are active", () => {
    expect(htmlDeListado(base)).toContain("Sin filtros");
  });

  it("lists the active filters, the row count and the totals", () => {
    const html = htmlDeListado({ ...base, filtros: ["Vencidas", "Grupo: X"] });
    expect(html).toContain("Vencidas · Grupo: X");
    expect(html).toContain("1 registro");
    expect(html).toContain("UYU · 1 venta");
  });

  it("right-aligns numeric columns", () => {
    expect(htmlDeListado(base)).toContain('<td class="der">UYU 100</td>');
  });
});

describe("htmlDeListado: grouped rows", () => {
  it("marks header and nested rows with their class", () => {
    const html = htmlDeListado({ ...base, filas: [["Acme", "x"], ["Ana", "y"]], tipos: ["grupo", "sub"] });
    expect(html).toContain('<tr class="grupo">');
    expect(html).toContain('<tr class="sub">');
  });
});

describe("htmlDeListado: record count", () => {
  it("does not count group header rows as records", () => {
    const html = htmlDeListado({ ...base, filas: [["Acme", "x"], ["Ana", "y"], ["Beto", "z"]], tipos: ["grupo", "sub", "sub"] });
    expect(html).toContain("2 registros");
  });
});
