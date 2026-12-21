import { asc, eq } from "drizzle-orm";
import { etapasSinCursarDeMadre } from "@/server/disciplinas";
import { GRUPO_SIN_CERTIFICADO, grupoEmiteCertificado } from "@/lib/taller-config";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { inscripcionVigente } from "@/lib/db/enrollment-baja";
import { scoped } from "@/lib/db/tenant";
import { cursadaTermino, fechaCorta, finDeEspecializacion } from "@/lib/certificado";
import { fullName } from "@/lib/utils";
import { formatHoras, horasDesdeDb } from "@/lib/course-duration";
import { snapshotActual } from "@/server/certificate-pdf";
import {
  cohortGrading,
  generateCertificateCode,
  programGrading,
  type GradingResult,
} from "@/server/grading";
import { dispensaVigente, listarHijasDeVarias, tieneHijas } from "@/server/program-modules";
import { programaConfirmado, visibilidadSegun } from "@/lib/resultado-final";
import {
  estadosAfirmados,
  resultadoConfirmadoPorInscripcion,
} from "@/server/resultados-confirmados";

/**
 * 010 — Emisión y verificación de certificados.
 *
 * Dos garantías que gobiernan el módulo:
 *
 * 1. **Idempotencia** (FR-007, constitución IV): emitir dos veces devuelve el
 *    MISMO certificado. El índice único sobre `enrollment_id` es la garantía
 *    dura; el chequeo previo solo evita el error feo.
 * 2. **El endpoint público expone lo mínimo** (FR-009): alumno, curso,
 *    cohorte y fecha. Nunca notas, nunca datos de contacto. Quien verifica un
 *    certificado no tiene por qué enterarse de nada más.
 *
 * 028 fase 5 le suma dos CONDICIONES de emisión, y ninguna vive en la
 * pantalla —las dos se comprueban acá, así que no se pueden saltear llamando
 * al endpoint directamente—:
 *
 * - **El curso tiene que otorgar certificado** (`course.grants_certificate`,
 *   regla del dueño de 2026-09-09). No todo producto de la academia entrega
 *   uno.
 * - **El certificado general de una especialización exige TODAS las hijas
 *   aprobadas** (FR-020). La unicidad de `enrollment_id` hace el resto: se
 *   emite una sola vez.
 */

export type CertificateDto = {
  id: string;
  code: string;
  issuedAt: string;
  attendancePct: number | null;
  historical: boolean;
  revokedAt: string | null;
  revokeReason: string | null;
  /**
   * 028 (FR-026) — `true` cuando la inscripción tiene una dispensa de
   * asistencia vigente.
   *
   * Viaja AL LADO de `attendancePct`, nunca adentro: el porcentaje congelado
   * es el REAL y está prohibido inflarlo para que la emisión "cierre". El
   * hecho es que faltó y que alguien lo habilitó igual, y las dos mitades
   * tienen que quedar escritas.
   */
  dispensada: boolean;
};

function serialize(
  c: typeof schema.certificate.$inferSelect,
  dispensada: boolean
): CertificateDto {
  return {
    id: c.id,
    code: c.code,
    issuedAt: c.issuedAt.toISOString(),
    attendancePct: c.attendancePct,
    historical: c.historical,
    revokedAt: c.revokedAt?.toISOString() ?? null,
    revokeReason: c.revokeReason,
    dispensada,
  };
}

/**
 * Emite el certificado de una inscripción.
 *
 * Solo a alumnos APROBADOS (FR-006). La única excepción es `historical`
 * (DV-004): las cohortes anteriores al sistema no tienen notas ni asistencia
 * cargadas, así que emitir a pedido requiere saltear el requisito — y queda
 * marcado en la fila para que nadie lo confunda con una aprobación
 * verificada.
 */
export async function issueCertificate(
  organizationId: string,
  enrollmentId: string,
  opts: { historical?: boolean; issuedBy?: string | null; now?: Date } = {}
): Promise<GradingResult<CertificateDto>> {
  const r = await emitirCertificado(organizationId, enrollmentId, opts);
  return r.ok ? { ok: true, data: r.data.certificate } : r;
}

/**
 * La emisión, diciendo además si el certificado se CREÓ ahora o ya existía:
 * "Emitir a todos" (038, FR-009) tiene que poder contar los dos casos por
 * separado, y `issueCertificate` responde igual a los dos (FR-007).
 */
async function emitirCertificado(
  organizationId: string,
  enrollmentId: string,
  opts: { historical?: boolean; issuedBy?: string | null; now?: Date }
): Promise<GradingResult<{ certificate: CertificateDto; created: boolean }>> {
  const db = getDb();
  const now = opts.now ?? new Date();

  /**
   * La inscripción se lee PRIMERO, con su curso y su dispensa colgados de la
   * misma consulta.
   *
   * Antes se leía después del certificado existente, y el orden cambió por
   * FR-026: la dispensa tiene que viajar también en la respuesta idempotente,
   * o la pantalla que muestra un certificado ya emitido perdería la marca que
   * explica su porcentaje. Es un `leftJoin` y no una consulta más.
   */
  const enrollmentRows = await db
    .select({
      id: schema.enrollment.id,
      cohortId: schema.enrollment.cohortId,
      grantsCertificate: schema.course.grantsCertificate,
      // 2026-10-29 — Config del grupo si es un taller (`src/lib/taller-config.ts`).
      courseKind: schema.course.kind,
      registrationStatus: schema.cohort.registrationStatus,
      issuesCertificate: schema.cohort.issuesCertificate,
      // 038 (FR-008) — la fecha de fin viaja en la MISMA consulta.
      cohortEndDate: schema.cohort.endDate,
      attendanceWaiverAt: schema.enrollment.attendanceWaiverAt,
      attendanceWaiverReason: schema.enrollment.attendanceWaiverReason,
      attendanceWaiverRevokedAt: schema.enrollment.attendanceWaiverRevokedAt,
      withdrawnAt: schema.enrollment.withdrawnAt,
    })
    .from(schema.enrollment)
    .leftJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .leftJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.id, enrollmentId)
      )
    )
    .limit(1);
  const enrollment = enrollmentRows[0];
  if (!enrollment?.cohortId) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Inscripción no encontrada o sin grupo",
    };
  }
  // Una baja no recibe certificado nuevo (los ya emitidos no se tocan).
  if (enrollment.withdrawnAt) {
    return {
      ok: false,
      status: 422,
      code: "de_baja",
      message: "La inscripción está dada de baja: reactivala para poder emitirle el certificado.",
    };
  }
  const dispensada = dispensaVigente(enrollment);

  /**
   * 2026-10-29 — Un grupo de taller que NO emite no emite ni devuelve
   * certificados: los ya emitidos quedan SUSPENDIDOS (la fila no se toca; si
   * el grupo vuelve a "emite", vuelven a valer).
   */
  if (!grupoEmiteCertificado(enrollment)) {
    return { ok: false, ...GRUPO_SIN_CERTIFICADO };
  }

  const existing = await db
    .select()
    .from(schema.certificate)
    .where(
      scoped(
        schema.certificate.organizationId,
        organizationId,
        eq(schema.certificate.enrollmentId, enrollmentId)
      )
    )
    .limit(1);
  /**
   * FR-007 — emitir de nuevo devuelve el mismo, no crea otro ni falla. Y va
   * ANTES de la bandera del curso a propósito: un certificado ya emitido
   * sigue siendo válido aunque la academia deje de entregar el de ese curso.
   * Lo emitido no se desemite por un cambio de catálogo.
   */
  if (existing[0]) {
    /**
     * 024 (SC-004) — Un certificado ANULADO no se re-emite apretando otra vez
     * el mismo botón.
     *
     * `certificate.enrollment_id` es UNIQUE, así que esta fila es la única que
     * la inscripción puede tener y las otras dos salidas mienten: devolverla
     * como `ok` le diría a la pantalla "certificado emitido" sobre un papel
     * sin validez, y limpiar la anulación borraría la evidencia de que alguien
     * la decidió, con su motivo y su autor. Se dice lo que pasa.
     */
    if (existing[0].revokedAt) {
      return {
        ok: false,
        status: 409,
        code: "certificado_anulado",
        message: `El certificado de esta inscripción se anuló el ${existing[0].revokedAt.toLocaleDateString("es-UY")}: no se vuelve a emitir sobre la anulación`,
      };
    }
    return {
      ok: true,
      data: { certificate: serialize(existing[0], dispensada), created: false },
    };
  }

  /**
   * La regla del dueño (2026-09-09): sólo se emite si el curso lo otorga.
   *
   * Vale también para la emisión histórica (010, DV-004): esa excepción
   * saltea notas y asistencia —lo que no se pudo verificar—, no el catálogo.
   * Lo que la bandera dice es qué vende la academia, y de eso no hay cohorte
   * vieja que exima.
   */
  if (enrollment.grantsCertificate === false) {
    return {
      ok: false,
      status: 422,
      code: "curso_sin_certificado",
      message: "No se puede emitir: este curso no otorga certificado",
    };
  }

  let attendancePct: number | null = null;

  /**
   * 038 (FR-008, SC-003) — No se emite antes de que la cursada termine.
   *
   * Vale también para la histórica cuando la fecha está cargada y es futura:
   * esa excepción saltea notas y asistencia de cohortes VIEJAS, y una cohorte
   * que todavía no terminó no es vieja. Una histórica sin fecha de fin sí
   * pasa: es justo el dato que las cohortes anteriores al sistema no tienen.
   *
   * La especialización se mira más abajo: su fin puede ser el del último
   * módulo, y eso se sabe recién al caminar el recorrido.
   */
  const esMadre = !opts.historical && (await tieneHijas(organizationId, enrollmentId));
  if (!esMadre) {
    const termino = cursadaTermino(enrollment.cohortEndDate, now);
    if (termino === false || (termino === null && !opts.historical)) {
      return noTermino(enrollment.cohortEndDate ?? null);
    }
  }

  if (!opts.historical) {
    /**
     * 028 (FR-020, FR-033) — ¿Es la inscripción MADRE de una especialización?
     * Se responde por la PRESENCIA de hijas, nunca por una bandera. Una madre
     * sin hijas cargadas no es una madre: cae al camino de siempre.
     */
    if (esMadre) {
      const programa = await programGrading(organizationId, enrollmentId);
      if (!programa) {
        return { ok: false, status: 404, code: "not_found", message: "Alumno no encontrado" };
      }
      // 2026-10-29 — Algún módulo terminó sin la asistencia completa: no hay general.
      const afirmadoMadre = (await estadosAfirmados(organizationId, [enrollmentId])).get(enrollmentId);
      if (afirmadoMadre?.sinResultado) return grupoIncompleto();
      /**
       * 0086 — El general sale de los resultados CONFIRMADOS de los módulos
       * (`programaConfirmado`), nunca del cálculo: la planilla del programa
       * es una sugerencia.
       */
      const confirmados = await resultadoConfirmadoPorInscripcion(
        organizationId,
        programa.modules.map((m) => m.enrollmentId)
      );
      const compuesto = programaConfirmado(
        programa.modules.map((m) => confirmados.get(m.enrollmentId) ?? null),
        // 2026-12-15 — Sin disciplina elegida en una etapa con ramas no hay general.
        await etapasSinCursarDeMadre(organizationId, {
          enrollmentId,
          cohortId: programa.cohortId,
        })
      );
      if (compuesto.state !== "aprobado") {
        // SC-010 — las razones nombran el módulo que las causó.
        const culpables = programa.modules.flatMap((m) => {
          const c = confirmados.get(m.enrollmentId) ?? null;
          if (compuesto.state === "reprobado") return c === "reprobado" ? [`${m.label}: reprobado`] : [];
          return c === null ? [`${m.label}: sin confirmar`] : [];
        });
        const razones = [...compuesto.reasons, ...culpables];
        return {
          ok: false,
          status: 422,
          code: compuesto.state === "reprobado" ? "not_approved" : "resultado_sin_confirmar",
          message:
            razones.length > 0
              ? `No se puede emitir: ${razones.join("; ")}`
              : "No se puede emitir: faltan módulos por aprobar",
        };
      }
      /**
       * 038 (FR-008) — El general, cuando termina la especialización: la
       * fecha de fin de la camada o, si no se cargó, la del último módulo.
       */
      const fin = finDeEspecializacion(
        enrollment.cohortEndDate,
        programa.modules.map((m) => (m.endDate ? new Date(m.endDate) : null))
      );
      if (cursadaTermino(fin, now) !== true) return noTermino(fin);
      /**
       * No existe "la asistencia de la especialización" y no se inventa un
       * promedio: cada módulo tiene su cronograma y su propio mínimo (regla
       * 5, DV-002). Congelar un número que no se calcula en ningún otro lado
       * sería congelar algo que después nadie puede reproducir. El general
       * queda con `attendance_pct` en NULL y la asistencia real vive, módulo
       * por módulo, en el certificado de cada uno.
       */
    } else {
      const grading = await cohortGrading(organizationId, enrollment.cohortId);
      const student = grading?.students.find((s) => s.enrollmentId === enrollmentId);
      if (!student) {
        return { ok: false, status: 404, code: "not_found", message: "Alumno no encontrado" };
      }
      // 2026-10-29 — Grupo terminado sin la asistencia completa: no hay resultado ni certificado.
      if (grading && grading.grupoSinResultado) return grupoIncompleto();
      /**
       * 0086 — Se emite SOLO con el resultado final CONFIRMADO como aprobado
       * (decisión del dueño 2026-10-23). La sugerencia de la planilla
       * (`student.state`) no alcanza: la aprobación nunca es automática.
       */
      const confirmado = student.finalResult?.result ?? null;
      if (confirmado === null) {
        return {
          ok: false,
          status: 422,
          code: "resultado_sin_confirmar",
          message:
            "Todavía no se puede emitir: falta confirmar el resultado final del alumno.",
        };
      }
      if (confirmado !== "aprobado") {
        return {
          ok: false,
          status: 422,
          code: "not_approved",
          message: "No se puede emitir: el resultado final confirmado es reprobado.",
        };
      }
      /**
       * FR-026 — el porcentaje REAL, tal como lo devuelve la planilla. Con
       * dispensa el alumno aprueba igual, pero el número que se congela sigue
       * siendo el que efectivamente asistió: inflarlo para que la emisión
       * "cierre" sería falsificar el dato para que la pantalla quede prolija.
       */
      attendancePct = student.attendancePct;
    }
  }

  /**
   * 038 (FR-004) — Lo que el PDF va a decir, CONGELADO ahora: si mañana se
   * corrige el nombre del alumno o se renombra el curso, el certificado que
   * ya tiene en la mano no cambia. `null` solo si la inscripción perdió su
   * cohorte en el medio; la descarga cae a los datos del momento.
   */
  const snapshot = await snapshotActual(organizationId, enrollmentId);

  const inserted = await db
    .insert(schema.certificate)
    .values({
      id: newId("certificate"),
      organizationId,
      enrollmentId,
      code: generateCertificateCode(),
      attendancePct,
      historical: opts.historical ?? false,
      issuedBy: opts.issuedBy ?? null,
      snapshot,
    })
    .returning();

  return {
    ok: true,
    data: { certificate: serialize(inserted[0]!, dispensada), created: true },
  };
}

/** 2026-10-29 — El 422 de un grupo terminado sin la asistencia completa. */
function grupoIncompleto(): { ok: false; status: 422; code: string; message: string } {
  return {
    ok: false,
    status: 422,
    code: "grupo_incompleto",
    message:
      "No se puede emitir: el grupo terminó sin la asistencia completa. Primero hay que pasar lista en todas las clases dictadas y confirmar el resultado final.",
  };
}

/** 038 (FR-008) — El 422 que dice CUÁNDO se va a poder emitir. */
function noTermino(fin: Date | null): { ok: false; status: 422; code: string; message: string } {
  return {
    ok: false,
    status: 422,
    code: "cursada_no_terminada",
    message: fin
      ? `Todavía no se puede emitir: la cursada termina el ${fechaCorta(fin)}`
      : "Todavía no se puede emitir: el grupo no tiene fecha de fin cargada",
  };
}

/* ============================================================
 * 038 (FR-009/FR-010) — Emitir a todos los aprobados
 * ============================================================ */

export type ResultadoDeEmision = {
  enrollmentId: string;
  alumno: string;
  /** Qué certificado: el curso, el módulo o "Certificado general". */
  certificado: string;
  estado:
    | "emitido"
    | "ya_emitido"
    | "no_aprobado"
    | "sin_confirmar"
    | "grupo_incompleto"
    | "no_terminado"
    | "no_emitido";
  /** Por qué no, en palabras de la emisión de a uno. `null` si salió. */
  motivo: string | null;
};

function estadoDe(
  r: GradingResult<{ created: boolean }>
): Pick<ResultadoDeEmision, "estado" | "motivo"> {
  if (r.ok) return { estado: r.data.created ? "emitido" : "ya_emitido", motivo: null };
  if (r.code === "not_approved") return { estado: "no_aprobado", motivo: r.message };
  // 0086 — Sin resultado final confirmado: se saltea y se informa.
  if (r.code === "resultado_sin_confirmar") return { estado: "sin_confirmar", motivo: r.message };
  if (r.code === "grupo_incompleto") return { estado: "grupo_incompleto", motivo: r.message };
  if (r.code === "cursada_no_terminada") return { estado: "no_terminado", motivo: r.message };
  return { estado: "no_emitido", motivo: r.message };
}

/**
 * 038 (FR-009/FR-010) — "Emitir a todos los aprobados" de una cohorte.
 *
 * No hay una regla nueva acá: es `emitirCertificado` alumno por alumno, con
 * TODAS sus condiciones —aprobado, terminado, curso que otorga, anulado que
 * no se re-emite—, así que el resultado es exactamente el que daría apretar
 * "Emitir" en cada fila. Idempotente por construcción (FR-007): correrlo dos
 * veces devuelve "ya emitido" donde la primera dijo "emitido".
 *
 * En una ESPECIALIZACIÓN (FR-010) recorre cada inscripción madre: primero los
 * módulos que cursó —cada uno se emite si ESE módulo está aprobado— y después
 * el general, que solo sale si aprobó todos. Quien no aprobó todo se queda
 * con los de sus módulos aprobados.
 *
 * `null` = la cohorte no existe en esta organización.
 */
export async function emitirATodos(
  organizationId: string,
  cohortId: string,
  opts: { issuedBy?: string | null; now?: Date } = {}
): Promise<ResultadoDeEmision[] | null> {
  const db = getDb();
  const cohorts = await db
    .select({ id: schema.cohort.id, isSpecialization: schema.cohort.isSpecialization })
    .from(schema.cohort)
    .where(scoped(schema.cohort.organizationId, organizationId, eq(schema.cohort.id, cohortId)))
    .limit(1);
  const cohort = cohorts[0];
  if (!cohort) return null;

  const inscripciones = await db
    .select({
      id: schema.enrollment.id,
      firstName: schema.contact.firstName,
      lastName: schema.contact.lastName,
      courseName: schema.course.name,
      cohortName: schema.cohort.name,
    })
    .from(schema.enrollment)
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .innerJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(
      scoped(
        schema.enrollment.organizationId,
        organizationId,
        eq(schema.enrollment.cohortId, cohortId),
        // No se emite certificado a quien se dio de baja del grupo.
        inscripcionVigente()
      )
    )
    .orderBy(asc(schema.contact.firstName), asc(schema.contact.lastName));

  const hijas = cohort.isSpecialization
    ? await listarHijasDeVarias(
        organizationId,
        inscripciones.map((i) => i.id)
      )
    : [];

  const salida: ResultadoDeEmision[] = [];
  for (const i of inscripciones) {
    const alumno = fullName(i);
    for (const h of hijas.filter((x) => x.parentEnrollmentId === i.id)) {
      const r = await emitirCertificado(organizationId, h.id, opts);
      salida.push({
        enrollmentId: h.id,
        alumno,
        certificado: h.cohortName ?? h.courseName ?? "Módulo",
        ...estadoDe(r),
      });
    }
    const r = await emitirCertificado(organizationId, i.id, opts);
    salida.push({
      enrollmentId: i.id,
      alumno,
      certificado: cohort.isSpecialization ? "Certificado general" : i.cohortName ?? i.courseName,
      ...estadoDe(r),
    });
  }
  return salida;
}

/**
 * Anula un certificado con motivo, conservando el registro (FR-008). No se
 * borra: un certificado que desaparece deja sin explicación al alumno que lo
 * tiene impreso en la mano.
 */
export async function revokeCertificate(
  organizationId: string,
  certificateId: string,
  input: { reason: string; revokedBy?: string | null }
): Promise<GradingResult<CertificateDto>> {
  const db = getDb();

  const rows = await db
    .select({
      certificate: schema.certificate,
      // 028 (FR-026) — la dispensa viaja en la MISMA consulta, para que el
      // DTO diga lo mismo se emita o se anule. Es un `innerJoin` sobre la
      // inscripción que el certificado ya referencia, no una consulta más.
      attendanceWaiverAt: schema.enrollment.attendanceWaiverAt,
      attendanceWaiverReason: schema.enrollment.attendanceWaiverReason,
      attendanceWaiverRevokedAt: schema.enrollment.attendanceWaiverRevokedAt,
    })
    .from(schema.certificate)
    .innerJoin(schema.enrollment, eq(schema.certificate.enrollmentId, schema.enrollment.id))
    .where(
      scoped(
        schema.certificate.organizationId,
        organizationId,
        eq(schema.certificate.id, certificateId)
      )
    )
    .limit(1);
  const row = rows[0];
  if (!row) {
    return { ok: false, status: 404, code: "not_found", message: "Certificado no encontrado" };
  }
  if (row.certificate.revokedAt) {
    return { ok: false, status: 409, code: "already_revoked", message: "Ya estaba anulado" };
  }
  const dispensada = dispensaVigente(row);

  const updated = await db
    .update(schema.certificate)
    .set({
      revokedAt: new Date(),
      revokedBy: input.revokedBy ?? null,
      revokeReason: input.reason,
    })
    /*
      Scopeada desde 028 fase 5. La línea venía del 010 con un `eq` pelado, y
      aunque el `select` de arriba sí filtra por organización, apoyar la
      escritura en el orden de las llamadas dentro de esta función es una
      defensa que dura hasta que alguien reordene dos líneas. Constitución III
      no admite el atajo — y aplicárselo a la dispensa y no acá sería sostener
      dos varas para el mismo riesgo.
    */
    .where(
      scoped(
        schema.certificate.organizationId,
        organizationId,
        eq(schema.certificate.id, certificateId)
      )
    )
    .returning();

  return { ok: true, data: serialize(updated[0]!, dispensada) };
}

/**
 * 024 (SC-004) — Anula el certificado de una INSCRIPCIÓN.
 *
 * Existe porque las pantallas del staff manejan la inscripción, no el id del
 * certificado: la planilla de la cohorte y el legajo llevan el código y la
 * fecha, y es a `/api/enrollments/:id/certificate` a donde ya le piden la
 * emisión. Resolver acá el id evita que cada pantalla tenga que ir a buscarlo.
 *
 * La regla de la anulación —quién, por qué, y que la primera no se pise— vive
 * entera en `revokeCertificate`, una sola vez.
 */
export async function revokeEnrollmentCertificate(
  organizationId: string,
  enrollmentId: string,
  input: { reason: string; revokedBy?: string | null }
): Promise<GradingResult<CertificateDto>> {
  const rows = await getDb()
    .select({ id: schema.certificate.id })
    .from(schema.certificate)
    .where(
      scoped(
        schema.certificate.organizationId,
        organizationId,
        eq(schema.certificate.enrollmentId, enrollmentId)
      )
    )
    .limit(1);

  const certificateId = rows[0]?.id;
  if (!certificateId) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Esta inscripción no tiene certificado emitido",
    };
  }

  return revokeCertificate(organizationId, certificateId, input);
}

export type PublicCertificate =
  | {
      code: string;
      status: "valido" | "anulado";
      student: string;
      course: string;
      cohort: string | null;
      issuedAt: string;
      hours: string | null;
      valid: boolean;
      revokedAt: string | null;
    }
  | {
      /**
       * 0086 — SUSPENDIDO: emitido, pero el resultado final todavía no está
       * confirmado como aprobado. No se valida y no viaja NINGÚN dato de la
       * persona ni del curso: solo que no está disponible por ahora.
       */
      code: string;
      /** `no_valido` (2026-10-29): grupo terminado sin asistencia completa; cuenta como anulado. */
      status: "suspendido";
      valid: false;
    }
  | { code: string; status: "no_valido"; valid: false };

/**
 * 010 (FR-009) — Verificación pública por código.
 *
 * Devuelve SOLO lo que hace falta para confirmar que el certificado es real:
 * alumno, curso, cohorte y fecha. Nada de notas, asistencia, teléfono ni
 * correo. Quien verifica suele ser un empleador, y no tiene por qué recibir
 * el legajo del alumno.
 *
 * Un certificado anulado NO desaparece: responde con `valid: false` y su
 * fecha de anulación. Decir "no existe" sobre algo que sí se emitió es peor
 * que decir "se anuló".
 */
export async function verifyCertificate(code: string): Promise<PublicCertificate | null> {
  const db = getDb();

  const rows = await db
    .select({
      certificate: schema.certificate,
      contact: schema.contact,
      courseName: schema.course.name,
      cohortName: schema.cohort.name,
      totalHours: schema.course.totalHours,
      courseKind: schema.course.kind,
      registrationStatus: schema.cohort.registrationStatus,
      issuesCertificate: schema.cohort.issuesCertificate,
    })
    .from(schema.certificate)
    .innerJoin(schema.enrollment, eq(schema.certificate.enrollmentId, schema.enrollment.id))
    .innerJoin(schema.contact, eq(schema.enrollment.contactId, schema.contact.id))
    .innerJoin(schema.cohort, eq(schema.enrollment.cohortId, schema.cohort.id))
    .innerJoin(schema.course, eq(schema.cohort.courseId, schema.course.id))
    .where(eq(schema.certificate.code, code.trim().toUpperCase()))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  /**
   * 0086 — Un certificado sin resultado final confirmado como aprobado está
   * SUSPENDIDO: no se valida y no se dice de quién es ni de qué curso.
   */
  const visibilidad = visibilidadSegun(
    row.certificate.revokedAt,
    row.certificate.revokedAt
      ? undefined
      : (await estadosAfirmados(row.certificate.organizationId, [row.certificate.enrollmentId])).get(
          row.certificate.enrollmentId
        )
  );
  if (visibilidad === "suspendido") {
    return { code: row.certificate.code, status: "suspendido", valid: false };
  }
  /**
   * 2026-10-29 — Grupo terminado sin la asistencia completa: el certificado
   * NO es válido (se trata como anulado al leer) y no se dice de quién es.
   */
  if (visibilidad === "anulado_sin_asistencia") {
    return { code: row.certificate.code, status: "no_valido", valid: false };
  }

  // DV-005 — las horas del CURSO (lo que figura en la web y lo que el alumno
  // compró), no las efectivamente dictadas. Desde 0075 es la duración total
  // guardada en el curso ("37,5 horas"), no semanas × horas por semana.
  const totalHours = horasDesdeDb(row.totalHours);
  const hours = totalHours !== null && totalHours > 0 ? formatHoras(totalHours) : null;

  return {
    code: row.certificate.code,
    status: visibilidad,
    student: fullName(row.contact),
    course: row.courseName,
    cohort: row.cohortName,
    issuedAt: row.certificate.issuedAt.toISOString(),
    hours,
    valid: !row.certificate.revokedAt,
    revokedAt: row.certificate.revokedAt?.toISOString() ?? null,
  };
}
