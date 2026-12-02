"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, ArchiveRestore, Building2, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/lib/notify";
import { ETIQUETA_DE_ID_FISCAL, ISSUING_COUNTRIES, PAIS_DE_EMISORA, type IssuingCountry } from "@/lib/emisoras";

type Emisora = {
  id: string;
  legalName: string;
  country: IssuingCountry;
  taxId: string | null;
  archived: boolean;
};

type Borrador = { legalName: string; country: IssuingCountry; taxId: string };

const VACIO: Borrador = { legalName: "", country: "uruguay", taxId: "" };

async function mensajeDeError(res: Response | null, fallback: string): Promise<string> {
  const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

/**
 * Nuestras empresas: las razones sociales PROPIAS que emiten facturas, por
 * ejemplo una uruguaya y una paraguaya. No son las empresas clientas de
 * Empresas. Se archivan, no se borran: una factura vieja sigue mostrando la
 * empresa que la emitió, y la archivada deja de ofrecerse para las nuevas.
 */
export function IssuingCompaniesClient() {
  const [emisoras, setEmisoras] = useState<Emisora[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [nueva, setNueva] = useState<Borrador>(VACIO);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<({ id: string } & Borrador) | null>(null);

  const refetch = useCallback(async () => {
    const res = await fetch("/api/settings/issuing-companies").catch(() => null);
    setLoading(false);
    if (!res?.ok) {
      setLoadError(true);
      return;
    }
    setLoadError(false);
    setEmisoras(((await res.json()) as { emisoras: Emisora[] }).emisoras);
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  async function crear() {
    setSaving(true);
    const res = await fetch("/api/settings/issuing-companies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...nueva, taxId: nueva.taxId.trim() || null }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No pudimos guardar la empresa. Podés intentarlo otra vez en un momento."));
      return;
    }
    notify.success("Empresa agregada.");
    setNueva(VACIO);
    void refetch();
  }

  async function patch(id: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/settings/issuing-companies/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No pudimos guardar el cambio. Podés intentarlo otra vez en un momento."));
      return false;
    }
    void refetch();
    return true;
  }

  const activas = emisoras.filter((e) => !e.archived);
  const archivadas = emisoras.filter((e) => e.archived);

  function formulario(
    b: Borrador,
    set: (b: Borrador) => void,
    prefijo: string
  ) {
    return (
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1.5 md:col-span-3">
          <Label htmlFor={`${prefijo}-name`}>Razón social</Label>
          <Input
            id={`${prefijo}-name`}
            value={b.legalName}
            maxLength={160}
            onChange={(e) => set({ ...b, legalName: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${prefijo}-country`}>País</Label>
          <Select
            id={`${prefijo}-country`}
            value={b.country}
            onChange={(e) => set({ ...b, country: e.target.value as IssuingCountry })}
          >
            {ISSUING_COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {PAIS_DE_EMISORA[c]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5 md:col-span-2">
          <Label htmlFor={`${prefijo}-tax`}>{ETIQUETA_DE_ID_FISCAL[b.country]} (opcional)</Label>
          <Input
            id={`${prefijo}-tax`}
            value={b.taxId}
            maxLength={60}
            onChange={(e) => set({ ...b, taxId: e.target.value })}
          />
        </div>
      </div>
    );
  }

  function fila(e: Emisora) {
    if (editing?.id === e.id) {
      return (
        <div key={e.id} className="space-y-3 rounded-lg border bg-card p-4">
          {formulario(editing, (b) => setEditing({ ...b, id: e.id }), `edit-${e.id}`)}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!editing.legalName.trim()}
              onClick={async () => {
                const ok = await patch(e.id, {
                  legalName: editing.legalName,
                  country: editing.country,
                  taxId: editing.taxId.trim() || null,
                });
                if (ok) setEditing(null);
              }}
            >
              Guardar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
              Cancelar
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div key={e.id} className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span className="truncate">{e.legalName}</span>
            <Badge variant="secondary">{PAIS_DE_EMISORA[e.country]}</Badge>
            {e.archived && <Badge variant="outline">Archivada</Badge>}
          </p>
          {e.taxId && (
            <p className="text-xs text-muted-foreground">
              {ETIQUETA_DE_ID_FISCAL[e.country]} {e.taxId}
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Editar ${e.legalName}`}
            onClick={() => setEditing({ id: e.id, legalName: e.legalName, country: e.country, taxId: e.taxId ?? "" })}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={e.archived ? `Reactivar ${e.legalName}` : `Archivar ${e.legalName}`}
            onClick={() => void patch(e.id, { archived: !e.archived })}
          >
            {e.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Agregar una de nuestras empresas</CardTitle>
          <CardDescription>
            Son las razones sociales propias que emiten facturas, no las empresas a las que les vendés (esas están en
            Empresas). Al registrar una factura se elige cuál la emitió.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {formulario(nueva, setNueva, "nueva")}
          <Button disabled={saving || !nueva.legalName.trim()} onClick={() => void crear()}>
            <Building2 className="h-4 w-4" />
            {saving ? "Guardando…" : "Agregar empresa"}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Empresas activas</p>
        {loading && (
          <>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </>
        )}
        {loadError && (
          <p className="text-sm text-destructive">
            No pudimos cargar la lista de empresas. Podés recargar la página en un momento.
          </p>
        )}
        {!loading && !loadError && activas.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Todavía no hay empresas cargadas. Hasta que cargues al menos una no se pueden registrar números de factura.
          </p>
        )}
        {activas.map(fila)}
      </div>

      {archivadas.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Archivadas</p>
          <p className="text-xs text-muted-foreground">
            No se ofrecen para facturas nuevas, pero siguen en las facturas que ya emitieron.
          </p>
          {archivadas.map(fila)}
        </div>
      )}
    </div>
  );
}
