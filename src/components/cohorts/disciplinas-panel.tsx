"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { notify } from "@/lib/notify";

type Vista = {
  etapas: {
    etapa: number;
    position: number;
    ramas: { cohortId: string; name: string; courseName: string; startDate: string | null; alumnos: number }[];
    alumnos: { enrollmentId: string; contactId: string; name: string; ramaId: string | null }[];
    sinDisciplina: number;
  }[];
  sinDisciplinaTotal: number;
};

function plural(n: number, uno: string, varios: string) {
  return `${n} ${n === 1 ? uno : varios}`;
}

/**
 * 2026-12-15 — Las etapas con DISCIPLINAS (ramas) de la especialización: cuántas
 * personas cursa cada una, el aviso de quienes todavía no tienen ninguna y, con
 * `disciplinas.asignar`, el control para asignar o mover a cada persona.
 *
 * Nada se inscribe solo en una rama: cada persona cursa UNA y la asigna alguien.
 * Mover a quien ya tiene historia (asistencia, notas, entregas) en la rama
 * anterior lo rechaza el servidor (409) y se dice tal cual.
 */
export function DisciplinasPanel({
  cohortId,
  canAssign,
  onChanged,
}: {
  cohortId: string;
  /** `disciplinas.asignar`. Sin ella el panel solo informa. */
  canAssign: boolean;
  onChanged: () => void;
}) {
  const [vista, setVista] = useState<Vista | null>(null);
  /** Rama elegida por persona y etapa, antes de confirmar. */
  const [elegidas, setElegidas] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch(`/api/cohorts/${cohortId}/disciplinas`).catch(() => null);
    // Sin la vista no se afirma nada.
    if (!res?.ok) return;
    setVista((await res.json()) as Vista);
  }, [cohortId]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function asignar(enrollmentId: string, branchCohortId: string) {
    setGuardando(enrollmentId);
    const res = await fetch(`/api/enrollments/${enrollmentId}/discipline`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ branchCohortId }),
    }).catch(() => null);
    setGuardando(null);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
      notify.error(body?.error?.message ?? "No se pudo asignar la disciplina");
      return;
    }
    notify.success("Disciplina asignada.");
    await cargar();
    onChanged();
  }

  if (!vista || vista.etapas.length === 0) return null;

  return (
    <section aria-label="Disciplinas" className="space-y-3">
      {vista.sinDisciplinaTotal > 0 ? (
        <p
          role="status"
          className="rounded-lg border border-warning-border bg-warning-soft p-3 text-sm font-medium text-foreground"
        >
          {plural(vista.sinDisciplinaTotal, "alumno sin disciplina", "alumnos sin disciplina")}. Hasta que
          elijan una, la especialización no se completa ni se certifica.
        </p>
      ) : null}

      {vista.etapas.map((e) => (
        <article key={e.position} className="rounded-lg border bg-card p-4">
          <h3 className="text-sm font-semibold text-foreground">Módulo {e.etapa} · disciplinas</h3>
          <ul className="mt-2 flex flex-wrap gap-2 text-xs">
            {e.ramas.map((r) => (
              <li key={r.cohortId}>
                <a href={`/cohorts/${r.cohortId}`} className="hover:underline">
                  <Badge variant="secondary">
                    {r.name} · {plural(r.alumnos, "alumno", "alumnos")}
                  </Badge>
                </a>
              </li>
            ))}
            <li>
              <Badge variant={e.sinDisciplina > 0 ? "warning" : "secondary"}>
                {plural(e.sinDisciplina, "sin disciplina", "sin disciplina")}
              </Badge>
            </li>
          </ul>

          {canAssign ? (
            <ul className="mt-3 divide-y text-sm">
              {e.alumnos.map((a) => {
                const clave = `${e.position}:${a.enrollmentId}`;
                const destino = elegidas[clave] ?? "";
                return (
                  <li key={a.enrollmentId} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-[10rem] flex-1 text-foreground">{a.name}</span>
                    <Select
                      aria-label={`Disciplina de ${a.name}`}
                      value={destino || a.ramaId || ""}
                      onChange={(ev) => setElegidas((p) => ({ ...p, [clave]: ev.target.value }))}
                    >
                      <option value="">Sin disciplina…</option>
                      {e.ramas.map((r) => (
                        <option key={r.cohortId} value={r.cohortId}>
                          {r.name}
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={guardando === a.enrollmentId}
                      disabled={!destino || destino === a.ramaId || guardando !== null}
                      onClick={() => void asignar(a.enrollmentId, destino)}
                    >
                      {a.ramaId ? "Mover" : "Asignar"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : e.sinDisciplina > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              Asignar la disciplina requiere el permiso de disciplinas.
            </p>
          ) : null}
        </article>
      ))}
    </section>
  );
}
