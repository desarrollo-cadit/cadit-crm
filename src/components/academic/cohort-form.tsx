"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { CohortDto, CourseDto, SoftwareDto, TeacherDto } from "@/lib/types";
import { cn, WEEKDAY_LABELS } from "@/lib/utils";
import { AUTODESK_ID_MAX } from "@/lib/autodesk-id";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { notify } from "@/lib/notify";
import { entregaFinalValida } from "@/lib/entrega-final";
import { Modal, useDirty } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import type { CronogramaAutomatico } from "@/lib/cronograma-automatico";
import { COURSE_KIND_LABEL, MODULE_NAME_MAX, cursosParaSelector } from "@/lib/course-kind";
import { esDiaValido } from "@/lib/access-expiry";
import { entregaFinalSugerida, fechaDeFinSugerida } from "@/lib/fechas-de-cursada";
import type { RangoDeReceso } from "@/lib/recess";
import {
  fechasSugeridas,
  modulosSugeridos,
  nombreSugerido,
  type FechasDeModulo,
  type VistaPreviaDelClonDto,
} from "@/lib/clonar-grupo";
import { CohortBasePicker } from "@/components/academic/cohort-base-picker";

/** 023 — Lo mínimo del aula para poder elegirla: nombre e id. */
type RoomOption = { id: string; name: string };

function toDateInput(iso: string | null) {
  return iso ? iso.slice(0, 10) : "";
}

/**
 * 028 (seguimiento) — La especialización de la que se está creando un módulo,
 * desde su pestaña. Trae sus fechas para proponerlas: un módulo casi siempre
 * cae dentro del período de su especialización.
 */
export type ModuloDe = {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  /**
   * Las etapas que el programa ya tiene (una por lugar). Con ellas se puede
   * crear el módulo como RAMA PARALELA de una etapa: comparte su `position`.
   */
  etapas?: { position: number; label: string }[];
};

type Tipo = "comun" | "especializacion";

/**
 * 005 (T014, US1, FR-005) — alta/edición de una cohorte con toda la
 * información operativa: costo, horario, aula, temario, software y
 * profesor. `initial` presente = edición (PATCH); ausente = alta (POST).
 */
export function CohortForm({
  courses,
  teachers,
  software,
  cohorts,
  initial,
  moduloDe,
  onClose,
  onSaved,
  onTeacherCreated,
}: {
  courses: CourseDto[];
  teachers: TeacherDto[];
  software: SoftwareDto[];
  /**
   * 028 — Las camadas cargadas. Ya no se ofrecen como madre (el módulo se
   * crea desde la pestaña de su especialización); sirven para nombrar a la
   * madre cuando se edita un módulo.
   */
  cohorts?: CohortDto[];
  initial?: CohortDto | null;
  /** 028 (seguimiento) — Presente = alta de un módulo de esa especialización. */
  moduloDe?: ModuloDe | null;
  onClose: () => void;
  /** 034 (FR-001) — `autoEnrolled`: cuántos alumnos entraron solos al módulo nuevo. */
  onSaved: (info?: { autoEnrolled?: number }) => void;
  onTeacherCreated: (teacher: TeacherDto) => void;
}) {
  /**
   * 032 (FR-005) — Al agregar un módulo a una especialización: atarlo a un
   * curso que ya existe (lo de siempre) o crear un "Módulo nuevo" con nombre
   * propio, sin elegir AutoCAD ni ningún otro curso del catálogo. Arranca en
   * "nuevo" porque es el caso que esta fase vino a destrabar.
   */
  const [origenDelModulo, setOrigenDelModulo] = useState<"nuevo" | "existente">("nuevo");
  const [nombreDelModulo, setNombreDelModulo] = useState("");
  const moduloNuevo = Boolean(moduloDe) && origenDelModulo === "nuevo";
  /** "" = al final del programa; un número = rama paralela de la etapa con esa `position`. */
  const [lugarDelModulo, setLugarDelModulo] = useState("");
  /**
   * 032 — Los cursos de tipo módulo no se ofrecen al crear una cohorte común
   * (se pueden mostrar a pedido). En el alta de un módulo sí: "Curso
   * existente" acepta cualquier tipo.
   */
  const [incluirModulos, setIncluirModulos] = useState(false);
  const cursosOfrecidos = useMemo(
    () =>
      cursosParaSelector(courses, {
        incluirModulos: incluirModulos || Boolean(moduloDe),
        seleccionado: initial?.courseId,
      }),
    [courses, incluirModulos, moduloDe, initial?.courseId]
  );
  const [courseId, setCourseId] = useState(
    initial?.courseId ?? cursosOfrecidos[0]?.id ?? ""
  );
  const hayModulos = courses.some((c) => c.kind === "modulo");
  const [name, setName] = useState(initial?.name ?? "");
  const [startDate, setStartDate] = useState(
    toDateInput(initial?.startDate ?? moduloDe?.startDate ?? null)
  );
  const [endDate, setEndDate] = useState(
    toDateInput(initial?.endDate ?? moduloDe?.endDate ?? null)
  );
  // 0083 — La entrega final del grupo: posterior al fin (lo valida el servidor).
  const [deliveryDeadline, setDeliveryDeadline] = useState(
    toDateInput(initial?.deliveryDeadline ?? null)
  );
  // 2026-10-29 — Solo los grupos de curso TALLER (default: ambas marcadas).
  const [hasAssessments, setHasAssessments] = useState(initial?.hasAssessments ?? true);
  const [issuesCertificate, setIssuesCertificate] = useState(initial?.issuesCertificate ?? true);
  const esTaller = courses.find((c) => c.id === courseId)?.kind === "taller";
  const [teacherId, setTeacherId] = useState(initial?.teacher?.id ?? "");
  const [cost, setCost] = useState<number | null>(initial?.cost ?? null);
  const [frequency, setFrequency] = useState(initial?.frequency ?? "");
  const [startTime, setStartTime] = useState(initial?.startTime ?? "");
  const [endTime, setEndTime] = useState(initial?.endTime ?? "");
  // 005 iteración 4 — días de la semana en que dicta, para el calendario
  // semanal (feedback en vivo: antes no existía, la cohorte aparecía todos
  // los días del rango). Índices 0=lunes..6=domingo.
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(
    initial?.daysOfWeek ? initial.daysOfWeek.split(",").map(Number) : []
  );
  const [classroom, setClassroom] = useState(initial?.classroom ?? "");
  /**
   * 023 — Las aulas se piden acá y no vienen del padre: el formulario es lo
   * único que las necesita, y bajarlas siempre encarecería la pantalla de
   * gestión entera para una lista de cinco que casi nunca cambia.
   */
  const [virtualRoomId, setVirtualRoomId] = useState(initial?.virtualRoomId ?? "");
  /**
   * 025 — El enlace de la reunión RECURRENTE. La columna existe desde la 013 y
   * nunca tuvo formulario: por eso las 41 cohortes reales la tienen vacía.
   */
  const [meetingUrl, setMeetingUrl] = useState(initial?.meetingUrl ?? "");
  const [rooms, setRooms] = useState<RoomOption[]>([]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/virtual-rooms").catch(() => null);
      if (!res?.ok) return;
      const body = (await res.json()) as { rooms: RoomOption[] };
      setRooms(body.rooms);
    })();
  }, []);
  const [capacity, setCapacity] = useState(initial?.capacity?.toString() ?? "");
  /**
   * 009/010 — mínimo de asistencia para aprobar. Vacío = hereda el del curso.
   * Sin esto cargado, la regla de aprobación solo mira las evaluaciones.
   */
  const [minAttendancePct, setMinAttendancePct] = useState(
    initial?.minAttendancePct?.toString() ?? ""
  );
  /**
   * 007 — El enlace del grupo ya se guardaba (columna `whatsapp_group_link`,
   * 005) pero no había dónde cargarlo: quedaba solo para el seed y ninguna
   * pantalla lo pedía. Es por cohorte y no por curso porque cada edición
   * tiene su propio grupo.
   */
  const [whatsappGroupLink, setWhatsappGroupLink] = useState(
    initial?.whatsappGroupLink ?? ""
  );
  /** 2026-12-03 — Id de Autodesk del grupo: texto corto que se pega tal cual. */
  const [autodeskId, setAutodeskId] = useState(initial?.autodeskId ?? "");
  const [softwareIds, setSoftwareIds] = useState<string[]>(
    initial?.software.map((s) => s.id) ?? []
  );
  /**
   * 028 (seguimiento) — Qué ES esta cohorte, decidido arriba de todo.
   *
   * Antes el formulario tenía un selector de "camada padre" con cuarenta
   * cohortes sin fechas y un número de orden crudo (10/20/30) que nunca se
   * mostraba en ningún lado. Ahora:
   *
   * - una cohorte es **común** o **especialización**, y se elige primero;
   * - un **módulo** no se arma acá: se agrega desde la pestaña de su
   *   especialización, que ya sabe la madre y le asigna el lugar al final.
   *
   * Editar un módulo muestra de quién es, sin selector: mudarlo de programa
   * no es algo que se haga desde el formulario genérico.
   */
  const madreId = moduloDe?.id ?? initial?.parentCohortId ?? null;
  const esModulo = madreId !== null;
  const madreCargada = cohorts?.find((c) => c.id === madreId);
  const nombreDeMadre =
    moduloDe?.name ??
    (madreCargada ? (madreCargada.name ?? madreCargada.courseName) : "su especialización");
  const [tipo, setTipo] = useState<Tipo>(
    initial?.isSpecialization ? "especializacion" : "comun"
  );
  /**
   * Una especialización no dicta clases: sus clases son las de sus módulos
   * (DV-009). Profesor, horario, días, aulas, enlace de reunión y software son
   * de cada módulo, y ninguna pantalla los lee de la madre — pedirlos acá es
   * invitar a cargar un dato que no va a usar nadie.
   */
  const esEspecializacion = !esModulo && tipo === "especializacion";
  const [newTeacherName, setNewTeacherName] = useState("");
  /** 007 — La moneda del costo. Solo viaja al basarse en otro grupo (se copia la suya). */
  const [currency, setCurrency] = useState<CohortDto["currency"]>(initial?.currency ?? "UYU");

  /**
   * "Basar en un grupo existente" — solo en el alta de un grupo (no al editar
   * ni al agregar un módulo). Elegirlo precarga el formulario; todo sigue
   * editable. Al guardar, el servidor copia además material, evaluaciones y
   * módulos (`crearGrupoBasadoEn`).
   */
  const puedeBasarse = !initial && !moduloDe && (cohorts?.length ?? 0) > 0;
  const [base, setBase] = useState<CohortDto | null>(null);
  const [vistaBase, setVistaBase] = useState<VistaPreviaDelClonDto | null>(null);
  const [cargandoBase, setCargandoBase] = useState(false);
  const [errorBase, setErrorBase] = useState<string | null>(null);
  const [modulosBase, setModulosBase] = useState<FechasDeModulo[]>([]);
  const [modulosTocados, setModulosTocados] = useState<Set<string>>(new Set());
  /** Lo que la persona escribió a mano no se vuelve a sugerir al cambiar el inicio. */
  const [tocados, setTocados] = useState({ name: false, end: false, deadline: false });

  function sugerirFechas(
    origen: CohortDto,
    vista: VistaPreviaDelClonDto | null,
    inicio: string,
    yaTocados: typeof tocados,
    modulosYaTocados: Set<string>
  ) {
    if (!esDiaValido(inicio)) return;
    const sugeridas = fechasSugeridas(
      {
        startDate: origen.startDate.slice(0, 10),
        endDate: origen.endDate ? origen.endDate.slice(0, 10) : null,
        deliveryDeadline: origen.deliveryDeadline ? origen.deliveryDeadline.slice(0, 10) : null,
      },
      inicio
    );
    if (!yaTocados.name) setName(nombreSugerido(origen.name ?? origen.courseName, inicio));
    if (!yaTocados.end) setEndDate(sugeridas.endDate ?? "");
    if (!yaTocados.deadline) setDeliveryDeadline(sugeridas.deliveryDeadline ?? "");
    if (vista) {
      const nuevos = modulosSugeridos(vista.source.startDate, vista.modules, inicio);
      setModulosBase((prev) =>
        nuevos.map((n) => {
          const actual = prev.find((x) => x.sourceCohortId === n.sourceCohortId);
          return actual && modulosYaTocados.has(n.sourceCohortId) ? actual : n;
        })
      );
    }
  }

  function elegirBase(c: CohortDto) {
    setBase(c);
    setVistaBase(null);
    setErrorBase(null);
    setModulosBase([]);
    setModulosTocados(new Set());
    const limpios = { name: false, end: false, deadline: false };
    setTocados(limpios);
    // La configuración del grupo, editable. Ni el enlace de la reunión ni el
    // grupo de WhatsApp: son de la edición vieja.
    setTipo(c.isSpecialization ? "especializacion" : "comun");
    if (c.courseKind === "modulo") setIncluirModulos(true);
    setCourseId(c.courseId);
    setName(c.name ?? "");
    setTeacherId(c.teacher?.id ?? "");
    setCost(c.cost);
    setCurrency(c.currency);
    setFrequency(c.frequency ?? "");
    setStartTime(c.startTime ?? "");
    setEndTime(c.endTime ?? "");
    setDaysOfWeek(c.daysOfWeek ? c.daysOfWeek.split(",").map(Number) : []);
    setClassroom(c.classroom ?? "");
    // Un aula dada de baja no está en la lista: el grupo nuevo queda sin aula.
    setVirtualRoomId(
      c.virtualRoomId && rooms.some((r) => r.id === c.virtualRoomId) ? c.virtualRoomId : ""
    );
    setCapacity(c.capacity?.toString() ?? "");
    setMinAttendancePct(c.minAttendancePct?.toString() ?? "");
    setSoftwareIds(c.software.map((sw) => sw.id));
    setMeetingUrl("");
    setWhatsappGroupLink("");
    sugerirFechas(c, null, startDate, limpios, new Set());

    setCargandoBase(true);
    void fetch(`/api/cohorts/${c.id}/clone-preview`)
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as
          | (VistaPreviaDelClonDto & { error?: { message?: string } })
          | null;
        if (!res.ok || !body) {
          setErrorBase(body?.error?.message ?? "No se pudo revisar qué se copia de ese grupo.");
          return;
        }
        setVistaBase(body);
        sugerirFechas(c, body, startDate, limpios, new Set());
      })
      .catch(() => setErrorBase("No se pudo revisar qué se copia de ese grupo."))
      .finally(() => setCargandoBase(false));
  }

  /** Quitar la base vuelve al formulario vacío de siempre. */
  function quitarBase() {
    setBase(null);
    setVistaBase(null);
    setErrorBase(null);
    setModulosBase([]);
    setModulosTocados(new Set());
    setTocados({ name: false, end: false, deadline: false });
    setTipo("comun");
    setCourseId(cursosOfrecidos[0]?.id ?? "");
    setName("");
    setStartDate("");
    setEndDate("");
    setDeliveryDeadline("");
    setTeacherId("");
    setCost(null);
    setCurrency("UYU");
    setFrequency("");
    setStartTime("");
    setEndTime("");
    setDaysOfWeek([]);
    setClassroom("");
    setVirtualRoomId("");
    setMeetingUrl("");
    setCapacity("");
    setMinAttendancePct("");
    setWhatsappGroupLink("");
    setSoftwareIds([]);
  }

  function cambiarModuloBase(id: string, campo: "startDate" | "endDate", valor: string) {
    setModulosTocados((prev) => new Set(prev).add(id));
    setModulosBase((prev) =>
      prev.map((m) =>
        m.sourceCohortId === id ? { ...m, [campo]: campo === "endDate" ? valor || null : valor } : m
      )
    );
  }

  /**
   * Alta de un grupo común: el fin sale del inicio, los días de cursada y la
   * cantidad de clases del curso, y la entrega final 15 días después del fin.
   * Lo que la persona escribió a mano no se pisa; con una base, mandan sus
   * fechas (`sugerirFechas`). No cuenta recesos ni feriados.
   */
  const clasesDelCurso = courses.find((c) => c.id === courseId)?.classCount ?? null;
  const diasClave = daysOfWeek.join(",");
  // Los recesos de la academia (rangos y feriados anuales); si no cargan, se
  // sugiere sin ellos.
  const [recesos, setRecesos] = useState<RangoDeReceso[]>([]);
  useEffect(() => {
    if (initial || moduloDe) return;
    void (async () => {
      const res = await fetch("/api/recesses").catch(() => null);
      if (!res?.ok) return;
      const body = (await res.json().catch(() => null)) as { recesses?: RangoDeReceso[] } | null;
      setRecesos(body?.recesses ?? []);
    })();
  }, [initial, moduloDe]);
  useEffect(() => {
    if (initial || moduloDe || base || esEspecializacion) return;
    const fin = tocados.end
      ? endDate
      : fechaDeFinSugerida(startDate, daysOfWeek, clasesDelCurso, recesos);
    if (!tocados.end && fin) setEndDate(fin);
    if (!tocados.deadline && fin) {
      const entrega = entregaFinalSugerida(fin);
      if (entrega) setDeliveryDeadline(entrega);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- daysOfWeek va por diasClave
  }, [startDate, diasClave, clasesDelCurso, recesos, tocados.end, tocados.deadline, endDate, initial, moduloDe, base, esEspecializacion]);

  const [saving, setSaving] = useState(false);
  /** Validación del formulario (inline, junto al botón). Los fallos del servidor van en toast. */
  const [error, setError] = useState<string | null>(null);
  // 005 (US4/US5, FR-006/FR-008) — advertencias no bloqueantes que devuelve
  // la API tras guardar (licencias insuficientes / choque de horario del
  // profesor). La cohorte ya quedó guardada; esto solo informa.
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const changed = useDirty({
    origenDelModulo, nombreDelModulo, incluirModulos, courseId, name, startDate,
    endDate, deliveryDeadline, hasAssessments, issuesCertificate, teacherId, cost, frequency, startTime, endTime, daysOfWeek,
    classroom, virtualRoomId, meetingUrl, capacity, minAttendancePct,
    whatsappGroupLink, autodeskId, softwareIds, tipo, newTeacherName, base, modulosBase,
  });
  // Con las advertencias a la vista el grupo ya quedó guardado.
  const dirty = changed && !warnings;

  // 005 iteración 2 — filtra el selector de profesor por el curso elegido
  // (teacher_course, feedback en vivo del dueño). Si ninguno dicta ESE curso
  // todavía, mostramos la lista completa igual (mejor de más que bloquear).
  const teachersForCourse = useMemo(() => {
    // 032 — Un módulo nuevo todavía no tiene curso: nadie lo tiene asignado.
    if (!courseId || moduloNuevo) return teachers;
    const specific = teachers.filter((t) => t.courseIds.includes(courseId));
    return specific.length > 0 ? specific : teachers;
  }, [teachers, courseId, moduloNuevo]);
  const noSpecificTeachers =
    !moduloNuevo &&
    Boolean(courseId) &&
    teachers.length > 0 &&
    !teachers.some((t) => t.courseIds.includes(courseId));

  async function addTeacher() {
    const teacherName = newTeacherName.trim();
    if (!teacherName) return;
    const res = await fetch("/api/teachers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: teacherName }),
    }).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { teacher: TeacherDto };
    onTeacherCreated(data.teacher);
    setTeacherId(data.teacher.id);
    setNewTeacherName("");
  }

  function toggleSoftware(id: string) {
    setSoftwareIds((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  }

  function toggleDay(day: number) {
    setDaysOfWeek((prev) =>
      (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]).sort()
    );
  }

  async function submit() {
    if (moduloNuevo) {
      // 032 (FR-006) — sin nombre no se crea nada. El servidor lo vuelve a
      // validar; esto solo evita el viaje.
      if (!nombreDelModulo.trim()) {
        setError("El nombre del módulo es obligatorio.");
        return;
      }
      if (!startDate) {
        setError("Falta la fecha de inicio.");
        return;
      }
    } else if (!courseId || !startDate) {
      setError("Falta elegir el curso y la fecha de inicio.");
      return;
    }
    if (base && !vistaBase) {
      setError(errorBase ?? "Todavía se está revisando el grupo base. Probá de nuevo en un momento.");
      return;
    }
    if (base && vistaBase && vistaBase.modules.length > 0) {
      if (
        modulosBase.length !== vistaBase.modules.length ||
        modulosBase.some((m) => !esDiaValido(m.startDate))
      ) {
        setError("Falta la fecha de inicio de algún módulo.");
        return;
      }
      if (modulosBase.some((m) => m.endDate && m.endDate < m.startDate)) {
        setError("En un módulo, la fecha de fin es anterior al inicio.");
        return;
      }
    }
    // 0083 — La misma regla que el servidor (que igual responde 422).
    if (
      !esEspecializacion &&
      deliveryDeadline &&
      endDate &&
      !entregaFinalValida(new Date(`${endDate}T00:00:00Z`), new Date(`${deliveryDeadline}T00:00:00Z`))
    ) {
      setError("La entrega final tiene que ser posterior a la fecha de fin.");
      return;
    }
    setSaving(true);
    setError(null);
    /**
     * Lo operativo viaja sólo cuando la cohorte dicta clases. En una
     * especialización se OMITE —no se manda en null—: así editar una EBIM
     * vieja que traía profesor u horario cargados no los borra de paso.
     */
    const operativo = esEspecializacion
      ? {}
      : {
          deliveryDeadline: deliveryDeadline || null,
          // El servidor las ignora si el curso no es un taller.
          ...(esTaller ? { hasAssessments, issuesCertificate } : {}),
          teacherId: teacherId || null,
          frequency: frequency.trim() || null,
          startTime: startTime || null,
          endTime: endTime || null,
          daysOfWeek: daysOfWeek.length > 0 ? daysOfWeek.join(",") : null,
          classroom: classroom.trim() || null,
          meetingUrl: meetingUrl.trim() || null,
          // Cadena vacía = "sin aula", y eso se manda como null: el schema del
          // servidor acepta null y rechaza el string vacío.
          virtualRoomId: virtualRoomId || null,
          softwareIds,
        };
    /**
     * El árbol: el alta de un módulo manda su madre y NO manda lugar —el
     * servidor lo pone al final—. Editar un módulo no toca ni la madre ni el
     * lugar (se reordena desde la pestaña). Una cohorte que no es módulo
     * declara si es especialización; la coherencia la decide el servidor.
     */
    const arbol = moduloDe
      ? {
          parentCohortId: moduloDe.id,
          // Rama paralela: misma `position` que la etapa elegida. Sin elegir,
          // el servidor lo pone al final.
          ...(lugarDelModulo !== "" ? { position: Number(lugarDelModulo) } : {}),
        }
      : esModulo
        ? {}
        : { isSpecialization: esEspecializacion };
    const payload = {
      ...operativo,
      ...arbol,
      // 032 (FR-005) — el curso existente, o el nombre del módulo nuevo: el
      // servidor crea el curso de tipo módulo y la cohorte juntos.
      ...(moduloNuevo ? { newModuleName: nombreDelModulo.trim() } : { courseId }),
      // En un módulo nuevo la cohorte toma el nombre de su curso, que es el
      // del módulo: un segundo nombre sería otra cosa que mantener.
      name: moduloNuevo ? null : name.trim() || null,
      startDate,
      endDate: endDate || null,
      cost,
      capacity: capacity.trim() ? Number(capacity) : null,
      whatsappGroupLink: whatsappGroupLink.trim() || null,
      autodeskId: autodeskId.trim() || null,
      minAttendancePct: minAttendancePct.trim() ? Number(minAttendancePct) : null,
      // "Basar en un grupo existente": la moneda del costo copiado y lo que el
      // servidor copia además (material, evaluaciones, módulos con sus fechas).
      ...(base
        ? {
            currency,
            cloneFrom: {
              cohortId: base.id,
              modules: modulosBase.map((m) => ({
                sourceCohortId: m.sourceCohortId,
                name: m.name,
                startDate: m.startDate,
                endDate: m.endDate || null,
              })),
            },
          }
        : {}),
    };
    const res = await fetch(
      initial ? `/api/cohorts/${initial.id}` : "/api/cohorts",
      {
        method: initial ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }
    ).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      notify.error(body?.error?.message ?? "No se pudo guardar el grupo");
      return;
    }

    const body = (await res.json().catch(() => null)) as {
      licenseWarnings?: { softwareName: string; capacity: number; available: number }[];
      scheduleWarnings?: { courseName: string; startDate: string; endDate: string | null }[];
      autoEnrolled?: number;
      /** 2026-10-27 — Completar un grupo confirmado genera su cronograma solo. */
      schedule?: CronogramaAutomatico | null;
      /** Basar en un grupo: lo que quedó distinto del original (plazos vacíos, etc.). */
      cloneWarnings?: string[];
    } | null;
    const messages = [
      ...(body?.cloneWarnings ?? []),
      // Inline y no en toast: al cerrar, la página se recarga y el toast se perdería.
      ...(body?.schedule?.estado === "generado" ? [body.schedule.mensaje] : []),
      ...(body?.schedule?.estado === "faltan_datos"
        ? [`Todavía no se generaron las clases. ${body.schedule.mensaje}`]
        : []),
      ...(body?.licenseWarnings ?? []).map(
        (w) =>
          `Licencias insuficientes de ${w.softwareName}: cupo ${w.capacity}, disponibles ${w.available}.`
      ),
      ...(body?.scheduleWarnings ?? []).map(
        (w) =>
          `El profesor ya tiene "${w.courseName}" en un horario que se superpone (${toDateInput(w.startDate)} → ${w.endDate ? toDateInput(w.endDate) : "en curso"}).`
      ),
    ];
    if (messages.length > 0) {
      // Inline y no en toast: el diálogo espera a que la persona lo lea y lo cierre.
      setWarnings(messages);
      return; // la cohorte ya está guardada; el usuario cierra el aviso para continuar.
    }
    notify.success("Grupo guardado.", { id: "cohorte-guardada" });
    onSaved({ autoEnrolled: body?.autoEnrolled });
  }

  return (
    <Modal
      onClose={onClose}
      dirty={dirty}
      busy={saving}
      labelledBy="cohort-form-title"
      className="max-h-[90vh] max-w-lg overflow-y-auto"
    >
        <h3 id="cohort-form-title" className="mb-4 font-semibold">
          {moduloDe
            ? `Nuevo módulo de ${moduloDe.name}`
            : esModulo
              ? "Editar módulo"
              : initial
                ? esEspecializacion
                  ? "Editar especialización"
                  : "Editar grupo"
                : esEspecializacion
                  ? "Nueva especialización"
                  : "Nuevo grupo"}
        </h3>

        <div className="space-y-3">
          {puedeBasarse && cohorts ? (
            <CohortBasePicker
              cohorts={cohorts}
              base={base}
              vista={vistaBase}
              cargando={cargandoBase}
              error={errorBase}
              modulos={modulosBase}
              inicioElegido={esDiaValido(startDate)}
              onElegir={elegirBase}
              onQuitar={quitarBase}
              onCambiarModulo={cambiarModuloBase}
            />
          ) : null}
          {/*
            028 (seguimiento) — La primera decisión, y arriba de todo: qué ES
            esta cohorte. Un módulo no la ofrece: dice de quién es.
          */}
          {esModulo ? (
            <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">
              Módulo de{" "}
              {moduloDe ? (
                <span className="font-medium text-foreground">{nombreDeMadre}</span>
              ) : (
                <Link
                  href={`/cohorts/${madreId}`}
                  className="font-medium text-foreground underline-offset-2 hover:underline"
                >
                  {nombreDeMadre}
                </Link>
              )}
              . El orden se cambia desde la pestaña Especialización.
            </p>
          ) : (
            <div className="space-y-1.5">
              <div
                role="radiogroup"
                aria-label="Tipo de grupo"
                className="inline-flex gap-1 rounded-lg bg-secondary p-1"
              >
                {(
                  [
                    { key: "comun", label: "Grupo común" },
                    { key: "especializacion", label: "Especialización" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="radio"
                    aria-checked={tipo === t.key}
                    className={cn(
                      "rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors",
                      tipo === t.key
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    onClick={() => setTipo(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {esEspecializacion
                  ? "Un programa de varios módulos. Cada módulo es su propio grupo, con profesor y horario; se agregan desde la pestaña Especialización."
                  : "Un grupo de un curso, con su profesor, su horario y sus clases."}
              </p>
            </div>
          )}

          {/*
            032 (FR-005) — En el alta de un módulo, primero de dónde sale:
            un módulo con nombre propio o un curso que ya existe.
          */}
          {moduloDe && (
            <div className="space-y-1.5">
              <div
                role="radiogroup"
                aria-label="Origen del módulo"
                className="inline-flex gap-1 rounded-lg bg-secondary p-1"
              >
                {(
                  [
                    { key: "nuevo", label: "Módulo nuevo" },
                    { key: "existente", label: "Curso existente" },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    role="radio"
                    aria-checked={origenDelModulo === o.key}
                    className={cn(
                      "rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors",
                      origenDelModulo === o.key
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    onClick={() => {
                      setOrigenDelModulo(o.key);
                      setError(null);
                    }}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {moduloNuevo
                  ? "Una etapa propia del programa. Se crea con este nombre, sin atarla a ningún curso del catálogo."
                  : "El módulo se dicta como un grupo de un curso que ya tenés cargado."}
              </p>
            </div>
          )}

          {moduloDe && (moduloDe.etapas?.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="module-place">Lugar en el programa</Label>
              <select
                id="module-place"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                value={lugarDelModulo}
                onChange={(e) => setLugarDelModulo(e.target.value)}
              >
                <option value="">Etapa nueva, al final del programa</option>
                {moduloDe.etapas!.map((e) => (
                  <option key={e.position} value={String(e.position)}>
                    Rama paralela de {e.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {lugarDelModulo === ""
                  ? "Queda como una etapa más, con el número siguiente."
                  : "Comparte el número de esa etapa: cada alumno cursa una sola de sus ramas."}
              </p>
            </div>
          )}

          {moduloNuevo ? (
            <div className="space-y-1.5">
              <Label htmlFor="module-name">Nombre del módulo</Label>
              <Input
                id="module-name"
                placeholder="Módulo 1 — Fundamentos"
                maxLength={MODULE_NAME_MAX}
                value={nombreDelModulo}
                onChange={(e) => setNombreDelModulo(e.target.value)}
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="cohort-course">Curso</Label>
                <select
                  id="cohort-course"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                  value={courseId}
                  onChange={(e) => setCourseId(e.target.value)}
                >
                  <option value="" disabled>
                    Elegí un curso…
                  </option>
                  {cursosOfrecidos.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.kind === "curso" ? c.name : `${c.name} (${COURSE_KIND_LABEL[c.kind]})`}
                    </option>
                  ))}
                </select>
                {!moduloDe && hayModulos && (
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={incluirModulos}
                      onChange={(e) => setIncluirModulos(e.target.checked)}
                    />
                    Mostrar también los cursos de tipo módulo
                  </label>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cohort-name">Nombre del grupo</Label>
                <Input
                  id="cohort-name"
                  placeholder="Revit Arquitectura 4 — dejalo vacío para usar el nombre del curso"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setTocados((t) => ({ ...t, name: true }));
                  }}
                />
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cohort-start">Fecha de inicio</Label>
              <Input
                id="cohort-start"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (base) sugerirFechas(base, vistaBase, e.target.value, tocados, modulosTocados);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cohort-end">Fecha de fin</Label>
              <Input
                id="cohort-end"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setTocados((t) => ({ ...t, end: true }));
                }}
              />
              {!initial && !esEspecializacion && !base && !moduloDe && (
                <p className="text-xs text-muted-foreground">
                  Se completa sola con el inicio, los días de cursada, las clases del curso y
                  los recesos de la academia. Los recesos propios de este grupo no entran:
                  revisala y corregila si hace falta.
                </p>
              )}
            </div>
          </div>

          {!esEspecializacion && (
            <div className="space-y-1.5">
              <Label htmlFor="cohort-delivery">Entrega final</Label>
              <Input
                id="cohort-delivery"
                type="date"
                value={deliveryDeadline}
                min={endDate || undefined}
                onChange={(e) => {
                  setDeliveryDeadline(e.target.value);
                  setTocados((t) => ({ ...t, deadline: true }));
                }}
              />
              <p className="text-xs text-muted-foreground">
                Opcional. Posterior a la fecha de fin (se sugieren 15 días después). Las evaluaciones sin
                fecha límite propia vencen ese día a las 23:59, y el acceso a
                los contenidos dura un mes más desde esa fecha.
              </p>
            </div>
          )}

          {!esEspecializacion && esTaller && !moduloNuevo && (
            <div className="space-y-2">
              <label className="flex items-start gap-2.5 rounded-md border p-3">
                <Checkbox
                  className="mt-0.5"
                  checked={hasAssessments}
                  onChange={(e) => setHasAssessments(e.target.checked)}
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">Tiene evaluaciones</span>
                  <span className="block text-xs text-muted-foreground">
                    Destildalo si este taller no se evalúa: el grupo no muestra
                    evaluaciones, entregas ni resultados. Con evaluaciones
                    cargadas no se puede destildar.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 rounded-md border p-3">
                <Checkbox
                  className="mt-0.5"
                  checked={issuesCertificate}
                  onChange={(e) => setIssuesCertificate(e.target.checked)}
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">Emite certificado</span>
                  <span className="block text-xs text-muted-foreground">
                    Destildalo si este taller no entrega certificado. Los ya
                    emitidos siguen vigentes; solo se frena la emisión nueva.
                  </span>
                </span>
              </label>
            </div>
          )}

          {!esEspecializacion && (
          <div className="space-y-1.5">
            <Label htmlFor="cohort-teacher">Profesor</Label>
            <div className="flex gap-2">
              <select
                id="cohort-teacher"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
              >
                <option value="">Sin asignar</option>
                {teachersForCourse.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            {noSpecificTeachers && (
              <p className="text-xs text-muted-foreground">
                Ningún profesor tiene este curso asignado todavía — mostrando
                todos.
              </p>
            )}
            <div className="flex gap-2">
              <Input
                placeholder="Nombre de un profesor nuevo…"
                value={newTeacherName}
                onChange={(e) => setNewTeacherName(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!newTeacherName.trim()}
                onClick={() => void addTeacher()}
              >
                Agregar
              </Button>
            </div>
          </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cohort-cost">Costo</Label>
              <MoneyInput id="cohort-cost" value={cost} onChange={setCost} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cohort-capacity">Cupo</Label>
              <Input
                id="cohort-capacity"
                type="number"
                min={0}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cohort-minasist">Asistencia mínima para aprobar (%)</Label>
            <Input
              id="cohort-minasist"
              type="number"
              min={0}
              max={100}
              placeholder="vacío = el del curso"
              value={minAttendancePct}
              onChange={(e) => setMinAttendancePct(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cohort-whatsapp">Grupo de WhatsApp</Label>
            <Input
              id="cohort-whatsapp"
              placeholder="https://chat.whatsapp.com/…"
              value={whatsappGroupLink}
              onChange={(e) => setWhatsappGroupLink(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Enlace de invitación al grupo de WhatsApp de este grupo.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cohort-autodesk-id">Id de Autodesk</Label>
            <Input
              id="cohort-autodesk-id"
              maxLength={AUTODESK_ID_MAX}
              placeholder="Pegá el id"
              value={autodeskId}
              onChange={(e) => setAutodeskId(e.target.value)}
            />
          </div>

          {!esEspecializacion && (
          <>
          <div className="space-y-1.5">
            <Label htmlFor="cohort-frequency">Horario</Label>
            <Input
              id="cohort-frequency"
              placeholder="ej. lunes y miércoles 18:30-20:30"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cohort-start-time">Hora de inicio</Label>
              <Input
                id="cohort-start-time"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cohort-end-time">Hora de fin</Label>
              <Input
                id="cohort-end-time"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Días de la semana</Label>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAY_LABELS.map((label, i) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleDay(i)}
                  className={cn(
                    "flex h-7 w-9 items-center justify-center rounded border text-xs font-medium transition-colors",
                    daysOfWeek.includes(i)
                      ? "border-brand bg-brand-tint text-brand-text"
                      : "border-input text-muted-foreground hover:bg-accent"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Sin días marcados, el grupo se muestra en TODOS los días entre
              inicio y fin en el calendario.
            </p>
          </div>

          {/*
            023 — Ahora hay DOS aulas y decirle "Aula" a las dos garantiza que
            alguien cargue el Zoom en la física. La de siempre pasa a llamarse
            por lo que es.
          */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cohort-classroom">Aula física</Label>
              <Input
                id="cohort-classroom"
                placeholder="Aula 3"
                value={classroom}
                onChange={(e) => setClassroom(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cohort-room">Aula virtual</Label>
              <Select
                id="cohort-room"
                value={virtualRoomId}
                onChange={(e) => setVirtualRoomId(e.target.value)}
              >
                <option value="">Sin aula asignada</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted-foreground">
                {rooms.length === 0
                  ? "Cargá tus cuentas de Zoom en la pestaña Aulas."
                  : "La cuenta de Zoom que usa. Con esto te avisamos si dos grupos se superponen."}
              </p>
            </div>
          </div>

          {/*
            025 — El enlace que ve el alumno, y va en la COHORTE.

            La academia crea una reunión recurrente por cohorte, así que cada
            una tiene su propia URL aunque comparta cuenta de Zoom con otra.
            Ponerlo en el aula hacía que dos cohortes de la misma cuenta
            compartieran sala, y un alumno podía entrar a la clase de la otra.

            La columna existe desde la 013 y nunca tuvo formulario: por eso
            las 41 cohortes reales la tienen vacía.
          */}
          <div className="space-y-1.5">
            <Label htmlFor="cohort-meeting">Enlace de la reunión</Label>
            <Input
              id="cohort-meeting"
              type="url"
              placeholder="https://zoom.us/j/..."
              value={meetingUrl}
              onChange={(e) => setMeetingUrl(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              El de la reunión recurrente de ESTE grupo. Es lo que ve el
              alumno, y solo dentro del horario de su clase.
            </p>
          </div>
          {/* 006 — el temario dejó de editarse acá: es del curso, no de la
              edición. La cohorte lo hereda de su curso. */}

          <div className="space-y-1.5">
            <Label>Software</Label>
            <div className="flex flex-wrap gap-3">
              {software.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Sin software cargado todavía.
                </p>
              )}
              {software.map((s) => (
                <label key={s.id} className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={softwareIds.includes(s.id)}
                    onChange={() => toggleSoftware(s.id)}
                  />
                  {s.name}
                </label>
              ))}
            </div>
          </div>
          </>
          )}
        </div>

        {error && <p className="mt-3 text-xs text-destructive">{error}</p>}

        {warnings && (
          <div className="mt-3 space-y-1 rounded-md border border-warning-border bg-warning-soft p-3 text-xs text-warning">
            <p className="font-medium">
              El grupo se guardó, pero revisá lo siguiente:
            </p>
            <ul className="list-disc space-y-0.5 pl-4">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          {warnings ? (
            <Button onClick={() => onSaved()}>Entendido</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                Cancelar
              </Button>
              <Button disabled={saving} onClick={() => void submit()}>
                {saving ? "Guardando…" : "Guardar"}
              </Button>
            </>
          )}
        </div>
    </Modal>
  );
}
