"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal, useDirty } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CATEGORIAS_DE_COSTO, ETIQUETA_DE_CATEGORIA, type CategoriaDeCosto, type ResumenDeMoneda } from "@/lib/cohort-costs";
import { formatAmount } from "@/lib/money";
import { notify } from "@/lib/notify";
import { formatearDiaCorto } from "@/lib/objetivo-facturacion";
import type { CostoDto, CostosDelGrupo } from "@/server/cohort-costs";

/**
 * 2026-12-03 — Pestaña COSTOS de un grupo: lo que cuesta dictarlo (el profesor y la
 * factura que nos emitió, el material, la plataforma, el alquiler…) frente a lo
 * cobrado, con el resultado por moneda. Las categorías son una lista cerrada (para
 * poder filtrar y sumar después); «Otro» pide el detalle de qué es.
 *
 * Lo «cobrado» es lo mismo que cuentan Facturación y Finanzas. En un MÓDULO de una
 * especialización los cobros se registran en la especialización: acá se cargan los
 * costos del módulo pero no se calcula resultado, para no mostrar un número engañoso.
 */

const dinero = (n: number, c: string) => formatAmount(n, c);
const MONEDAS = ["UYU", "PYG", "USD"] as const;

export function CostsClient({ cohortId, canEdit, esModulo = false }: { cohortId: string; canEdit: boolean; esModulo?: boolean }) {
  const [datos, setDatos] = useState<CostosDelGrupo | null>(null);
  const [error, setError] = useState(false);
  const [editando, setEditando] = useState<CostoDto | "nuevo" | null>(null);
  const [borrando, setBorrando] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch(`/api/cohorts/${cohortId}/costs`).catch(() => null);
    if (!res?.ok) {
      setError(true);
      return;
    }
    setError(false);
    setDatos((await res.json()) as CostosDelGrupo);
  }, [cohortId]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function borrar(id: string) {
    const res = await fetch(`/api/cohort-costs/${id}`, { method: "DELETE" }).catch(() => null);
    setBorrando(null);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
      notify.error(body?.error?.message ?? "No se pudo borrar el costo.");
      return;
    }
    notify.success("Costo borrado.");
    void cargar();
  }

  if (error) {
    return <p className="p-6 text-sm text-destructive">No pudimos cargar los costos. Podés recargar la página en un momento.</p>;
  }
  if (!datos) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Costos del grupo</h2>
          <p className="text-sm text-muted-foreground">
            Costos de dictar este grupo (profesor y su factura, material, plataformas, alquiler, publicidad y otros), comparados con lo cobrado.
          </p>
        </div>
        {canEdit && (
          <Button onClick={() => setEditando("nuevo")}>
            <Plus className="h-4 w-4" />
            Agregar costo
          </Button>
        )}
      </header>

      {esModulo ? (
        <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
          Este grupo es un módulo de una especialización: los cobros se registran en la especialización. Aquí se registran los
          costos del módulo, sin cálculo de resultado.
        </p>
      ) : (
        <Resumen resumen={datos.resumen} />
      )}

      {datos.costos.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          Todavía no hay costos registrados para este grupo.
          {canEdit && " Puede comenzar por el costo del profesor y la factura que emitió."}
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table conScroll>
            <TableHeader fijo>
              <TableRow className="hover:bg-transparent">
                <TableHead>Factura del proveedor</TableHead>
                <TableHead>Categoría</TableHead>
                <TableHead>Proveedor y detalle</TableHead>
                <TableHead className="text-right">Monto</TableHead>
                <TableHead>Pago</TableHead>
                <TableHead>
                  <span className="sr-only">Acciones</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {datos.costos.map((c) => (
                <TableRow key={c.id} className="hover:bg-subtle">
                  <TableCell className="align-top">
                    {c.invoiceNumber ? <span className="font-medium">{c.invoiceNumber}</span> : <span className="text-muted-foreground">Sin factura</span>}
                    {c.invoiceDate && <span className="block text-xs tabular-nums text-muted-foreground">{formatearDiaCorto(c.invoiceDate)}</span>}
                  </TableCell>
                  <TableCell className="align-top">
                    <Badge variant="secondary">{ETIQUETA_DE_CATEGORIA[c.category]}</Badge>
                  </TableCell>
                  <TableCell className="align-top">
                    <p>{c.supplier ?? c.teacherName ?? <span className="text-muted-foreground">—</span>}</p>
                    {c.detail && <p className="text-xs text-muted-foreground">{c.detail}</p>}
                    {c.notes && <p className="text-xs text-muted-foreground">{c.notes}</p>}
                  </TableCell>
                  <TableCell className="text-right align-top font-medium tabular-nums">{dinero(c.amount, c.currency)}</TableCell>
                  <TableCell className="align-top">
                    {c.paidOn ? (
                      <Badge variant="success">Pagado {formatearDiaCorto(c.paidOn)}</Badge>
                    ) : (
                      <Badge variant="warning">Por pagar</Badge>
                    )}
                  </TableCell>
                  <TableCell className="align-top">
                    {canEdit &&
                      (borrando === c.id ? (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="destructive" onClick={() => void borrar(c.id)}>
                            Borrar
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setBorrando(null)}>
                            Cancelar
                          </Button>
                        </div>
                      ) : (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" aria-label="Editar el costo" onClick={() => setEditando(c)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button size="sm" variant="ghost" aria-label="Borrar el costo" onClick={() => setBorrando(c.id)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {editando && (
        <CostoDialog
          cohortId={cohortId}
          costo={editando === "nuevo" ? null : editando}
          profesores={datos.profesores}
          profesorDelGrupo={datos.profesorDelGrupo}
          onClose={() => setEditando(null)}
          onSaved={() => {
            setEditando(null);
            void cargar();
          }}
        />
      )}
    </div>
  );
}

/** Cobrado contra costos, una tarjeta por moneda (nunca mezcladas). */
function Resumen({ resumen }: { resumen: ResumenDeMoneda[] }) {
  if (resumen.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
        Todavía no hay cobros ni costos para comparar.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-3">
      {resumen.map((r) => (
        <div key={r.currency} className="min-w-[20rem] flex-1 rounded-lg border bg-card px-4 py-3">
          <p className="text-xs font-medium text-muted-foreground">{r.currency}</p>
          <dl className="mt-1 grid grid-cols-3 gap-2 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Cobrado</dt>
              <dd className="font-semibold tabular-nums">{dinero(r.cobrado, r.currency)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Costos</dt>
              <dd className="font-semibold tabular-nums">{dinero(r.costos, r.currency)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Resultado</dt>
              <dd className={`font-semibold tabular-nums ${r.resultado < 0 ? "text-destructive" : "text-success"}`}>
                {r.resultado < 0 ? "−" : ""}
                {dinero(Math.abs(r.resultado), r.currency)}
                {r.margen !== null && (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">({r.margen.toFixed(0)} %)</span>
                )}
              </dd>
            </div>
          </dl>
          {r.costos > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              {r.costosPorPagar > 0
                ? `Por pagar a proveedores: ${dinero(r.costosPorPagar, r.currency)}`
                : "Todos los costos están pagados"}
              {r.porCategoria.length > 0 &&
                ` · ${r.porCategoria.map((c) => `${ETIQUETA_DE_CATEGORIA[c.category]} ${dinero(c.total, r.currency)}`).join(" · ")}`}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

type Borrador = {
  category: CategoriaDeCosto;
  teacherId: string;
  supplier: string;
  detail: string;
  amount: number | null;
  currency: (typeof MONEDAS)[number];
  invoiceNumber: string;
  invoiceDate: string;
  paidOn: string;
  notes: string;
};

function CostoDialog({
  cohortId,
  costo,
  profesores,
  profesorDelGrupo,
  onClose,
  onSaved,
}: {
  cohortId: string;
  costo: CostoDto | null;
  profesores: { id: string; name: string }[];
  profesorDelGrupo: { id: string; name: string } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [b, setB] = useState<Borrador>({
    category: costo?.category ?? "profesor",
    // Un costo nuevo de profesor arranca con el profesor del grupo.
    teacherId: costo?.teacherId ?? (costo ? "" : (profesorDelGrupo?.id ?? "")),
    supplier: costo?.supplier ?? (costo ? "" : (profesorDelGrupo?.name ?? "")),
    detail: costo?.detail ?? "",
    amount: costo?.amount ?? null,
    currency: costo?.currency ?? "UYU",
    invoiceNumber: costo?.invoiceNumber ?? "",
    invoiceDate: costo?.invoiceDate ?? "",
    paidOn: costo?.paidOn ?? "",
    notes: costo?.notes ?? "",
  });
  const [saving, setSaving] = useState(false);
  const dirty = useDirty(b);
  const set = <K extends keyof Borrador>(k: K, v: Borrador[K]) => setB((x) => ({ ...x, [k]: v }));

  const esProfesor = b.category === "profesor";
  const falta = !b.amount || (b.category === "otro" && !b.detail.trim());

  async function guardar() {
    setSaving(true);
    const res = await fetch(costo ? `/api/cohort-costs/${costo.id}` : `/api/cohorts/${cohortId}/costs`, {
      method: costo ? "PUT" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        category: b.category,
        teacherId: esProfesor && b.teacherId ? b.teacherId : null,
        supplier: b.supplier.trim() || null,
        detail: b.detail.trim() || null,
        amount: b.amount,
        currency: b.currency,
        invoiceNumber: b.invoiceNumber.trim() || null,
        invoiceDate: b.invoiceDate || null,
        paidOn: b.paidOn || null,
        notes: b.notes.trim() || null,
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: { message?: string; fields?: { message: string }[] } } | null;
      notify.error(body?.error?.fields?.[0]?.message ?? body?.error?.message ?? "No se pudo guardar el costo.");
      return;
    }
    notify.success(costo ? "Costo actualizado." : "Costo agregado.");
    onSaved();
  }

  return (
    <Modal onClose={onClose} dirty={dirty} busy={saving} labelledBy="costo-title" className="max-w-md">
      <h3 id="costo-title" className="mb-1 font-semibold">
        {costo ? "Editar el costo" : "Agregar un costo"}
      </h3>
      <p className="mb-4 text-xs text-muted-foreground">
        Registrá el costo de este grupo y, si corresponde, la factura emitida por el proveedor.
      </p>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="costo-categoria">Categoría</Label>
          <Select
            id="costo-categoria"
            value={b.category}
            onChange={(e) => set("category", e.target.value as CategoriaDeCosto)}
          >
            {CATEGORIAS_DE_COSTO.map((c) => (
              <option key={c} value={c}>
                {ETIQUETA_DE_CATEGORIA[c]}
              </option>
            ))}
          </Select>
        </div>

        {esProfesor && (
          <div className="space-y-1.5">
            <Label htmlFor="costo-profesor">Profesor</Label>
            <Select
              id="costo-profesor"
              value={b.teacherId}
              onChange={(e) => {
                const id = e.target.value;
                const nombre = profesores.find((p) => p.id === id)?.name ?? "";
                setB((x) => ({ ...x, teacherId: id, supplier: id ? nombre : x.supplier }));
              }}
            >
              <option value="">Sin elegir</option>
              {profesores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="costo-proveedor">Proveedor</Label>
          <Input id="costo-proveedor" value={b.supplier} maxLength={160} onChange={(e) => set("supplier", e.target.value)} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="costo-detalle">{b.category === "otro" ? "¿Qué es? (obligatorio)" : "Detalle (opcional)"}</Label>
          <Input
            id="costo-detalle"
            value={b.detail}
            maxLength={300}
            placeholder={b.category === "otro" ? "Ej.: Catering del cierre" : "Ej.: 12 horas de dictado"}
            onChange={(e) => set("detail", e.target.value)}
          />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="costo-monto">Monto</Label>
            <MoneyInput id="costo-monto" value={b.amount} onChange={(v) => set("amount", v)} currency={b.currency} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="costo-moneda">Moneda</Label>
            <Select id="costo-moneda" value={b.currency} onChange={(e) => set("currency", e.target.value as Borrador["currency"])}>
              {MONEDAS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="costo-factura">Factura nº</Label>
            <Input id="costo-factura" value={b.invoiceNumber} maxLength={60} onChange={(e) => set("invoiceNumber", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="costo-fecha">Fecha de la factura</Label>
            <Input id="costo-fecha" type="date" value={b.invoiceDate} onChange={(e) => set("invoiceDate", e.target.value)} />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="costo-pagado">Pagado el</Label>
          <Input id="costo-pagado" type="date" value={b.paidOn} onChange={(e) => set("paidOn", e.target.value)} />
          <p className="text-xs text-muted-foreground">Dejá este campo vacío si el pago todavía no se realizó.</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="costo-notas">Notas</Label>
          <Input id="costo-notas" value={b.notes} maxLength={2000} onChange={(e) => set("notes", e.target.value)} />
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button disabled={saving || falta} onClick={() => void guardar()}>
          {saving ? "Guardando…" : costo ? "Guardar cambios" : "Agregar costo"}
        </Button>
      </div>
    </Modal>
  );
}
