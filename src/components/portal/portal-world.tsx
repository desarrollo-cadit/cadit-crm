"use client";

import { usePathname } from "next/navigation";

/**
 * Las rutas del portal que son del PROFESOR. Todo lo demás, si la persona es
 * alumno, se pinta en el mundo "campus".
 *
 * Es una lista de exclusión y no de inclusión a propósito: una pantalla nueva
 * del alumno entra al mundo sin que nadie se acuerde de sumarla, y una del
 * profesor tiene que declararse acá. 2026-12-08 — Esas pantallas llevan el
 * mundo "docente": se ven como el panel de gestión (ancho completo, misma
 * densidad), porque el profesor trabaja ahí, no cursa.
 */
const RUTAS_DEL_PROFESOR = ["/portal/cohortes", "/portal/dictado", "/portal/horas"];

export function isStudentWorldPath(pathname: string): boolean {
  return !RUTAS_DEL_PROFESOR.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

/** El mundo de una pantalla del portal, según de quién es. */
export function mundoDelPortal(
  pathname: string,
  isStudent: boolean
): "campus" | "docente" | undefined {
  if (!isStudentWorldPath(pathname)) return "docente";
  return isStudent ? "campus" : undefined;
}

/**
 * Enciende el mundo de cada audiencia para lo que cuelga de acá.
 *
 * Es `display: contents` para no meter una caja en el medio del caparazón:
 * los hijos siguen siendo hijos flex del contenedor del layout. Las variables
 * CSS se heredan por el árbol del DOM aunque la caja no exista, así que los
 * tokens del mundo llegan igual a la barra y al contenido.
 *
 * Una persona que es alumno Y profesor ve cada pantalla en el mundo de la
 * audiencia a la que pertenece esa pantalla.
 */
export function PortalWorld({
  isStudent,
  children,
}: {
  isStudent: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const world = mundoDelPortal(pathname, isStudent);

  return (
    <div data-world={world} className="contents">
      {children}
    </div>
  );
}
