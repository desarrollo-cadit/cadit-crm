"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  KeyRound,
  Mail,
  UserPlus,
} from "lucide-react";
import { ItemDeMenu, MenuFlotante } from "@/components/ui/floating-menu";
import { destinoDeTerminos } from "@/lib/terminos-licencia";
import type { CohortRosterDto, ModuleLicenseLine, RosterEntryDto } from "@/server/enrollments";
import type { CompanyDto } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { cn, formatAmount } from "@/lib/utils";
import { BillingBulkPanel } from "@/components/cohorts/billing-bulk-panel";
import { BillingPanel } from "@/components/cohorts/billing-panel";
import { OfflineCoursesPanel } from "@/components/offline-courses/offline-courses-panel";
import { EnrollForm } from "@/components/enrollments/enroll-form";
import { LicenseList } from "@/components/enrollments/license-list";
import { LicenseEmailField } from "@/components/enrollments/license-email";
import { EnrollmentCommercialForm } from "@/components/enrollments/enrollment-commercial-form";
import { CancelEnrollmentAction } from "@/components/enrollments/cancel-enrollment";
import { WithdrawEnrollmentAction } from "@/components/enrollments/withdraw-enrollment";
import { WithdrawnSection } from "@/components/enrollments/withdrawn-section";
import { Skeleton } from "@/components/ui/skeleton";
import { BulkSendsPanel } from "@/components/cohorts/bulk-sends-panel";
import { ConfirmSendDialog } from "@/components/cohorts/confirm-send-dialog";
import { GroupLicensesPanel } from "@/components/cohorts/group-licenses-panel";
import { CHECKLIST_ITEMS, checklistProgress } from "@/lib/onboarding-checklist";
import { formatSentAt } from "@/lib/schedule-time";
import type { SellerOption } from "@/lib/vendedores";
import { notify } from "@/lib/notify";
import { ventaDeLaFila, type VentaDeFila } from "@/lib/roster-venta";
import {
  AccessUntilLine,
  resumenDeAcceso,
  type EstadoDeAccesoDto,
} from "@/components/access/content-access";
import { useRefetchOnReturn } from "@/components/use-refetch-on-return";

/*
 * 035 (US4) — Las casillas del checklist y su progreso viven en
 * `@/lib/onboarding-checklist` (puras y con test). Queda "Software
 * instalado"; los términos se mandan con el botón "Enviar T&C".
 */

function formatDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("es-MX", {
    day: "2-digit",
    month: "short",
  });
}

// 007 — `formatAmount` (símbolo por moneda) vive en `@/lib/utils`: el panel de
// facturación imprime los mismos importes y no deben divergir.

/** "12/10" — la fecha corta del último envío de los términos. */
function diaMes(iso: string) {
  return new Date(iso).toLocaleDateString("es-UY", { day: "2-digit", month: "2-digit" });
}

/**
 * 007 (feedback en vivo: "que sea una tabla con paginación, es espantoso el
 * formato de hoy en día") — con cohortes de 40 alumnos, una tarjeta por
 * inscripción con TODO desplegado es una pared imposible de recorrer.
 */
const PAGE_SIZE = 20;

/**
 * 005 (T027, US3, contracts/cohort-roster.md) — pantalla compartida de
 * cohorte: lista de inscripciones + checklist editable. Oculta la sección
 * financiera en el cliente cuando el DTO no la trae (FR-016/FR-017) —
 * además de la regla dura de servidor en `buildRosterEntry` (T022).
 *
 * Iteración 2 (feedback en vivo del dueño): (a) los tres ítems del checklist
 * abren un modal de confirmación antes de disparar el PATCH — evita clicks
 * accidentales sobre acciones que no son reversibles con un solo click
 * ("ya mandé el mail"); "Tenía licencia propia" queda excluido, es
 * informativo, no una acción; (b) sección financiera con botón "Editar"
 * para corregir cédula/factura/recibo/empresa/monto/cuotas/vendedor de una
 * inscripción ya creada (antes solo se podían fijar al inscribir).
 */
export function RosterClient({
  cohortId,
  canEnroll = true,
  canViewOfflineCourses = false,
  canEditOfflineCourses = false,
  canManageAccess = false,
  canEditLicenses = false,
  canEditLicenseEmail = false,
  canFollowUp = false,
  canInvoice = false,
}: {
  cohortId: string;
  /** 042 — `facturacion.editar`: anotar o corregir el número de recibo de un pago. */
  canInvoice?: boolean;
  /**
   * 040 (DV-001) — `inscripciones.seguimiento`: tildar el checklist y mandar
   * los correos de la inscripción (de a uno o a toda la cohorte). Sin ella
   * (rol Ventas) el roster se ve entero y no ofrece nada que escriba.
   */
  canFollowUp?: boolean;
  /**
   * 034 — `licencias.gestionar` (2026-10-26; antes `academico.editar`), la
   * capacidad de `PUT/DELETE
   * /api/enrollments/[id]/license`. Sin ella, las licencias se ven y no se
   * ofrecen botones que devolverían 403.
   */
  canEditLicenses?: boolean;
  /** `academico.editar` — el correo para la licencia (no asigna licencias). */
  canEditLicenseEmail?: boolean;
  /** 2026-10-05 — `accesos.gestionar`: ofrecer el acceso al portal a toda la cohorte. */
  canManageAccess?: boolean;
  /** cursos-offline — `academico.ver`: draw the per-student library panel. */
  canViewOfflineCourses?: boolean;
  /** cursos-offline — `academico.editar`: add / remove / reset per student. */
  canEditOfflineCourses?: boolean;
  /** 005 iteración 6 (hallazgo del reviewer) — POST /api/enrollments acepta
   * datos financieros y exige `inscripciones.editar`; soporte no debe ver
   * un botón que le va a devolver 403. */
  canEnroll?: boolean;
}) {
  const [roster, setRoster] = useState<CohortRosterDto | null>(null);
  const [companies, setCompanies] = useState<CompanyDto[]>([]);
  const [sellers, setSellers] = useState<SellerOption[]>([]);
  const [sellersLoaded, setSellersLoaded] = useState(false);
  const [showEnrollForm, setShowEnrollForm] = useState(false);
  /** 007 — paginación de la tabla y fila desplegada (una a la vez). */
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sendingEmail, setSendingEmail] = useState<string | null>(null);
  const [invitingPortal, setInvitingPortal] = useState<string | null>(null);
  /**
   * 012 (T017) — La contraseña temporal se muestra UNA vez, para la única
   * situación en que hace falta: el correo demora y el alumno está al teléfono.
   * No se guarda ni se puede volver a consultar; reinvitar genera otra.
   */
  const [temporaryPassword, setTemporaryPassword] = useState<
    { enrollmentId: string; password: string; emailError: string | null } | null
  >(null);
  /**
   * 2026-10-23 — La venta que se edita: la de la fila o, en la hija de un
   * módulo, la de la especialización (`ventaDeLaFila`).
   */
  const [editingCommercial, setEditingCommercial] = useState<VentaDeFila | null>(null);
  const [confirmChecklist, setConfirmChecklist] = useState<{
    enrollmentId: string;
    key: (typeof CHECKLIST_ITEMS)[number]["key"];
    label: string;
    contactName: string;
    next: boolean;
  } | null>(null);
  /**
   * 2026-10-05 — Reenviar algo que ya salió pide confirmación, diciendo
   * cuándo salió. `sentAt` null = el sistema no tiene registro del envío
   * (accesos dados antes de que existiera la marca).
   */
  const [resend, setResend] = useState<{
    enrollmentId: string;
    kind: "terms" | "welcome" | "portal";
    contactName: string;
    sentAt: string | null;
  } | null>(null);
  const [notFound, setNotFound] = useState(false);
  /** 035 (FR-018) — Confirmación del PRIMER envío de los términos ATC. */
  /** 2026-10-23 — Menú de "Exportar" (común / para licenciamiento). */
  const [menuExportar, setMenuExportar] = useState<{ x: number; y: number } | null>(null);
  const [confirmTerms, setConfirmTerms] = useState<{
    enrollmentId: string;
    contactName: string;
    /** 2026-10-23 — El correo de la licencia, a donde salen los términos. */
    email: string;
  } | null>(null);

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/cohorts/${cohortId}/roster`).catch(() => null);
    if (res?.status === 404) {
      setNotFound(true);
      return;
    }
    if (!res?.ok) return;
    const data = (await res.json()) as CohortRosterDto;
    setRoster(data);
  }, [cohortId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  /**
   * 043 — Hasta cuándo ve cada alumno sus contenidos. Ruta aparte
   * (`academico.ver`): no es un dato de la venta y no engorda el roster.
   */
  const [accesos, setAccesos] = useState<{
    sinFecha: boolean;
    porInscripcion: Map<string, EstadoDeAccesoDto>;
  } | null>(null);
  const refetchAccesos = useCallback(async () => {
    if (!canViewOfflineCourses) return;
    const res = await fetch(`/api/cohorts/${cohortId}/content-access`).catch(() => null);
    if (!res?.ok) return;
    const body = (await res.json()) as {
      cohort: { sinFecha: boolean } | null;
      inscripciones: EstadoDeAccesoDto[];
    };
    setAccesos({
      sinFecha: body.cohort?.sinFecha ?? false,
      porInscripcion: new Map(body.inscripciones.map((i) => [i.enrollmentId, i])),
    });
  }, [cohortId, canViewOfflineCourses]);
  useEffect(() => {
    void refetchAccesos();
  }, [refetchAccesos]);
  useRefetchOnReturn(() => Promise.all([refetch(), refetchAccesos()]));

  /**
   * 034 (US5) — El PAQUETE de una especialización se arma con cualquier
   * programa del catálogo: la especialización no declara software propio. Se
   * pide sólo en una especialización; una cohorte común ofrece el suyo.
   */
  const [catalogo, setCatalogo] = useState<{ id: string; name: string }[]>([]);
  const esEspecializacion = roster?.cohort.isSpecialization ?? false;
  useEffect(() => {
    if (!esEspecializacion) return;
    void (async () => {
      const res = await fetch("/api/software").catch(() => null);
      if (!res?.ok) return;
      const body = (await res.json()) as { software: { id: string; name: string }[] };
      setCatalogo(body.software.map((s) => ({ id: s.id, name: s.name })));
    })();
  }, [esEspecializacion]);

  useEffect(() => {
    void (async () => {
      // 2026-10-06 — Vendedores de `/api/sellers` (`inscripciones.editar`),
      // no del equipo: hay quien vende sin usar el panel.
      const [companiesRes, sellersRes] = await Promise.all([
        fetch("/api/companies").catch(() => null),
        fetch("/api/sellers").catch(() => null),
      ]);
      if (companiesRes?.ok) {
        const data = (await companiesRes.json()) as { companies: CompanyDto[] };
        setCompanies(data.companies);
      }
      if (sellersRes?.ok) {
        const data = (await sellersRes.json()) as { sellers: SellerOption[] };
        setSellers(data.sellers);
      }
      setSellersLoaded(true);
    })();
  }, []);

  /** Mensaje de error de las acciones del roster, mostrado inline. */
  async function errorMessage(res: Response | null, fallback: string) {
    const body = (await res?.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    return body?.error?.message ?? fallback;
  }

  /**
   * Un fallo acá NO puede pasar desapercibido: el checklist es el registro de
   * "ya le mandé el correo de T&C" / "ya le instalé el software". Si el PATCH
   * falla y solo se refetchea, el tilde vuelve atrás sin explicación y el
   * operador cree que quedó guardado.
   */
  async function patchChecklist(
    enrollmentId: string,
    field: (typeof CHECKLIST_ITEMS)[number]["key"] | "hadOwnLicense",
    value: string | boolean | null
  ) {
    const res = await fetch(`/api/enrollments/${enrollmentId}/checklist`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [field]: value }),
    }).catch(() => null);
    if (!res?.ok) {
      notify.error(await errorMessage(res, "No se pudo guardar el cambio del checklist"));
    }
    void refetch();
  }

  /**
   * 007 — Envío real del correo: la marca la escribe el servidor DESPUÉS de
   * que M365 acepta el envío. Si falla, no queda la fecha y el error se
   * muestra: lo peor sería que el equipo crea que se mandó.
   *
   * 035 (FR-018) — Los términos ya no se mandan tildando una casilla (una
   * acción con forma de marca) sino con el botón "Enviar T&C".
   */
  async function sendEmail(
    enrollmentId: string,
    kind: "terms" | "welcome",
    contactName: string,
    force = false
  ) {
    setSendingEmail(enrollmentId + kind);
    const res = await fetch(`/api/enrollments/${enrollmentId}/emails`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(force ? { kind, force: true } : { kind }),
    }).catch(() => null);
    setSendingEmail(null);
    if (!res?.ok) {
      notify.error(await errorMessage(res, "No se pudo enviar el correo"));
    } else {
      const data = (await res.json()) as { skipped: boolean; sentAt: string };
      // 2026-10-05 — Ya había salido (quizás en un envío a toda la cohorte):
      // en vez de un aviso suelto, se pregunta si reenviarlo, diciendo cuándo.
      if (data.skipped) setResend({ enrollmentId, kind, contactName, sentAt: data.sentAt });
      else notify.success(`Correo enviado a ${contactName}.`);
    }
    void refetch();
  }
  /**
   * 012 (T017) — Invita a UN alumno al portal.
   *
   * 2026-10-05 — El envío a toda la cohorte existe (T017b revertido) en
   * `BulkSendsPanel`. Acá sigue siendo de a uno, y a quien ya tiene acceso
   * solo se lo reinvita con `force` después de confirmarlo: reinvitar le
   * genera una contraseña nueva.
   */
  async function invitePortal(enrollmentId: string, contactName: string, force = false) {
    setInvitingPortal(enrollmentId);
    setTemporaryPassword(null);
    const res = await fetch(`/api/enrollments/${enrollmentId}/access`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(force ? { force: true } : {}),
    }).catch(() => null);
    setInvitingPortal(null);

    if (!res?.ok) {
      notify.error(await errorMessage(res, "No se pudo dar el acceso al portal"));
    } else {
      const data = (await res.json()) as {
        skipped?: boolean;
        emailSentAt: string | null;
        existingAccount: boolean;
        temporaryPassword: string | null;
        emailError: string | null;
      };
      if (data.skipped) {
        setResend({ enrollmentId, kind: "portal", contactName, sentAt: data.emailSentAt });
      } else if (data.temporaryPassword) {
        setTemporaryPassword({
          enrollmentId,
          password: data.temporaryPassword,
          emailError: data.emailError,
        });
        // La contraseña queda INLINE en la fila (se muestra una sola vez); el
        // toast solo anuncia, y si el correo falló lo dice.
        if (data.emailError) {
          notify.warning(`Acceso creado para ${contactName}, pero el correo no se pudo enviar.`, {
            description: "La contraseña temporal está en su fila: dictásela por otro medio.",
          });
        } else {
          notify.success(`Acceso al portal creado para ${contactName}.`);
        }
      } else {
        // Ya tenía cuenta en el sistema (por ejemplo, alguien del equipo que
        // además cursa): se le habilitó el portal sin tocarle la contraseña.
        notify.success(
          "Esa persona ya tenía cuenta; se le habilitó el portal y entra con su contraseña de siempre."
        );
      }
    }
    void refetch();
  }

  if (notFound) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Grupo no encontrado
      </div>
    );
  }

  const isFullAccess = (e: RosterEntryDto) => "amount" in e;
  // La columna de monto existe solo si el rol la puede ver (FR-016/FR-017):
  // se decide con la primera fila, porque el servidor recorta el DTO entero.
  const showFinance = Boolean(roster?.enrollments[0] && isFullAccess(roster.enrollments[0]));

  // Las bajas se ven aparte (con fecha y motivo): no son cursantes.
  const vigentes = roster?.enrollments.filter((e) => !e.withdrawn) ?? [];
  const bajas = roster?.enrollments.filter((e) => e.withdrawn) ?? [];
  const total = vigentes.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageStart = Math.min(page, totalPages - 1) * PAGE_SIZE;
  const pageEntries = vigentes.slice(pageStart, pageStart + PAGE_SIZE);
  /** 035 (FR-012) — Lo asignado al grupo de ESTA cohorte, con nombre. */
  const grupo = (roster?.cohort.groupLicenses ?? []).map((g) => ({ id: g.softwareId, name: g.name }));

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-6 py-4">
        <div>
          <h2 className="font-semibold">{roster?.cohort.name ?? roster?.cohort.courseName ?? "Grupo"}</h2>
          {roster?.cohort.name && (
            <p className="text-xs text-muted-foreground">{roster.cohort.courseName}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {/* 2026-10-23 — Dos exportaciones: la común y la de licenciamiento
              (todo el grupo salvo licencia propia, con el correo de la licencia). */}
          <Button
            size="sm"
            variant="outline"
            aria-haspopup="menu"
            aria-expanded={menuExportar !== null}
            onClick={(ev) => {
              const r = ev.currentTarget.getBoundingClientRect();
              setMenuExportar(menuExportar ? null : { x: r.left, y: r.bottom + 4 });
            }}
          >
            <Download className="h-4 w-4" /> Exportar
            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
          </Button>
          {menuExportar && (
            <MenuFlotante
              x={menuExportar.x}
              y={menuExportar.y}
              onClose={() => setMenuExportar(null)}
            >
              <ItemDeMenu
                onSelect={() => {
                  setMenuExportar(null);
                  window.location.href = `/api/cohorts/${cohortId}/export`;
                }}
              >
                Exportación común
              </ItemDeMenu>
              <ItemDeMenu
                hint="Todo el grupo salvo quien tenía licencia propia, con el correo de la licencia"
                onSelect={() => {
                  setMenuExportar(null);
                  window.location.href = `/api/cohorts/${cohortId}/export?variante=licenciamiento`;
                }}
              >
                Exportar para licenciamiento
              </ItemDeMenu>
            </MenuFlotante>
          )}
          {canEnroll && (
            <Button size="sm" onClick={() => setShowEnrollForm(true)}>
              <UserPlus className="h-4 w-4" /> Inscribir alumno
            </Button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        {!roster ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : roster.enrollments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin inscripciones todavía.
          </p>
        ) : (
          <div className="space-y-3">
            {/*
              022 — Cargar la cobranza de la cohorte entera.
              Va acá, arriba del roster, porque es donde están las
              inscripciones sobre las que actúa. El panel se esconde solo
              cuando no queda ninguna sin cargar (FR-007).
            */}
            {showFinance && (
              <BillingBulkPanel cohortId={cohortId} onDone={() => void refetch()} />
            )}
            {/* 2026-10-05 — Términos, bienvenida y acceso al portal a toda
                la cohorte, con confirmación y de a uno. */}
            {(canFollowUp || canManageAccess) && (
              <BulkSendsPanel
                cohortId={cohortId}
                canSendEmails={canFollowUp}
                canManageAccess={canManageAccess}
                onProgress={refetch}
              />
            )}
            {/* 043 — Sin fin ni clases, el acceso de esta cohorte no vence. */}
            {accesos?.sinFecha && (
              <p className="rounded-md border border-warning-border bg-warning-soft px-3 py-2 text-xs">
                Este grupo no tiene fecha de fin ni clases cargadas: el acceso de sus
                alumnos a grabaciones, material y cursos offline no vence. Cargá la
                fecha de fin para que venza un mes después.
              </p>
            )}
            {/* 035 (US1) — Un programa para todo el grupo, de una vez. */}
            <GroupLicensesPanel
              cohortId={cohortId}
              canEdit={canEditLicenses}
              esEspecializacion={roster.cohort.isSpecialization}
              onChanged={() => void refetch()}
            />
            <div className="rounded-lg border">
              <Table>
                <TableHeader className="bg-subtle">
                  <TableRow>
                    <TableHead className="w-8" />
                    <TableHead>Alumno</TableHead>
                    <TableHead>Contacto</TableHead>
                    {showFinance && <TableHead className="text-right">Monto</TableHead>}
                    {showFinance && <TableHead>Vendedor</TableHead>}
                    <TableHead>Licencia</TableHead>
                    <TableHead>Onboarding</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageEntries.map((e) => {
                    const progress = checklistProgress(
                      e.checklist,
                      // 2026-10-05 — En una especialización la licencia es de los módulos.
                      Boolean(e.moduleLicenses?.some((l) => l.licenseAssigned))
                    );
                    const open = expanded === e.id;
                    // 2026-10-23 — En la hija de un módulo, la venta es la de la especialización.
                    const venta = ventaDeLaFila(e);
                    const ventaRow = venta.entry;
                    // 2026-10-23 — Licencia propia (suya o de la madre del
                    // módulo): no se asigna licencia ni van los términos.
                    const licenciaPropia = e.checklist.hadOwnLicense || e.parentHadOwnLicense;
                    const bloqueoLicencia = licenciaPropia
                      ? e.parentHadOwnLicense && !e.checklist.hadOwnLicense
                        ? "Tenía licencia propia (marcado en la especialización): no se asigna."
                        : "Tenía licencia propia: no se asigna. Desmarcala si necesita una."
                      : null;
                    const destinoTerminos = destinoDeTerminos({
                      licenseAssigned:
                        e.checklist.licenseAssigned ||
                        Boolean(e.moduleLicenses?.some((l) => l.licenseAssigned)),
                      hadOwnLicense: licenciaPropia,
                      licenseEmail: e.licenseEmail.email,
                    });
                    return (
                      <Fragment key={e.id}>
                        <TableRow>
                          <TableCell>
                            <button
                              type="button"
                              aria-label={open ? "Contraer" : "Ver detalle"}
                              aria-expanded={open}
                              className="rounded p-1 text-muted-foreground hover:bg-accent"
                              onClick={() => setExpanded(open ? null : e.id)}
                            >
                              <ChevronRight
                                className={cn("h-4 w-4 transition-transform", open && "rotate-90")}
                              />
                            </button>
                          </TableCell>
                          <TableCell className="font-medium">
                            {/* 013 (T029) — Al legajo desde donde se mira al
                                alumno: el roster es la pantalla en la que
                                surge la pregunta "¿cómo viene esta persona?". */}
                            <a
                              href={`/contacts/${e.contact.id}/legajo?cohort=${encodeURIComponent(cohortId)}`}
                              className="underline decoration-dotted underline-offset-2 hover:decoration-solid"
                            >
                              {e.contact.name}
                            </a>
                            {/* 043 — hasta cuándo ve sus contenidos. */}
                            {resumenDeAcceso(accesos?.porInscripcion.get(e.id)) && (
                              <span
                                className={cn(
                                  "block text-xs font-normal",
                                  accesos?.porInscripcion.get(e.id)?.vencido
                                    ? "text-danger"
                                    : "text-muted-foreground"
                                )}
                              >
                                {resumenDeAcceso(accesos?.porInscripcion.get(e.id))}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {e.contact.phone ?? "sin teléfono"}
                            {e.contact.email && (
                              <span className="block truncate">{e.contact.email}</span>
                            )}
                          </TableCell>
                          {showFinance && (
                            <TableCell className="whitespace-nowrap text-right">
                              {formatAmount(ventaRow.amount, ventaRow.currency)}
                              {ventaRow.installments ? (
                                <span className="block text-xs text-muted-foreground">
                                  {ventaRow.installments} cuotas
                                </span>
                              ) : null}
                              {venta.deLaEspecializacion && <DeLaEspecializacion />}
                            </TableCell>
                          )}
                          {showFinance && (
                            <TableCell className="text-xs">
                              <SellerCell
                                entry={ventaRow}
                                canEdit={canEnroll}
                                onEdit={() => setEditingCommercial(venta)}
                              />
                              {venta.deLaEspecializacion && <DeLaEspecializacion />}
                            </TableCell>
                          )}
                          <TableCell className="text-xs">
                            {/* 034 (FR-020) — el paquete y las de cada módulo, todas. */}
                            {e.checklist.licenseAssigned ||
                            e.moduleLicenses?.some((l) => l.licenseAssigned) ? (
                              <Badge variant="success">
                                {[
                                  ...e.checklist.licenseSoftwareIds.map(
                                    (id) =>
                                      [...roster.cohort.software, ...catalogo, ...grupo].find(
                                        (s) => s.id === id
                                      )?.name ?? "Asignada"
                                  ),
                                  ...(e.moduleLicenses ?? []).flatMap((l) =>
                                    l.licenseSoftwareIds.map(
                                      (id) =>
                                        [...l.software, ...(l.groupSoftware ?? [])].find(
                                          (s) => s.id === id
                                        )?.name ?? "Asignada"
                                    )
                                  ),
                                ].join(", ")}
                              </Badge>
                            ) : e.checklist.hadOwnLicense ? (
                              <span className="text-muted-foreground">propia</span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5",
                                progress.done === progress.total
                                  ? "bg-brand-tint text-primary"
                                  : "bg-secondary text-muted-foreground"
                              )}
                            >
                              {progress.done}/{progress.total}
                            </span>
                          </TableCell>
                        </TableRow>
                        {open && (
                          <TableRow className="bg-subtle hover:bg-subtle">
                            <TableCell colSpan={showFinance ? 6 : 5} className="px-4 py-3">
                              {/* Checklist de onboarding — visible para cualquier rol (FR-014/FR-017). */}
                              <div className="flex flex-wrap items-center gap-3 text-xs">
                  {/* Licencia asignada — leída de license.assigned (DV-004), con
                      acción propia (PUT/DELETE /api/enrollments/:id/license) en
                      vez de un checkbox del checklist genérico. */}
                  {roster.cohort.isSpecialization ? (
                    <span className="flex basis-full flex-col gap-1">
                      {/* 034 (US5) — El PAQUETE: vale para todo el programa. */}
                      <LicenseList
                        label="Paquete de la especialización"
                        enrollmentId={e.id}
                        assignedIds={e.checklist.licenseSoftwareIds}
                        options={catalogo}
                        group={grupo}
                        canEdit={canEditLicenses}
                        bloqueo={bloqueoLicencia}
                        onChanged={() => void refetch()}
                      />
                      <ModuleLicenses
                        lines={e.moduleLicenses ?? []}
                        canEdit={canEditLicenses}
                        bloqueo={bloqueoLicencia}
                        onChanged={() => void refetch()}
                      />
                    </span>
                  ) : (
                    <LicenseList
                      label="Licencias"
                      enrollmentId={e.id}
                      assignedIds={e.checklist.licenseSoftwareIds}
                      options={roster.cohort.software}
                      group={grupo}
                      canEdit={canEditLicenses}
                      bloqueo={bloqueoLicencia}
                      onChanged={() => void refetch()}
                    />
                  )}
                  {/* 2026-10-21 — A qué correo va la licencia (marcado si no es el del alumno). */}
                  <LicenseEmailField
                    key={`${e.id}-${e.licenseEmail.propio ?? ""}`}
                    enrollmentId={e.id}
                    value={e.licenseEmail}
                    canEdit={canEditLicenseEmail}
                    onChanged={() => void refetch()}
                  />
                  {CHECKLIST_ITEMS.map((item) => (
                    <Fragment key={item.key}>
                    <label className="flex items-center gap-1.5" title={item.hint}>
                      <Checkbox
                        checked={Boolean(e.checklist[item.key])}
                        disabled={!canFollowUp}
                        onChange={(ev) =>
                          setConfirmChecklist({
                            enrollmentId: e.id,
                            key: item.key,
                            label: item.label,
                            contactName: e.contact.name,
                            next: ev.target.checked,
                          })
                        }
                      />
                      {item.label}
                      {e.checklist[item.key] && (
                        <span className="text-muted-foreground">
                          ({formatDate(e.checklist[item.key])})
                        </span>
                      )}
                    </label>
                    </Fragment>
                  ))}
                  <label
                    className="flex items-center gap-1.5"
                    title="Con una licencia asignada a mano, hay que liberarla primero. Las del grupo vuelven al stock."
                  >
                    <Checkbox
                      checked={e.checklist.hadOwnLicense}
                      disabled={!canFollowUp}
                      onChange={(ev) =>
                        void patchChecklist(e.id, "hadOwnLicense", ev.target.checked)
                      }
                    />
                    Tenía licencia propia
                  </label>
                  {(roster.cohort.software.length > 0 ||
                    (e.moduleLicenses ?? []).some((l) => l.software.length > 0)) && (
                    <p className="basis-full text-muted-foreground">
                      Solo asignar una licencia descuenta del stock; marcar
                      «Software instalado» registra la instalación y no consume
                      licencias.
                    </p>
                  )}
                              </div>

                              {/* 007 — Bienvenida + invitación al grupo. Separado del
                                  checklist porque no es un paso de onboarding a tildar:
                                  es una acción que manda un correo. */}
                              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                                {/* 035 (FR-018) — Los términos ATC: un botón,
                                    con confirmación. Ya enviados, muestra la
                                    fecha y reenviar pide confirmación
                                    explícita diciendo cuándo salieron. */}
                                {canFollowUp && (
                                  <>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      disabled={
                                        sendingEmail === e.id + "terms" || !destinoTerminos.ok
                                      }
                                      title={
                                        !destinoTerminos.ok
                                          ? destinoTerminos.mensaje
                                          : e.checklist.termsEmailSentAt
                                            ? `Reenviar los términos de la licencia a ${destinoTerminos.email}`
                                            : `Se envían al correo de la licencia: ${destinoTerminos.email}`
                                      }
                                      onClick={() =>
                                        e.checklist.termsEmailSentAt
                                          ? setResend({
                                              enrollmentId: e.id,
                                              kind: "terms",
                                              contactName: e.contact.name,
                                              sentAt: e.checklist.termsEmailSentAt,
                                            })
                                          : destinoTerminos.ok &&
                                            setConfirmTerms({
                                              enrollmentId: e.id,
                                              contactName: e.contact.name,
                                              email: destinoTerminos.email,
                                            })
                                      }
                                    >
                                      <FileText className="h-4 w-4" />
                                      {sendingEmail === e.id + "terms"
                                        ? "Enviando…"
                                        : e.checklist.termsEmailSentAt
                                          ? `T&C enviado el ${diaMes(e.checklist.termsEmailSentAt)} · reenviar`
                                          : "Enviar T&C"}
                                    </Button>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      disabled={sendingEmail === e.id + "welcome"}
                                      onClick={() =>
                                        e.welcomeEmailSentAt
                                          ? setResend({
                                              enrollmentId: e.id,
                                              kind: "welcome",
                                              contactName: e.contact.name,
                                              sentAt: e.welcomeEmailSentAt,
                                            })
                                          : void sendEmail(e.id, "welcome", e.contact.name)
                                      }
                                    >
                                      <Mail className="h-4 w-4" />
                                      {sendingEmail === e.id + "welcome"
                                        ? "Enviando…"
                                        : e.welcomeEmailSentAt
                                          ? `Bienvenida enviada el ${diaMes(e.welcomeEmailSentAt)} · reenviar`
                                          : "Enviar bienvenida + grupo"}
                                    </Button>
                                  </>
                                )}
                                {canFollowUp && !destinoTerminos.ok && (
                                  <span className="text-muted-foreground">
                                    T&C: {destinoTerminos.mensaje}
                                  </span>
                                )}
                                {!canFollowUp && e.checklist.termsEmailSentAt && (
                                  <span className="text-muted-foreground">
                                    T&C enviado el {diaMes(e.checklist.termsEmailSentAt)}.
                                  </span>
                                )}
                                {e.welcomeEmailSentAt ? (
                                  <span className="text-muted-foreground">
                                    Enviada el {formatSentAt(e.welcomeEmailSentAt)}
                                  </span>
                                ) : !roster.cohort.whatsappGroupLink ? (
                                  <span className="text-muted-foreground">
                                    Cargá el enlace de WhatsApp en la edición del grupo para poder enviarla.
                                  </span>
                                ) : null}
                              </div>

                              {/* 012 (T017) — Acceso al portal del alumno.
                                  Explícito: inscribir NO habilita nada. El
                                  envío a toda la cohorte vive en el panel de
                                  arriba (2026-10-05). */}
                              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                                {e.portalAccess.granted && e.portalAccess.suspended ? (
                                  <span className="text-muted-foreground">
                                    Acceso al portal suspendido.
                                  </span>
                                ) : e.portalAccess.granted ? (
                                  <>
                                    <span className="text-muted-foreground">
                                      Tiene acceso al portal.{" "}
                                      {e.portalAccess.emailSentAt
                                        ? `El correo de acceso se envió el ${formatSentAt(e.portalAccess.emailSentAt)}.`
                                        : "No hay registro del envío del correo de acceso."}
                                    </span>
                                    {canManageAccess && (
                                      <button
                                        type="button"
                                        className="text-muted-foreground underline"
                                        disabled={invitingPortal === e.id}
                                        onClick={() =>
                                          setResend({
                                            enrollmentId: e.id,
                                            kind: "portal",
                                            contactName: e.contact.name,
                                            sentAt: e.portalAccess.emailSentAt,
                                          })
                                        }
                                      >
                                        {invitingPortal === e.id
                                          ? "Reenviando…"
                                          : "Reenviar acceso con una contraseña nueva"}
                                      </button>
                                    )}
                                  </>
                                ) : e.portalAccess.blockedReason ? (
                                  /* T017d — el motivo, en vez de un botón que
                                     va a fallar: son 6 de los 340 alumnos. */
                                  <span className="text-muted-foreground">
                                    {e.portalAccess.blockedReason}
                                  </span>
                                ) : !canManageAccess ? (
                                  <span className="text-muted-foreground">
                                    Todavía no tiene acceso al portal.
                                  </span>
                                ) : (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={invitingPortal === e.id}
                                    onClick={() => void invitePortal(e.id, e.contact.name)}
                                  >
                                    <KeyRound className="h-4 w-4" />
                                    {invitingPortal === e.id
                                      ? "Dando acceso…"
                                      : "Dar acceso al portal"}
                                  </Button>
                                )}

                                {temporaryPassword?.enrollmentId === e.id && (
                                  <span className="rounded border border-warning-border bg-warning-soft px-2 py-1">
                                    {/* Inline y NO en toast: la contraseña se muestra
                                        una sola vez y hay que poder copiarla.
                                        014 — Decir que salió el correo cuando no
                                        salió es mentir sobre lo único que la
                                        persona necesita para entrar. */}
                                    {temporaryPassword.emailError ? (
                                      <>
                                        Creamos el acceso, pero el correo no se pudo
                                        enviar ({temporaryPassword.emailError}). La
                                        contraseña temporal es{" "}
                                        <code className="font-mono font-semibold">
                                          {temporaryPassword.password}
                                        </code>
                                        : compartila por otro medio, porque no se va a
                                        volver a mostrar.
                                      </>
                                    ) : (
                                      <>
                                        Acceso creado y correo enviado. Contraseña
                                        temporal:{" "}
                                        <code className="font-mono font-semibold">
                                          {temporaryPassword.password}
                                        </code>{" "}
                                        (no se va a volver a mostrar).
                                      </>
                                    )}
                                  </span>
                                )}
                              </div>

                              {/* 043 — Hasta cuándo ve grabaciones, material y
                                  cursos offline de esta cohorte. */}
                              {accesos?.porInscripcion.has(e.id) && (
                                <div className="mt-3 border-t pt-3">
                                  <AccessUntilLine
                                    estado={accesos.porInscripcion.get(e.id)}
                                    canEdit={canEditOfflineCourses}
                                    onChanged={() => void refetchAccesos()}
                                  />
                                </div>
                              )}

                              {/* cursos-offline — Library access for THIS
                                  student (exceptions over the cohort) and
                                  their quiz attempts. Not financial, so it
                                  sits outside the financial block. */}
                              {canViewOfflineCourses && (
                                <div className="mt-3 border-t pt-3">
                                  <OfflineCoursesPanel
                                    enrollmentId={e.id}
                                    canEdit={canEditOfflineCourses}
                                  />
                                </div>
                              )}

                              {/* Sección financiera — SOLO si el DTO la trae (rol con acceso completo). */}
                              {isFullAccess(e) && (
                                <div className="mt-3 border-t pt-3">
                                  {venta.deLaEspecializacion && (
                                    <p className="mb-1 text-xs font-medium text-muted-foreground">
                                      Venta de la especialización: el monto, el vendedor y la
                                      facturación son los de la inscripción a la especialización.
                                    </p>
                                  )}
                                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-4">
                                    <span>Cédula: {ventaRow.nationalId ?? "—"}</span>
                                    <span>Factura: {ventaRow.invoiceNumber ?? "—"}</span>
                                    <span>Recibo: {ventaRow.receiptNumber ?? "—"}</span>
                                    <span>
                                      Empresa:{" "}
                                      {ventaRow.companyId
                                        ? (companies.find((c) => c.id === ventaRow.companyId)?.legalName ?? "…")
                                        : "—"}
                                    </span>
                                    {ventaRow.paymentNotes && (
                                      <span className="col-span-2 sm:col-span-4">
                                        Notas: {ventaRow.paymentNotes}
                                      </span>
                                    )}
                                  </div>
                                  {/* Guardar pide `inscripciones.editar`: sin ella el botón no aparece. */}
                                  {canEnroll && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="mt-1.5 h-auto p-0 text-xs underline"
                                      onClick={() => setEditingCommercial(venta)}
                                    >
                                      {venta.deLaEspecializacion
                                        ? "Editar la venta de la especialización"
                                        : "Editar datos comerciales"}
                                    </Button>
                                  )}

                                  {/* 008 — Cuotas y pagos. Va dentro del bloque
                                      financiero: es la misma sección y el mismo
                                      gate de rol (FR-016). */}
                                  <div className="mt-3 border-t pt-3">
                                    {/* 2026-10-23 — Las cuotas y los pagos son de la venta: en un módulo, de la madre. */}
                                    {e.billingEnrollmentId ? (
                                      <p className="text-xs text-muted-foreground">
                                        Incluido en la venta de la empresa
                                        {(() => {
                                          const titular = roster.enrollments.find((x) => x.id === e.billingEnrollmentId);
                                          return titular ? <> (la lleva {titular.contact.name})</> : null;
                                        })()}
                                        . El total, las cuotas y los pagos se gestionan una vez, en{" "}
                                        <Link href={`/facturacion?grupo=${roster.cohort.id}`} className="underline">
                                          Facturación
                                        </Link>
                                        , no por persona.
                                      </p>
                                    ) : (
                                      <BillingPanel
                                        enrollmentId={venta.enrollmentId}
                                        puedeAnotarRecibo={canInvoice}
                                      />
                                    )}
                                  </div>
                                </div>
                              )}

                              {/* Cancelar una inscripción hecha por error:
                                  `inscripciones.editar`, la misma del alta. */}
                              {canEnroll && (
                                <div className="mt-3 flex justify-end gap-2 border-t pt-3">
                                  <WithdrawEnrollmentAction
                                    enrollmentId={e.id}
                                    onDone={() => {
                                      setExpanded(null);
                                      void refetch();
                                    }}
                                  />
                                  <CancelEnrollmentAction
                                    enrollmentId={e.id}
                                    onCancelled={() => {
                                      setExpanded(null);
                                      void refetch();
                                    }}
                                  />
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            <WithdrawnSection
              canEdit={canEnroll}
              onChanged={() => void refetch()}
              bajas={bajas.flatMap((b) =>
                b.withdrawn ? [{ id: b.id, name: b.contact.name, withdrawn: b.withdrawn }] : []
              )}
            />

            {/* 007 — paginación: 20 filas por página. */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
                <span>
                  Mostrando {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, total)} de {total}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    Anterior
                  </Button>
                  <span>
                    Página {page + 1} de {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  >
                    Siguiente
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {showEnrollForm && (
        <EnrollForm
          cohortId={cohortId}
          companies={companies}
          sellers={sellers}
          sellersLoaded={sellersLoaded}
          onClose={() => setShowEnrollForm(false)}
          onSaved={() => {
            setShowEnrollForm(false);
            notify.success("Alumno inscripto.");
            void refetch();
          }}
          onCompanyCreated={(c) => setCompanies((prev) => [...prev, c])}
        />
      )}

      {editingCommercial && (
        <EnrollmentCommercialForm
          enrollmentId={editingCommercial.enrollmentId}
          entry={editingCommercial.entry}
          deLaEspecializacion={editingCommercial.deLaEspecializacion}
          companies={companies}
          sellers={sellers}
          sellersLoaded={sellersLoaded}
          onClose={() => setEditingCommercial(null)}
          onSaved={() => {
            setEditingCommercial(null);
            void refetch();
          }}
        />
      )}

      {confirmChecklist && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
          onClick={() => setConfirmChecklist(null)}
        >
          <div
            className="w-full max-w-sm rounded-lg border bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-2 font-semibold">Confirmar cambio</h3>
            <p className="text-sm text-muted-foreground">
              {confirmChecklist.next ? "Marcar" : "Desmarcar"} &quot;{confirmChecklist.label}&quot; para{" "}
              {confirmChecklist.contactName}?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmChecklist(null)}>
                Cancelar
              </Button>
              <Button
                onClick={() => {
                  void patchChecklist(
                    confirmChecklist.enrollmentId,
                    confirmChecklist.key,
                    confirmChecklist.next ? "now" : null
                  );
                  setConfirmChecklist(null);
                }}
              >
                Confirmar
              </Button>
            </div>
          </div>
        </div>
      )}

      {confirmTerms && (
        <ConfirmSendDialog
          title="Enviar los términos de la licencia"
          confirmLabel="Enviar T&C"
          busy={sendingEmail === confirmTerms.enrollmentId + "terms"}
          onClose={() => setConfirmTerms(null)}
          onConfirm={() => {
            const t = confirmTerms;
            setConfirmTerms(null);
            void sendEmail(t.enrollmentId, "terms", t.contactName);
          }}
        >
          <p className="text-foreground">
            Se le va a enviar a {confirmTerms.contactName} el correo con los términos de la
            licencia ATC, al correo de la licencia: {confirmTerms.email}.
          </p>
          <p>Un correo enviado no se puede deshacer.</p>
        </ConfirmSendDialog>
      )}

      {resend && (
        <ConfirmSendDialog
          title={RESEND_COPY[resend.kind].title}
          confirmLabel={RESEND_COPY[resend.kind].confirm}
          busy={
            resend.kind === "portal"
              ? invitingPortal === resend.enrollmentId
              : sendingEmail === resend.enrollmentId + resend.kind
          }
          onClose={() => setResend(null)}
          onConfirm={() => {
            const r = resend;
            setResend(null);
            if (r.kind === "portal") void invitePortal(r.enrollmentId, r.contactName, true);
            else void sendEmail(r.enrollmentId, r.kind, r.contactName, true);
          }}
        >
          <p className="text-foreground">{resendSentence(resend)}</p>
          <p>{RESEND_COPY[resend.kind].effect}</p>
        </ConfirmSendDialog>
      )}
    </div>
  );
}

const RESEND_COPY: Record<
  "terms" | "welcome" | "portal",
  { title: string; confirm: string; effect: string }
> = {
  terms: {
    title: "Reenviar los términos de la licencia",
    confirm: "Reenviar los términos",
    effect: "Se le enviará otra copia. Un correo enviado no se puede deshacer.",
  },
  welcome: {
    title: "Reenviar la bienvenida",
    confirm: "Reenviar la bienvenida",
    effect: "Se le enviará otra copia. Un correo enviado no se puede deshacer.",
  },
  portal: {
    title: "Reenviar el acceso al portal",
    confirm: "Reenviar con una contraseña nueva",
    effect:
      "Se generará una contraseña temporal nueva y la anterior dejará de servir: si la persona ya entraba al portal, va a tener que usar la nueva.",
  },
};

/** "Ya se envió el 5 oct. 2026, 14:32 a Ana Pérez." — o que no hay registro. */
function resendSentence(r: { contactName: string; sentAt: string | null }) {
  return r.sentAt
    ? `Ya se envió el ${formatSentAt(r.sentAt)} a ${r.contactName}.`
    : `${r.contactName} ya tiene acceso al portal; no hay registro de cuándo se le envió el correo de acceso.`;
}

/**
 * 2026-10-05 (decisión del dueño) — Licencias en el roster de una
 * especialización: una línea por módulo.
 *
 * La especialización no tiene software propio (es de cada módulo), así que
 * acá la licencia se asigna a la inscripción del MÓDULO, con el software de
 * ese módulo, usando la misma ruta que el roster del módulo. Antes no había
 * dónde asignarla y el equipo tildaba "Software instalado" creyendo que
 * descontaba stock.
 */
function ModuleLicenses({
  lines,
  canEdit,
  onChanged,
  bloqueo = null,
}: {
  lines: ModuleLicenseLine[];
  /** `licencias.gestionar` — la capacidad de la ruta de licencias. */
  canEdit: boolean;
  onChanged: () => void;
  /** 2026-10-23 — "Tenía licencia propia" en la madre: tampoco en los módulos. */
  bloqueo?: string | null;
}) {
  if (lines.length === 0) {
    return (
      <span className="basis-full text-muted-foreground">
        La especialización todavía no tiene módulos.
      </span>
    );
  }
  return (
    <ul className="basis-full space-y-1" aria-label="Licencias por módulo">
      {lines.map((l, i) => (
        <li key={l.enrollmentId ?? `sin-${i}`} className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">{l.moduleName}:</span>
          {!l.enrollmentId ? (
            <span className="text-muted-foreground">no está inscripto en este módulo.</span>
          ) : (
            // 034 (FR-020/FR-021) — varias por módulo, una por programa.
            <LicenseList
              label="Licencias del módulo"
              enrollmentId={l.enrollmentId}
              assignedIds={l.licenseSoftwareIds}
              options={l.software}
              group={l.groupSoftware ?? []}
              canEdit={canEdit}
              bloqueo={bloqueo}
              onChanged={onChanged}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * 2026-10-06 — El vendedor de cada venta, al lado del alumno.
 *
 * Viaja sólo con `cobranza.ver` (es el dato con el que se paga una comisión),
 * igual que el monto de la columna de al lado. "Sin vendedor" se ve a simple
 * vista y, para quien puede editar datos comerciales, abre la edición: es la
 * pantalla donde se corrige.
 */
/**
 * 2026-10-23 — La marca de que el dato de la fila de un módulo es el de la
 * venta de la especialización (la madre), no de la inscripción al módulo.
 */
function DeLaEspecializacion() {
  return (
    <span
      className="block text-xs font-normal text-muted-foreground"
      title="La venta es la inscripción a la especialización: se ve y se edita desde acá, pero es una sola."
    >
      de la especialización
    </span>
  );
}

function SellerCell({
  entry,
  canEdit,
  onEdit,
}: {
  entry: RosterEntryDto;
  canEdit: boolean;
  onEdit: () => void;
}) {
  if (entry.sellerRequired === false) {
    return (
      <span className="text-muted-foreground" title="El vendedor figura en la inscripción de la especialización">
        —
      </span>
    );
  }
  if (entry.seller) {
    const nombre = (
      <>
        {entry.seller.name}
        {entry.seller.archived && <span className="ml-1 text-muted-foreground">(archivado)</span>}
      </>
    );
    if (!canEdit) return <span className="whitespace-nowrap">{nombre}</span>;
    // Con vendedor también se corrige desde acá: un vendedor mal cargado es
    // tan común como uno que falta.
    return (
      <button
        type="button"
        onClick={onEdit}
        title="Cambiar el vendedor de esta venta"
        className="whitespace-nowrap rounded-sm text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {nombre}
      </button>
    );
  }
  if (!canEdit) return <Badge variant="warning">Sin vendedor</Badge>;
  return (
    <button
      type="button"
      onClick={onEdit}
      title="Indicar el vendedor de esta venta"
      className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Badge variant="warning" className="cursor-pointer underline-offset-2 hover:underline">
        Sin vendedor
      </Badge>
    </button>
  );
}
