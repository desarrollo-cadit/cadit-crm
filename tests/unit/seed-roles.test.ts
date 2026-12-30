import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CAPABILITIES, SYSTEM_ROLES } from "@/lib/capabilities";

/**
 * 012 (T018) — La semilla de roles vive en SQL, y el SQL no tiene compilador.
 *
 * En código, escribir `"cobranza.veer"` no compila: la lista es cerrada y
 * tipada (DV-003). Dentro de un literal `jsonb` de una migración, ese mismo
 * error pasa sin que nadie lo note — y el síntoma no es un fallo, es un rol
 * al que le falta un permiso en silencio, meses después.
 *
 * Este archivo es el compilador que le falta al SQL. **Escribiéndolo apareció
 * el primer error real**: a `soporte` le faltaba `contactos.editar`.
 */

const migracion = (archivo: string) =>
  readFileSync(path.join(process.cwd(), "drizzle", archivo), "utf8");

/**
 * 026 — La semilla ya no vive en un solo archivo.
 *
 * La 0024 sembró los tres roles de DV-006; la 0036 agrega `administracion` a
 * las organizaciones que ya existían. Un rol nuevo NO se agrega editando la
 * 0024: una migración ya aplicada no se vuelve a correr, así que ese cambio
 * no llegaría a ninguna base y el error sería invisible.
 *
 * Se leen las dos juntas porque lo que este archivo verifica es lo mismo de
 * siempre: que lo sembrado en SQL no se desvíe de `SYSTEM_ROLES`.
 */
const SQL = [
  migracion("0024_seed_roles_sistema.sql"),
  migracion("0036_seed_rol_administracion.sql"),
  // 040 — siembra `ventas` en las organizaciones que ya existen.
  migracion("0061_rol_ventas_y_empresas.sql"),
].join("\n");

/**
 * 2026-10-07 — Las capacidades que una migración POSTERIOR suma a un rol ya
 * sembrado (`update "role" … || jsonb_build_array('x') … where "key" = 'y'`).
 *
 * Una capacidad nueva no se agrega editando la 0024 (ya está aplicada): se
 * agrega con un `update` propio. Sin leerlo acá, este archivo exigiría que la
 * 0024 traiga una capacidad que no existía cuando se escribió.
 */
const GRANTS = [
  migracion("0050_registro_de_actividad.sql"),
  // 029 — `areas.configurar` para dirección.
  migracion("0051_agente_por_areas.sql"),
  // 030 — `grabaciones.ver` / `grabaciones.gestionar` (DV-009).
  migracion("0052_grabaciones_zoom.sql"),
  // 031 — `correcciones.aprobar` (DV-006).
  migracion("0054_correcciones_escolaridad.sql"),
  // 039 — `cohortes.confirmar` (dirección y coordinación).
  migracion("0060_confirmacion_y_avisos.sql"),
  // 040 — `empresas.editar` e `inscripciones.seguimiento` (DV-001, DV-003).
  migracion("0061_rol_ventas_y_empresas.sql"),
  // 042 — `facturacion.editar` (dirección, coordinación, administración).
  migracion("0063_facturacion.sql"),
  // 045 — `marketing.ver`/`.enviar` (dirección, coordinación, ventas) y
  // `marketing.configurar` (dirección).
  migracion("0071_campanas_de_marketing.sql"),
  // 046 US6 — `historial.importar` (dirección).
  migracion("0073_historial_importado.sql"),
  // 046 US8 — `reportes.ver` (dirección y coordinación).
  migracion("0074_reportes.sql"),
  // 2026-10-26 — `licencias.gestionar` (dirección y soporte).
  migracion("0076_licencias_gestionar.sql"),
  // 2026-10-26 — `contactos.unificar` (dirección, coordinación y soporte).
  migracion("0078_contactos_unificar.sql"),
  // 2026-10-29 — `empresas.unificar` (los mismos: dirección, coordinación y soporte).
  migracion("0085_empresas_unificar.sql"),
  // 2026-11-04 — `licencias.ver`, `cursosoffline.ver` y `talleres.ver` (todos
  // los roles con `academico.ver` menos `administracion`).
  migracion("0093_pantallas_academicas_propias.sql"),
  // 2026-11-06 — `cobranza.registrar` (dirección, coordinación y administración).
  migracion("0099_pago_banco.sql"),
  // 2026-12-03 — `emisoras.editar` (dirección; y los roles propios con `configuracion.editar`).
  migracion("0106_emisoras_editar.sql"),
  // 2026-12-03 — `objetivos.editar` (dirección; y los roles propios con `configuracion.editar`).
  migracion("0107_objetivo_de_facturacion.sql"),
  // 2026-12-03 — `cobranza.avisos` (dirección y administración).
  migracion("0108_cobranza_avisos.sql"),
  // 2026-12-03 — `costos.ver` y `costos.editar` (dirección y administración).
  migracion("0109_costos_del_grupo.sql"),
  // 2026-12-15 — `disciplinas.asignar` (dirección y coordinación).
  migracion("0110_disciplinas_asignar.sql"),
  // 2026-12-22 — `facturacion.notas` (dirección y administración).
  migracion("0114_notas_de_cobro.sql"),
  // 2026-12-30 — aviso de inscripciones de comercial.
  migracion("0118_aviso_inscripcion_comercial.sql"),
  // 2026-12-22 — `cobranza.medio` (dirección y administración).
  migracion("0115_corregir_medio_de_cobro.sql"),
].join("\n");

/**
 * 042 — Se mira SENTENCIA por sentencia. Con el texto entero, el `update` de
 * la 0061 que va por `"system" = false` (sin llave) se estiraba hasta el
 * primer `where "key" =` de la migración siguiente y le adjudicaba a
 * `direccion` una capacidad que esa sentencia nunca le dio.
 */
function grantsPosteriores(key: string): string[] {
  return GRANTS.split(/--> statement-breakpoint|;\s*$/m).flatMap((sentencia) =>
    [
      ...sentencia.matchAll(
        /update "role"[\s\S]*?\|\| jsonb_build_array\('([^']+)'\)[\s\S]*?where "key" = '([^']+)'/g
      ),
    ]
      .filter((m) => m[2] === key)
      .map((m) => m[1]!)
  );
}

/** Extrae las listas `jsonb` de las migraciones, en el orden en que aparecen. */
function seededLists(): string[][] {
  return [...SQL.matchAll(/'(\[[^\]]*\])'::jsonb/g)].map(
    (m) => JSON.parse(m[1]!) as string[]
  );
}

describe("la semilla SQL de roles no puede desviarse del código", () => {
  it("siembra exactamente los roles de `SYSTEM_ROLES`", () => {
    expect(seededLists()).toHaveLength(SYSTEM_ROLES.length);
    for (const { key } of SYSTEM_ROLES) {
      expect(SQL).toContain(`'${key}'`);
    }
  });

  /**
   * El caso que caza los errores de tipeo: toda capacidad escrita en el SQL
   * tiene que existir en la lista cerrada. Una inventada no otorga nada y no
   * se queja.
   */
  it("no hay capacidades inventadas ni mal escritas", () => {
    const validas = new Set<string>(CAPABILITIES);
    const desconocidas = seededLists()
      .flat()
      .filter((c) => !validas.has(c));
    expect(desconocidas, `capacidades que no existen: ${desconocidas.join(", ")}`)
      .toEqual([]);
  });

  /**
   * Y el caso que caza las OMISIONES, que es el que falló primero: cada rol
   * sembrado tiene que traer exactamente lo que dice `SYSTEM_ROLES`. Sin esto,
   * a soporte le faltaba `contactos.editar` y nadie se enteraba hasta que
   * alguien de soporte no pudiera editar un contacto.
   */
  it.each(SYSTEM_ROLES.map((r, i) => [r.key, i] as const))(
    "el rol %s sembrado coincide con SYSTEM_ROLES",
    (key, index) => {
      const sembrado = [...seededLists()[index]!, ...grantsPosteriores(key)];
      const esperado = SYSTEM_ROLES.find((r) => r.key === key)!.capabilities;
      expect([...sembrado].sort()).toEqual([...esperado].sort());
    }
  );

  /**
   * Idempotencia (constitución IV): la migración tiene que poder correr dos
   * veces. Y no puede PISAR lo que la dueña ya editó desde la pantalla — por
   * eso `do nothing` y no `do update`.
   */
  it("es idempotente y no pisa lo ya configurado", () => {
    expect(SQL).toMatch(/on conflict\s*\(\s*"organization_id"\s*,\s*"key"\s*\)\s*do nothing/i);
    expect(SQL).not.toMatch(/do update/i);
  });

  /** Id determinístico: una segunda corrida ni genera una fila candidata distinta. */
  it("el id se deriva de organización + llave, no es aleatorio", () => {
    expect(SQL).toContain("md5(");
    expect(SQL).not.toMatch(/random\(\)/);
  });
});
