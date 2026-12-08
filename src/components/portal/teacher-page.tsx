import type { LucideIcon } from "lucide-react";

/**
 * 2026-12-08 — The page shape of the staff panel, for the teacher's screens:
 * a full-width header with its icon tile and the padded body under it.
 */
export function EncabezadoDocente({
  titulo,
  detalle,
  Icono,
  children,
}: {
  titulo: string;
  detalle: string;
  Icono: LucideIcon;
  /** Summary or actions, on the right. */
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b px-4 py-4 sm:px-6">
      <div className="flex items-center gap-3.5">
        <span
          aria-hidden
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-soft to-success-soft text-brand"
        >
          <Icono className="h-5 w-5" strokeWidth={1.8} />
        </span>
        <div>
          <h1 className="text-lg font-semibold leading-tight">{titulo}</h1>
          <p className="text-[13px] text-muted-foreground">{detalle}</p>
        </div>
      </div>
      {children}
    </header>
  );
}

export function CuerpoDocente({ children }: { children: React.ReactNode }) {
  return <div className="p-4 sm:p-6">{children}</div>;
}
