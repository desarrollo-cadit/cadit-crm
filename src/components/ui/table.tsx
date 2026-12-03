import { cn } from "@/lib/utils";

export function Table({
  className,
  containerClassName,
  conScroll = false,
  ...props
}: React.HTMLAttributes<HTMLTableElement> & {
  /**
   * 2026-12-03 — Para listas largas: acota el alto del contenedor (70% de la
   * pantalla) y el scroll, de los DOS ejes, vive en la propia tabla. Sin esto,
   * con cientos de filas la barra de scroll horizontal queda al final de la
   * página y hay que bajar hasta el fondo para usarla. Va junto con
   * `<TableHeader fijo>`, para no perder qué columna es cuál al bajar.
   */
  conScroll?: boolean;
  /**
   * 021 — Clases del CONTENEDOR de scroll, no de la tabla.
   *
   * Existe por un detalle que rompe en silencio: `overflow-x-auto` convierte a
   * este div en contenedor de scroll de los DOS ejes, así que un
   * `sticky top-0` en el encabezado se ancla acá —a un div que no scrollea
   * verticalmente— y no hace nada. Para que el encabezado quede fijo, el
   * scroll vertical tiene que vivir en este mismo contenedor: por eso se pasa
   * un alto máximo desde afuera.
   */
  containerClassName?: string;
}) {
  return (
    <div className={cn("relative w-full overflow-auto", conScroll && "max-h-[70vh]", containerClassName)}>
      <table className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </div>
  );
}

export function TableHeader({
  className,
  fijo = false,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement> & {
  /** Encabezado pegado arriba al scrollear (usar con `<Table conScroll>`). Lleva fondo propio. */
  fijo?: boolean;
}) {
  return (
    <thead
      className={cn("[&_tr]:border-b", fijo && "sticky top-0 z-10 bg-subtle", className)}
      {...props}
    />
  );
}

export function TableBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

export function TableFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tfoot
      className={cn("border-t bg-subtle font-medium", className)}
      {...props}
    />
  );
}

export function TableRow({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn(
        "border-b transition-colors hover:bg-accent data-[state=selected]:bg-accent",
        className
      )}
      {...props}
    />
  );
}

export function TableHead({
  className,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        "h-10 whitespace-nowrap px-3 text-left align-middle text-xs font-medium uppercase tracking-wide text-muted-foreground [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  );
}

export function TableCell({
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn(
        "px-3 py-2.5 align-middle [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  );
}

export function TableCaption({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableCaptionElement>) {
  return (
    <caption
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}
