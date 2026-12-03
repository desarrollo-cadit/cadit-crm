import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/**
 * 2026-12-03 — Tablas largas: el alto se acota y el scroll vive en la propia
 * tabla, con el encabezado fijo. Sin esto, con cientos de filas la barra de
 * scroll horizontal queda al final de la página y hay que bajar hasta el fondo
 * para usarla.
 */
const tabla = (props: { conScroll?: boolean; fijo?: boolean }) =>
  renderToStaticMarkup(
    h(
      Table,
      { conScroll: props.conScroll },
      h(TableHeader, { fijo: props.fijo }, h(TableRow, null, h(TableHead, null, "Alumno"))),
      h(TableBody, null, h(TableRow, null, h(TableCell, null, "Ana")))
    )
  );

describe("Table conScroll / TableHeader fijo", () => {
  it("sin la opción, la tabla se comporta como siempre", () => {
    const html = tabla({});
    expect(html).not.toContain("max-h-");
    expect(html).not.toContain("sticky");
  });

  it("conScroll acota el alto del contenedor, que es el que scrollea en los dos ejes", () => {
    const html = tabla({ conScroll: true });
    expect(html).toContain("max-h-[70vh]");
    expect(html).toMatch(/class="[^"]*overflow-auto[^"]*max-h-\[70vh\]|class="[^"]*max-h-\[70vh\][^"]*overflow-auto/);
  });

  it("fijo deja el encabezado pegado arriba y con fondo, para que no se vean las filas por detrás", () => {
    const html = tabla({ fijo: true });
    expect(html).toContain("sticky");
    expect(html).toContain("top-0");
    expect(html).toContain("bg-subtle");
  });
});

describe("las tablas largas del panel usan el alto acotado", () => {
  const leer = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
  it.each([
    "src/components/facturacion/facturacion-client.tsx",
    "src/components/licenses/licenses-view.tsx",
    "src/components/licenses/conciliacion-tab.tsx",
    "src/components/finanzas/finanzas-client.tsx",
    "src/components/finance/overdue-panel.tsx",
  ])("%s", (archivo) => {
    const src = leer(archivo);
    expect(src).toMatch(/<Table\s+conScroll/);
    expect(src).toMatch(/<TableHeader[^>]*\bfijo\b/);
  });

  it("Facturación no deja un contenedor de scroll horizontal por fuera de la tabla", () => {
    const src = leer("src/components/facturacion/facturacion-client.tsx");
    expect(src).not.toMatch(/overflow-x-auto rounded-lg border bg-card/);
  });
});
