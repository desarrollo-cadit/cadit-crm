/**
 * Printable listings. Pure HTML builder (`htmlDeListado`) plus a thin browser
 * helper (`imprimirListado`) that prints it from a hidden iframe, so the app
 * shell, theme and popup blockers never get in the way. Print is always black
 * on white, whatever the app theme.
 */

export type ListadoImprimible = {
  titulo: string;
  /** Human-readable labels of the active filters; empty = no filters. */
  filtros: string[];
  /** Issue date/time, already formatted by the caller. */
  emitido: string;
  columnas: { titulo: string; derecha?: boolean }[];
  filas: string[][];
  /**
   * Optional row styles, aligned with `filas`: "grupo" = bold header row of a
   * group (e.g. a company sale), "sub" = indented row that belongs to it.
   */
  tipos?: ("grupo" | "sub" | undefined)[];
  /** One line per currency, e.g. "UYU · 3 ventas · Pactado …". Never mix currencies. */
  totales: string[];
};

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escaparHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

const ESTILOS = `
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: black; background: white; margin: 0; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  .meta { color: #444; margin: 0 0 2px; }
  .totales { margin: 10px 0; padding: 6px 8px; border: 1px solid #999; }
  .totales p { margin: 2px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th, td { border-bottom: 1px solid #bbb; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { border-bottom: 2px solid black; font-size: 10px; text-transform: uppercase; }
  .der { text-align: right; white-space: nowrap; }
  tr.grupo td { font-weight: bold; background: #eee; border-top: 1px solid #777; }
  tr.sub td { color: #333; }
  tr.sub td:first-child { padding-left: 18px; }
`;

export function htmlDeListado(l: ListadoImprimible): string {
  // Group header rows are not records of their own: count only the rest.
  const registros = l.filas.length - (l.tipos?.filter((t) => t === "grupo").length ?? 0);
  const filtros = l.filtros.length > 0 ? l.filtros.map(escaparHtml).join(" · ") : "Sin filtros (todos los resultados)";
  const cabecera = l.columnas
    .map((c) => `<th${c.derecha ? ' class="der"' : ""}>${escaparHtml(c.titulo)}</th>`)
    .join("");
  const cuerpo = l.filas
    .map(
      (fila, n) =>
        `<tr${l.tipos?.[n] ? ` class="${l.tipos[n]}"` : ""}>${fila
          .map((celda, i) => `<td${l.columnas[i]?.derecha ? ' class="der"' : ""}>${escaparHtml(celda)}</td>`)
          .join("")}</tr>`
    )
    .join("");
  const totales =
    l.totales.length > 0
      ? `<div class="totales">${l.totales.map((t) => `<p>${escaparHtml(t)}</p>`).join("")}</div>`
      : "";
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escaparHtml(l.titulo)}</title><style>${ESTILOS}</style></head><body>
<h1>${escaparHtml(l.titulo)}</h1>
<p class="meta">Filtros: ${filtros}</p>
<p class="meta">${registros} ${registros === 1 ? "registro" : "registros"} · Emitido el ${escaparHtml(l.emitido)}</p>
${totales}
<table><thead><tr>${cabecera}</tr></thead><tbody>${cuerpo}</tbody></table>
</body></html>`;
}

/** Browser only. Prints the listing through a hidden iframe and cleans it up. */
export function imprimirListado(l: ListadoImprimible): void {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  const limpiar = () => window.setTimeout(() => iframe.remove(), 1000);
  iframe.onload = () => {
    const w = iframe.contentWindow;
    if (!w) return limpiar();
    w.addEventListener("afterprint", limpiar);
    w.focus();
    w.print();
  };
  iframe.srcdoc = htmlDeListado(l);
  document.body.appendChild(iframe);
}
