/**
 * 042 — LA regla de "le falta la factura", en un módulo HOJA (sin imports).
 *
 * La usan el correo de T-7/T-2 de 039 (`sinFacturar` en `staff-notices.ts`) y
 * la pantalla de Facturación (`enLaVista` en `facturacion.ts`). Vive aparte
 * porque `facturacion.ts` importa `billing-notices.ts`, que importa
 * `staff-notices.ts`: si la regla viviera en `facturacion.ts`, el correo la
 * importaría cerrando un ciclo. Una hoja no tiene ciclos.
 */

/**
 * El número tal como se guarda: recortado. Vacío o solo espacios es BORRAR —
 * una corrección, que se permite (la factura se anuló o se cargó en la venta
 * equivocada).
 */
export function normalizarNumero(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  return v ? v : null;
}

/** Un número de solo espacios cuenta como "sin factura" (039 ya lo decía). */
export function estaFacturada(invoiceNumber: string | null): boolean {
  return normalizarNumero(invoiceNumber) !== null;
}

/**
 * El monto de la VENTA a la que pertenece una inscripción. Una venta propia usa
 * su monto; una inscripción CUBIERTA por la venta de una empresa no tiene monto
 * propio y sigue al del titular (`montoDelTitular`). Un titular que no se
 * encuentra queda como `null` ("sin pactar"): no se descarta.
 */
export function montoDeLaVenta(
  f: { amount: number | null; billingEnrollmentId: string | null },
  montoDelTitular: number | null | undefined
): number | null {
  return f.billingEnrollmentId ? (montoDelTitular ?? null) : f.amount;
}

/**
 * Inscripción madre, de un contacto activo, sin número y con algo que facturar.
 * El correo, la pantalla y la bandeja de Tareas de Hoy la comparten: si cada
 * lado tuviera la suya, el correo diría "faltan 3" y la pantalla mostraría 2,
 * y nadie sabría cuál creer.
 *
 * Una venta de monto 0 no se factura nunca, así que no es pendiente. Un monto
 * `null` (todavía sin pactar) o ausente SÍ lo es, como siempre. Si ya tiene un
 * número cargado deja de ser pendiente igual y se muestra como facturada: lo
 * ya registrado no se esconde.
 */
export function pendienteDeFacturar(f: {
  deBaja: boolean;
  esHija: boolean;
  invoiceNumber: string | null;
  /** El monto de la venta (`montoDeLaVenta`); `0` = nada que facturar. */
  montoDeLaVenta?: number | null;
}): boolean {
  return !f.deBaja && !f.esHija && !estaFacturada(f.invoiceNumber) && f.montoDeLaVenta !== 0;
}
