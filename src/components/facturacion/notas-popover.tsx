"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StickyNote } from "lucide-react";
import type { NotaDeFila } from "@/lib/facturacion";
import { fechaDeRecordatorio } from "@/lib/recordatorios";

const ANCHO = 320;
const ALTO_MAX = 288;

const dia = (iso: string) => fechaDeRecordatorio(iso.slice(0, 10));

/**
 * Billing-notes indicator for a table row: an icon that shows whether the sale
 * has notes and, on hover, focus or click, a scrollable panel with all of them.
 *
 * The panel is portaled to <body> with fixed positioning so the table's scroll
 * container never clips it. Hover keeps it open while the pointer is over the
 * panel (so it can be scrolled); click pins it for touch screens.
 */
export function NotasPopover({ notas }: { notas: NotaDeFila[] }) {
  const boton = useRef<HTMLButtonElement>(null);
  const cierre = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [fijado, setFijado] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const cancelarCierre = () => {
    if (cierre.current) clearTimeout(cierre.current);
    cierre.current = null;
  };
  const cerrarEnBreve = () => {
    cancelarCierre();
    cierre.current = setTimeout(() => {
      setAbierto(false);
      setFijado(false);
    }, 150);
  };
  const abrir = useCallback(() => {
    cancelarCierre();
    const r = boton.current?.getBoundingClientRect();
    if (r) {
      const left = Math.min(Math.max(8, r.left + r.width / 2 - ANCHO / 2), window.innerWidth - ANCHO - 8);
      const abajo = r.bottom + 6;
      const top = abajo + ALTO_MAX > window.innerHeight ? Math.max(8, r.top - 6 - ALTO_MAX) : abajo;
      setPos({ top, left });
    }
    setAbierto(true);
  }, []);

  useEffect(() => {
    if (!abierto) return;
    const cerrar = () => {
      setAbierto(false);
      setFijado(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cerrar();
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (boton.current?.contains(t) || document.getElementById("notas-popover-panel")?.contains(t)) return;
      cerrar();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    // Capture phase catches the table's scroll too, but not the panel's own.
    const onScroll = (e: Event) => {
      if (document.getElementById("notas-popover-panel")?.contains(e.target as Node)) return;
      cerrar();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", cerrar);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", cerrar);
    };
  }, [abierto]);

  useEffect(() => () => cancelarCierre(), []);

  if (notas.length === 0) {
    return (
      <span className="text-muted-foreground" title="Sin notas de cobranza">
        <span aria-hidden>—</span>
        <span className="sr-only">Sin notas de cobranza</span>
      </span>
    );
  }

  const hayVencida = notas.some((n) => n.vencida);
  const hayPendiente = notas.some((n) => n.dueDate !== null && !n.cumplida);
  const tono = hayVencida ? "text-destructive" : hayPendiente ? "text-warning" : "text-muted-foreground";

  return (
    <>
      <button
        ref={boton}
        type="button"
        className={`relative inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 ${tono}`}
        aria-label={`${notas.length} ${notas.length === 1 ? "nota de cobranza" : "notas de cobranza"}${hayVencida ? ", con una promesa vencida" : ""}`}
        aria-expanded={abierto}
        aria-controls={abierto ? "notas-popover-panel" : undefined}
        onMouseEnter={abrir}
        onMouseLeave={() => !fijado && cerrarEnBreve()}
        onFocus={abrir}
        onBlur={() => !fijado && cerrarEnBreve()}
        onClick={() => {
          if (abierto && fijado) {
            setAbierto(false);
            setFijado(false);
          } else {
            abrir();
            setFijado(true);
          }
        }}
      >
        <StickyNote className="h-4 w-4" aria-hidden />
        {notas.length > 1 && (
          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-foreground px-1 text-center text-[10px] font-medium leading-4 text-background">
            {notas.length}
          </span>
        )}
      </button>
      {abierto &&
        pos &&
        createPortal(
          <div
            id="notas-popover-panel"
            role="dialog"
            aria-label="Notas de cobranza"
            className="fixed z-50 overflow-y-auto rounded-lg border border-border-strong bg-card p-2 text-xs shadow-lg"
            style={{ top: pos.top, left: pos.left, width: ANCHO, maxHeight: ALTO_MAX }}
            onMouseEnter={cancelarCierre}
            onMouseLeave={() => !fijado && cerrarEnBreve()}
          >
            <ul className="space-y-2">
              {notas.map((n, i) => (
                <li key={`${n.createdAt}-${i}`} className="rounded-md bg-subtle p-2">
                  {n.dueDate !== null && (
                    <p className={`mb-1 font-medium ${n.vencida ? "text-destructive" : n.cumplida ? "text-muted-foreground" : "text-warning"}`}>
                      Promesa: {dia(n.dueDate)}
                      {n.cumplida ? " · cumplida" : n.vencida ? " · vencida" : ""}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap break-words text-foreground">{n.body}</p>
                  <p className="mt-1 text-muted-foreground">
                    {n.authorName ?? "Sin autor"} · {dia(n.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          </div>,
          document.body
        )}
    </>
  );
}
