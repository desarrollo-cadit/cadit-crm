import { z } from "zod";

/**
 * 2026-12-15 — Disciplinas (fase 3): DIVIDIR un módulo que ya está cursándose
 * en N ramas (disciplinas), con efecto retroactivo. PURO: ni base ni reloj.
 *
 * Una bifurcación son módulos hermanos con la misma `position`. Acá se decide
 * qué hay que escribir para partir UN módulo ya existente (con sus clases y su
 * asistencia) en varias ramas, cada una con su curso, su profesor, sus clases
 * y la asistencia de SUS alumnos:
 *
 *  - La PRIMERA rama del pedido es la cohorte ORIGINAL: conserva su id, sus
 *    clases (con grabaciones, material, avisos y costos) y la asistencia de sus
 *    propios alumnos. Se renombra y cambia de curso.
 *  - Cada otra rama es una cohorte NUEVA bajo la misma especialización, con la
 *    misma `position`, fechas, horario y configuración, una COPIA de cada clase
 *    (mismo número, fecha, horario, rótulo y estado de cancelada) y, para cada
 *    uno de sus alumnos, las marcas de asistencia MOVIDAS a la clase copiada
 *    (misma clase de origen → mismo número y fecha) y sacadas de la original.
 *  - Las inscripciones de esos alumnos se RE-APUNTAN a la cohorte nueva (mismo
 *    id, misma madre): todo lo que cuelga de la inscripción viaja con ella.
 *
 * Las grabaciones de las clases viajan como enlace MANUAL (la clase era común y
 * la sincronización con Zoom nunca pisa un enlace manual); la adjudicación de
 * Zoom en sí no se duplica.
 *
 * Lo que NO se copia (decisión documentada): adjudicaciones de Zoom, material
 * y avisos del grupo, costos, enlace de WhatsApp, Id de Autodesk, profesor
 * suplente por clase (cada rama tiene el suyo).
 *
 * Se REHÚSA —con un mensaje claro— lo que dejaría datos huérfanos o ambiguos:
 * evaluaciones con notas/entregas/correcciones de alumnos que se mudan,
 * certificados ya emitidos del módulo, exclusiones y accesos offline del grupo.
 */

/* ============================================================
 * Entrada
 * ============================================================ */

export type ClaseDelModulo = {
  id: string;
  number: number;
  /** Instante ISO. */
  date: string;
  canceled: boolean;
  hasRecording: boolean;
  teacherId: string | null;
};

export type InscripcionDelModulo = {
  id: string;
  contactId: string;
  name: string;
  /** Contacto archivado (dado de baja). */
  enBaja: boolean;
  /** Ids de las clases en las que tiene una marca de asistencia. */
  marcasEnClases: string[];
  /** Resultados + entregas + correcciones + prórrogas ligados a las evaluaciones del módulo. */
  datosDeEvaluacion: number;
  certificados: number;
};

export type ModuloADividir = {
  cohortId: string;
  /** NULL = no es un módulo de nada. */
  parentCohortId: string | null;
  parentIsSpecialization: boolean;
  position: number | null;
  /** Otros módulos de la misma especialización con la MISMA posición (ya es una bifurcación). */
  hermanosEnLaPosicion: number;
  classes: readonly ClaseDelModulo[];
  enrollments: readonly InscripcionDelModulo[];
  assessmentsCount: number;
  exclusiones: number;
  accesosOffline: number;
  /** Material + avisos del grupo (quedan en la original). */
  materialDelGrupo: number;
  costos: number;
};

export type CursoDeRama = { id: string } | { newName: string };

export type RamaPedida = {
  key: string;
  name: string;
  course: CursoDeRama;
  /** `undefined` = conservar (original) / ninguno (nueva); `null` = ninguno; texto = ese profesor. */
  teacherId?: string | null;
  enrollmentIds: readonly string[];
};

export type PedidoDeDivision = { branches: readonly RamaPedida[] };

/* ============================================================
 * Salida
 * ============================================================ */

export type ErrorDeDivision = { status: 404 | 409 | 422; code: string; message: string };

export type MarcaAMover = { enrollmentId: string; claseId: string };

export type RamaDelPlan = {
  key: string;
  name: string;
  /** La cohorte original (conserva id, clases y asistencia de los suyos). */
  conservaOriginal: boolean;
  /** Nombre del curso a crear (kind modulo); `null` si ya existe. */
  cursoNuevo: string | null;
  courseId: string | null;
  teacherId: string | null | undefined;
  alumnos: number;
  enrollmentIds: string[];
  /** Clases a copiar a la cohorte nueva (0 para la original). */
  clasesACopiar: number;
  /** Marcas que se mueven de la original a la copia (0 para la original). */
  marcasAMover: MarcaAMover[];
  /** Marcas que se quedan donde están. */
  marcasQueSeQuedan: number;
  /** Se copia la estructura de evaluaciones (solo si el original tiene). */
  copiaEvaluaciones: boolean;
};

export type PlanDeDivision =
  | {
      ok: true;
      ramas: RamaDelPlan[];
      avisos: string[];
      totales: { cursosACrear: number; cohortesACrear: number; clasesACrear: number; marcasAMover: number; inscripcionesAMover: number };
    }
  | { ok: false; errores: ErrorDeDivision[] };

const claveDeNombre = (s: string) =>
  s
    .trim()
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ");

/* ============================================================
 * El plan
 * ============================================================ */

export function planDeDivision(modulo: ModuloADividir, pedido: PedidoDeDivision): PlanDeDivision {
  const errores: ErrorDeDivision[] = [];
  const falla = (status: ErrorDeDivision["status"], code: string, message: string) => {
    errores.push({ status, code, message });
  };

  // ---- El módulo ----
  if (!modulo.parentCohortId || !modulo.parentIsSpecialization) {
    falla(422, "no_es_un_modulo", "El grupo no es un módulo de una especialización: solo se divide un módulo.");
  } else if (modulo.position === null) {
    falla(422, "modulo_sin_posicion", "El módulo no tiene posición en el programa: sin ella no se puede armar la etapa con ramas.");
  } else if (modulo.hermanosEnLaPosicion > 0) {
    falla(409, "ya_bifurcado", "El módulo ya es parte de una etapa con ramas (o ya se dividió): no se divide de nuevo.");
  }

  // ---- Las ramas ----
  const ramas = pedido.branches;
  if (ramas.length < 2) {
    falla(422, "pocas_ramas", "Una división necesita al menos 2 ramas.");
  }

  const claves = new Set<string>();
  const nombres = new Set<string>();
  const cursosUsados = new Set<string>();
  const nombresDeCurso = new Set<string>();
  for (const r of ramas) {
    if (!r.key.trim()) falla(422, "rama_sin_clave", "Cada rama necesita una clave.");
    else if (claves.has(r.key)) falla(422, "rama_repetida", `La clave de rama "${r.key}" está repetida.`);
    claves.add(r.key);

    const nombre = claveDeNombre(r.name);
    if (!nombre) falla(422, "rama_sin_nombre", `La rama "${r.key}" no tiene nombre.`);
    else if (nombres.has(nombre)) falla(422, "nombre_de_rama_repetido", `El nombre de rama "${r.name}" está repetido.`);
    nombres.add(nombre);

    if ("id" in r.course) {
      if (!r.course.id.trim()) falla(422, "rama_sin_curso", `La rama "${r.name}" no indica su curso.`);
      else if (cursosUsados.has(r.course.id)) falla(422, "curso_repetido", `Dos ramas usan el mismo curso (${r.course.id}): cada disciplina tiene el suyo.`);
      cursosUsados.add(r.course.id);
    } else {
      const c = claveDeNombre(r.course.newName);
      if (!c) falla(422, "rama_sin_curso", `La rama "${r.name}" no indica su curso.`);
      else if (nombresDeCurso.has(c)) falla(422, "curso_repetido", `Dos ramas crean un curso llamado "${r.course.newName}".`);
      nombresDeCurso.add(c);
    }
  }

  // ---- Las inscripciones: cada una en UNA rama ----
  const delModulo = new Map(modulo.enrollments.map((e) => [e.id, e]));
  const ramaDe = new Map<string, string>();
  for (const r of ramas) {
    if (r.enrollmentIds.length === 0) {
      falla(422, "rama_sin_alumnos", `La rama "${r.name}" no tiene ningún alumno.`);
    }
    for (const id of r.enrollmentIds) {
      if (!delModulo.has(id)) {
        falla(422, "inscripcion_ajena", `La inscripción ${id} no es de este módulo.`);
        continue;
      }
      const previa = ramaDe.get(id);
      if (previa !== undefined) {
        falla(
          422,
          "inscripcion_repetida",
          previa === r.key
            ? `La inscripción ${id} aparece más de una vez en la rama "${r.name}".`
            : `La inscripción ${id} está en dos ramas ("${previa}" y "${r.key}").`
        );
        continue;
      }
      ramaDe.set(id, r.key);
    }
  }
  const sinRama = modulo.enrollments.filter((e) => !e.enBaja && !ramaDe.has(e.id));
  if (sinRama.length > 0) {
    falla(
      422,
      "inscripcion_sin_rama",
      `Falta asignar a: ${sinRama.map((e) => e.name).join(", ")}. Cada alumno activo va a una sola rama.`
    );
  }

  // ---- Datos que quedarían huérfanos ----
  const primera = ramas[0];
  const mudan = modulo.enrollments.filter((e) => {
    const k = ramaDe.get(e.id);
    return k !== undefined && primera !== undefined && k !== primera.key;
  });
  if (modulo.assessmentsCount > 0) {
    const conDatos = mudan.filter((e) => e.datosDeEvaluacion > 0);
    if (conDatos.length > 0) {
      falla(
        409,
        "evaluaciones_con_datos",
        `El módulo tiene evaluaciones y ${conDatos.map((e) => e.name).join(", ")} ya tiene notas, entregas o correcciones: ` +
          "mudarlo a otra cohorte las dejaría apuntando a evaluaciones de otro grupo. Resolvelo antes de dividir."
      );
    }
  }
  const conCertificado = modulo.enrollments.filter((e) => e.certificados > 0);
  if (conCertificado.length > 0) {
    falla(
      409,
      "certificados_emitidos",
      `Ya hay certificados emitidos de este módulo (${conCertificado.map((e) => e.name).join(", ")}): cambiar el curso del grupo los dejaría inconsistentes.`
    );
  }
  if (modulo.exclusiones > 0) {
    falla(409, "modulo_con_exclusiones", "El módulo tiene alumnos sacados a mano de él (exclusiones): revisalas antes de dividir.");
  }
  if (modulo.accesosOffline > 0) {
    falla(409, "acceso_offline_del_grupo", "El módulo da acceso a cursos offline a todo el grupo: reasignalo por rama antes de dividir.");
  }

  if (errores.length > 0) return { ok: false, errores };

  // ---- Las ramas del plan ----
  const marcasDe = (e: InscripcionDelModulo) => e.marcasEnClases;
  const salida: RamaDelPlan[] = ramas.map((r, i) => {
    const conserva = i === 0;
    // Las personas de baja sin rama se quedan en la original.
    const ids = [
      ...r.enrollmentIds,
      ...(conserva ? modulo.enrollments.filter((e) => e.enBaja && !ramaDe.has(e.id)).map((e) => e.id) : []),
    ];
    const propias = ids.map((id) => delModulo.get(id)!);
    const marcas: MarcaAMover[] = conserva
      ? []
      : propias.flatMap((e) => marcasDe(e).map((claseId) => ({ enrollmentId: e.id, claseId })));
    const total = propias.reduce((n, e) => n + marcasDe(e).length, 0);
    return {
      key: r.key,
      name: r.name.trim(),
      conservaOriginal: conserva,
      cursoNuevo: "newName" in r.course ? r.course.newName.trim() : null,
      courseId: "id" in r.course ? r.course.id : null,
      teacherId: r.teacherId,
      alumnos: ids.length,
      enrollmentIds: ids,
      clasesACopiar: conserva ? 0 : modulo.classes.length,
      marcasAMover: marcas,
      marcasQueSeQuedan: conserva ? total : 0,
      copiaEvaluaciones: !conserva && modulo.assessmentsCount > 0,
    };
  });

  // ---- Avisos (no bloquean) ----
  const avisos: string[] = [];
  const claseIdsConMarca = new Set(modulo.enrollments.flatMap(marcasDe));
  const sinMarcas = modulo.classes.filter((c) => !claseIdsConMarca.has(c.id));
  if (sinMarcas.length > 0) {
    avisos.push(`${sinMarcas.length} clase(s) del módulo no tienen ninguna marca de asistencia: se copian igual, sin marcas.`);
  }
  const sinCopiar = modulo.classes.filter((c) => c.hasRecording).length;
  if (sinCopiar > 0) {
    avisos.push(`${sinCopiar} clase(s) tienen grabación: se copia a cada rama como enlace manual (la sincronización con Zoom no lo pisa).`);
  }
  if (modulo.classes.some((c) => c.teacherId !== null)) {
    avisos.push("Hay clases con profesor suplente: las copias nacen sin profesor propio (cada rama tiene el suyo).");
  }
  if (modulo.materialDelGrupo > 0) {
    avisos.push(`El material y avisos del grupo (${modulo.materialDelGrupo}) quedan en la cohorte original; copialos a mano si hacen falta.`);
  }
  if (modulo.costos > 0) {
    avisos.push(`Los costos del grupo (${modulo.costos}) quedan en la cohorte original.`);
  }
  const bajas = modulo.enrollments.filter((e) => e.enBaja);
  if (bajas.length > 0) {
    avisos.push(`${bajas.length} inscripción(es) de personas dadas de baja: las que no se asignan quedan en la rama original.`);
  }
  if (modulo.assessmentsCount > 0) {
    avisos.push(`Las ${modulo.assessmentsCount} evaluación(es) se copian (estructura, sin resultados) a cada rama nueva.`);
  }
  for (const r of salida) {
    if (r.teacherId === undefined && !r.conservaOriginal) {
      avisos.push(`La rama "${r.name}" no tiene profesor: se puede asignar después.`);
    }
    if (r.teacherId === null && r.conservaOriginal) {
      avisos.push(`La rama original "${r.name}" queda sin profesor.`);
    }
  }

  return {
    ok: true,
    ramas: salida,
    avisos,
    totales: {
      cursosACrear: salida.filter((r) => r.cursoNuevo !== null).length,
      cohortesACrear: salida.filter((r) => !r.conservaOriginal).length,
      clasesACrear: salida.reduce((n, r) => n + r.clasesACopiar, 0),
      marcasAMover: salida.reduce((n, r) => n + r.marcasAMover.length, 0),
      inscripcionesAMover: salida.filter((r) => !r.conservaOriginal).reduce((n, r) => n + r.alumnos, 0),
    },
  };
}

/* ============================================================
 * Cuerpo del pedido
 * ============================================================ */

const ramaSchema = z
  .object({
    key: z.string().trim().min(1).max(60),
    name: z.string().trim().min(1).max(120),
    course: z.union([
      z.object({ id: z.string().min(1) }).strict(),
      z.object({ newName: z.string().trim().min(1).max(160) }).strict(),
    ]),
    teacherId: z.string().min(1).nullable().optional(),
    enrollmentIds: z.array(z.string().min(1)).min(1).max(500),
  })
  .strict();

export const dividirModuloSpecSchema = z.object({ branches: z.array(ramaSchema).min(2).max(10) }).strict();

/** `dryRun` por defecto en TRUE: una ejecución real exige `dryRun: false` explícito. */
export const dividirModuloBodySchema = z
  .object({
    dryRun: z.boolean().default(true),
    branches: z.array(ramaSchema).min(2).max(10),
  })
  .strict();
