/**
 * Divide un módulo YA en curso en N disciplinas (ramas), desde la línea de
 * comandos. Misma función que la ruta `POST /api/cohorts/[id]/split-disciplines`.
 *
 *   pnpm dividir-modulo -- <id-del-modulo> <spec.json>           (ensayo: solo imprime el plan)
 *   pnpm dividir-modulo -- <id-del-modulo> <spec.json> --apply   (ejecuta, todo o nada)
 *
 * El `spec.json` es `{ "branches": [ ... ] }`; la PRIMERA rama es la cohorte
 * original (conserva su id, clases y la asistencia de los suyos):
 *
 *   { "branches": [
 *     { "key": "arq", "name": "Arquitectura", "course": { "newName": "Módulo 2 - Arquitectura" },
 *       "teacherId": "tch_...", "enrollmentIds": ["enr_...", "enr_..."] },
 *     { "key": "est", "name": "Estructura",  "course": { "newName": "Módulo 2 - Estructura" },
 *       "enrollmentIds": ["enr_..."] }
 *   ] }
 *
 *  - `course`: `{ "id": "crs_..." }` (un curso tipo módulo que ya existe) o `{ "newName": "..." }`.
 *  - `teacherId`: opcional (se asigna después); en la primera rama, omitirlo conserva el titular.
 *
 * Usa el DATABASE_URL del entorno (como `dar-acceso`): sin `--apply` no escribe
 * nada, pero igual LEE esa base. Corré el ensayo contra la base correcta.
 */

import { readFileSync } from "node:fs";
import { getDb, getSql, schema } from "@/lib/db";
import { withOrganizationScope } from "@/lib/db/with-tenant";
import { dividirModuloSpecSchema } from "@/lib/dividir-modulo";
import { dividirModuloEnDisciplinas } from "@/server/dividir-modulo";

const args = process.argv.slice(2).filter((a) => a !== "--");
const apply = args.includes("--apply");
const [moduleId, specPath] = args.filter((a) => !a.startsWith("--"));

if (!moduleId || !specPath) {
  console.error("Uso: pnpm dividir-modulo -- <id-del-modulo> <spec.json> [--apply]");
  process.exit(1);
}

const parsed = dividirModuloSpecSchema.safeParse(JSON.parse(readFileSync(specPath, "utf8")));
if (!parsed.success) {
  console.error("[dividir-modulo] El spec no es válido:", JSON.stringify(parsed.error.issues, null, 2));
  process.exit(1);
}

const [org] = await getDb().select({ id: schema.organization.id }).from(schema.organization).limit(1);
if (!org) {
  console.error("[dividir-modulo] No hay organización en esta base.");
  await getSql().end();
  process.exit(1);
}

// Todo corre en UNA transacción con el alcance de la organización: si algo
// lanza, no queda nada escrito.
let codigo = 0;
try {
  const r = await withOrganizationScope(org.id, "cli:dividir-modulo", () =>
    dividirModuloEnDisciplinas(org.id, moduleId, parsed.data, { dryRun: !apply, actor: "cli:dividir-modulo" })
  );
  if (!r) {
    console.error(`[dividir-modulo] No existe el módulo ${moduleId}.`);
    codigo = 1;
  } else if (!r.ok) {
    console.error(`[dividir-modulo] ${r.code}: ${r.message}`);
    for (const e of r.errores) console.error(`  - ${e.code}: ${e.message}`);
    codigo = 1;
  } else {
    console.log(apply ? "\n  APLICADO\n" : "\n  ENSAYO (no se escribió nada; usá --apply para ejecutar)\n");
    console.log(JSON.stringify(r, null, 2));
  }
} catch (e) {
  console.error("[dividir-modulo] Falló y se revirtió todo:", e instanceof Error ? e.message : e);
  codigo = 1;
}
await getSql().end();
process.exit(codigo);
