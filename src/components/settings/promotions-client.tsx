"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ImagePlus, Pencil, Plus, Power, Tag, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CheckboxField } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatAmount } from "@/lib/money";
import { notify } from "@/lib/notify";
import { ETIQUETA_DE_ALCANCE, ETIQUETA_DE_TIPO, type PromotionKind, type PromotionScope } from "@/lib/promociones";
import type { CourseCategoryDto, CourseDto } from "@/lib/types";

type Currency = "UYU" | "PYG" | "USD";

type Promocion = {
  id: string;
  name: string;
  kind: PromotionKind;
  discountPct: number | null;
  discountAmount: number | null;
  currency: Currency | null;
  scope: PromotionScope;
  categoryId: string | null;
  courseIds: string[];
  startDate: string;
  endDate: string;
  active: boolean;
  popupTitle: string | null;
  ctaUrl: string | null;
  ctaLabel: string | null;
  imageVersion: number | null;
  salesCount: number;
  status: "vigente" | "programada" | "vencida" | "inactiva";
};

type Borrador = {
  name: string;
  kind: PromotionKind;
  pct: string;
  amount: number | null;
  currency: Currency;
  scope: PromotionScope;
  categoryId: string;
  courseIds: string[];
  startDate: string;
  endDate: string;
  active: boolean;
  popupTitle: string;
  ctaUrl: string;
  ctaLabel: string;
};

const VACIO: Borrador = {
  name: "",
  kind: "percent",
  pct: "",
  amount: null,
  currency: "UYU",
  scope: "all",
  categoryId: "",
  courseIds: [],
  startDate: "",
  endDate: "",
  active: true,
  popupTitle: "",
  ctaUrl: "",
  ctaLabel: "",
};

const ESTADO: Record<Promocion["status"], { label: string; variant: "success" | "secondary" | "outline" }> = {
  vigente: { label: "Vigente", variant: "success" },
  programada: { label: "Programada", variant: "secondary" },
  vencida: { label: "Vencida", variant: "outline" },
  inactiva: { label: "Desactivada", variant: "outline" },
};

/** `2026-12-14` → `14/12/2026`, sin pasar por el reloj (es un día de calendario). */
const verDia = (s: string) => s.split("-").reverse().join("/");

function aBorrador(p: Promocion): Borrador {
  return {
    name: p.name,
    kind: p.kind,
    pct: p.discountPct === null ? "" : String(p.discountPct),
    amount: p.discountAmount,
    currency: p.currency ?? "UYU",
    scope: p.scope,
    categoryId: p.categoryId ?? "",
    courseIds: p.courseIds,
    startDate: p.startDate,
    endDate: p.endDate,
    active: p.active,
    popupTitle: p.popupTitle ?? "",
    ctaUrl: p.ctaUrl ?? "",
    ctaLabel: p.ctaLabel ?? "",
  };
}

function aCuerpo(b: Borrador) {
  return {
    name: b.name,
    kind: b.kind,
    discountPct: b.kind === "percent" && b.pct.trim() ? Number(b.pct) : null,
    discountAmount: b.kind === "fixed" ? b.amount : null,
    currency: b.kind === "fixed" ? b.currency : null,
    scope: b.scope,
    categoryId: b.scope === "category" ? b.categoryId || null : null,
    courseIds: b.scope === "courses" ? b.courseIds : [],
    startDate: b.startDate,
    endDate: b.endDate,
    active: b.active,
    popupTitle: b.popupTitle.trim() || null,
    ctaUrl: b.ctaUrl.trim() || null,
    ctaLabel: b.ctaLabel.trim() || null,
  };
}

async function mensajeDeError(res: Response | null, fallback: string): Promise<string> {
  const body = (await res?.json().catch(() => null)) as
    | { error?: { message?: string; fields?: { message: string }[] } }
    | null;
  return body?.error?.fields?.[0]?.message ?? body?.error?.message ?? fallback;
}

function resumenDeDescuento(p: Promocion): string {
  if (p.kind === "percent") return `−${p.discountPct ?? 0}%`;
  return `−${formatAmount(p.discountAmount, p.currency)}`;
}

/**
 * Promociones: descuentos con vigencia (días de calendario, el último INCLUSIVO)
 * sobre el precio de lista de los cursos. Mientras están vigentes, el formulario
 * de inscripción cobra el precio con descuento, el catálogo de la web lo
 * muestra y la web puede anunciarlas con un popup con la imagen de la agencia.
 */
export function PromotionsClient() {
  const [promos, setPromos] = useState<Promocion[]>([]);
  const [hoy, setHoy] = useState("");
  const [courses, setCourses] = useState<CourseDto[]>([]);
  const [categories, setCategories] = useState<CourseCategoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  /** `null` = formulario cerrado; `"nueva"` o el id de la que se edita. */
  const [abierta, setAbierta] = useState<"nueva" | string | null>(null);
  const [borrador, setBorrador] = useState<Borrador>(VACIO);
  const [imagen, setImagen] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [aBorrar, setABorrar] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");

  const refetch = useCallback(async () => {
    const [a, b, c] = await Promise.all([
      fetch("/api/settings/promotions").catch(() => null),
      fetch("/api/courses").catch(() => null),
      fetch("/api/course-categories").catch(() => null),
    ]);
    setLoading(false);
    if (!a?.ok) {
      setLoadError(true);
      return;
    }
    setLoadError(false);
    const data = (await a.json()) as { today: string; promotions: Promocion[] };
    setPromos(data.promotions);
    setHoy(data.today);
    if (b?.ok) setCourses(((await b.json()) as { courses: CourseDto[] }).courses);
    if (c?.ok) setCategories(((await c.json()) as { categories: CourseCategoryDto[] }).categories);
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  const cursosElegibles = useMemo(
    () => courses.filter((c) => c.kind === "curso").sort((x, y) => x.name.localeCompare(y.name, "es")),
    [courses]
  );
  const cursosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return q ? cursosElegibles.filter((c) => c.name.toLowerCase().includes(q)) : cursosElegibles;
  }, [cursosElegibles, busqueda]);

  function abrirNueva() {
    setBorrador(VACIO);
    setImagen(null);
    setBusqueda("");
    setAbierta("nueva");
  }

  function abrirEdicion(p: Promocion) {
    setBorrador(aBorrador(p));
    setImagen(null);
    setBusqueda("");
    setAbierta(p.id);
  }

  async function subirImagen(id: string, file: File): Promise<boolean> {
    const form = new FormData();
    form.set("file", file);
    const res = await fetch(`/api/settings/promotions/${id}/image`, { method: "PUT", body: form }).catch(() => null);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "La promoción se guardó, pero no pudimos subir la imagen."));
      return false;
    }
    return true;
  }

  async function guardar() {
    if (!abierta) return;
    setSaving(true);
    const esNueva = abierta === "nueva";
    const res = await fetch(esNueva ? "/api/settings/promotions" : `/api/settings/promotions/${abierta}`, {
      method: esNueva ? "POST" : "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(aCuerpo(borrador)),
    }).catch(() => null);
    if (!res?.ok) {
      setSaving(false);
      notify.error(await mensajeDeError(res, "No pudimos guardar la promoción. Podés intentarlo otra vez en un momento."));
      return;
    }
    const id = esNueva ? ((await res.json()) as { id: string }).id : abierta;
    const imagenOk = imagen ? await subirImagen(id, imagen) : true;
    setSaving(false);
    if (imagenOk) notify.success(esNueva ? "Promoción creada." : "Promoción actualizada.");
    setAbierta(null);
    void refetch();
  }

  async function alternarActiva(p: Promocion) {
    const res = await fetch(`/api/settings/promotions/${p.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: !p.active }),
    }).catch(() => null);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No pudimos cambiar el estado de la promoción."));
      return;
    }
    void refetch();
  }

  async function quitarImagen(id: string) {
    const res = await fetch(`/api/settings/promotions/${id}/image`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No pudimos quitar la imagen."));
      return;
    }
    void refetch();
  }

  async function borrar(id: string) {
    const res = await fetch(`/api/settings/promotions/${id}`, { method: "DELETE" }).catch(() => null);
    setABorrar(null);
    if (!res?.ok) {
      notify.error(await mensajeDeError(res, "No pudimos borrar la promoción."));
      return;
    }
    notify.success("Promoción borrada.");
    void refetch();
  }

  const set = (parcial: Partial<Borrador>) => setBorrador((b) => ({ ...b, ...parcial }));
  const editando = abierta && abierta !== "nueva" ? promos.find((p) => p.id === abierta) : undefined;

  function formulario() {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{abierta === "nueva" ? "Nueva promoción" : "Editar promoción"}</CardTitle>
          <CardDescription>
            El descuento rige desde el primer día hasta el último, inclusive: si termina el 14/12, el 15/12 ya se cobra
            el precio de lista. Si varias promociones aplican a un mismo curso, se usa la que más descuenta (no se
            suman).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5 md:col-span-3">
              <Label htmlFor="promo-name">Nombre</Label>
              <Input
                id="promo-name"
                value={borrador.name}
                maxLength={120}
                placeholder="Cyber Uruguay"
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="promo-kind">Tipo de descuento</Label>
              <Select id="promo-kind" value={borrador.kind} onChange={(e) => set({ kind: e.target.value as PromotionKind })}>
                {(Object.keys(ETIQUETA_DE_TIPO) as PromotionKind[]).map((k) => (
                  <option key={k} value={k}>
                    {ETIQUETA_DE_TIPO[k]}
                  </option>
                ))}
              </Select>
            </div>
            {borrador.kind === "percent" ? (
              <div className="space-y-1.5">
                <Label htmlFor="promo-pct">Porcentaje (1 a 99)</Label>
                <Input
                  id="promo-pct"
                  type="number"
                  min={1}
                  max={99}
                  value={borrador.pct}
                  onChange={(e) => set({ pct: e.target.value })}
                />
              </div>
            ) : (
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="promo-amount">Monto a descontar</Label>
                <div className="flex items-start gap-2">
                  <MoneyInput
                    id="promo-amount"
                    value={borrador.amount}
                    onChange={(amount) => set({ amount })}
                    currency={borrador.currency}
                  />
                  <Select
                    aria-label="Moneda"
                    className="w-auto px-2"
                    value={borrador.currency}
                    onChange={(e) => set({ currency: e.target.value as Currency })}
                  >
                    <option value="UYU">$U</option>
                    <option value="PYG">Gs.</option>
                    <option value="USD">US$</option>
                  </Select>
                </div>
                <p className="text-xs text-muted-foreground">Solo aplica a cursos con precio en esa misma moneda.</p>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="promo-start">Primer día</Label>
              <Input id="promo-start" type="date" value={borrador.startDate} onChange={(e) => set({ startDate: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="promo-end">Último día (inclusive)</Label>
              <Input id="promo-end" type="date" value={borrador.endDate} onChange={(e) => set({ endDate: e.target.value })} />
            </div>
            <div className="flex items-end pb-2">
              <CheckboxField
                label="Activa"
                checked={borrador.active}
                onChange={(e) => set({ active: e.target.checked })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="promo-scope">Aplica a</Label>
              <Select id="promo-scope" value={borrador.scope} onChange={(e) => set({ scope: e.target.value as PromotionScope })}>
                {(Object.keys(ETIQUETA_DE_ALCANCE) as PromotionScope[]).map((s) => (
                  <option key={s} value={s}>
                    {ETIQUETA_DE_ALCANCE[s]}
                  </option>
                ))}
              </Select>
            </div>
            {borrador.scope === "category" && (
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="promo-category">Categoría</Label>
                <Select id="promo-category" value={borrador.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                  <option value="">Elegí una categoría…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>

          {borrador.scope === "courses" && (
            <div className="space-y-2">
              <Label htmlFor="promo-course-search">Cursos ({borrador.courseIds.length} elegidos)</Label>
              <Input
                id="promo-course-search"
                value={busqueda}
                placeholder="Buscar un curso…"
                onChange={(e) => setBusqueda(e.target.value)}
              />
              <div className="max-h-52 space-y-1 overflow-y-auto rounded-md border p-2">
                {cursosFiltrados.length === 0 && (
                  <p className="text-xs text-muted-foreground">No hay cursos que coincidan.</p>
                )}
                {cursosFiltrados.map((c) => (
                  <CheckboxField
                    key={c.id}
                    label={c.name}
                    checked={borrador.courseIds.includes(c.id)}
                    onChange={(e) =>
                      set({
                        courseIds: e.target.checked
                          ? [...borrador.courseIds, c.id]
                          : borrador.courseIds.filter((id) => id !== c.id),
                      })
                    }
                  />
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3 border-t pt-4">
            <p className="text-sm font-medium">Popup de la web</p>
            <p className="text-xs text-muted-foreground">
              Mientras la promoción esté vigente y tenga imagen, la web puede mostrar este popup al entrar. Sin imagen
              no se muestra (el descuento igual se ve en los precios del catálogo).
            </p>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5 md:col-span-3">
                <Label htmlFor="promo-title">Título del popup (opcional)</Label>
                <Input
                  id="promo-title"
                  value={borrador.popupTitle}
                  maxLength={120}
                  onChange={(e) => set({ popupTitle: e.target.value })}
                />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="promo-cta-url">Enlace del botón (opcional)</Label>
                <Input
                  id="promo-cta-url"
                  value={borrador.ctaUrl}
                  placeholder="https://…"
                  onChange={(e) => set({ ctaUrl: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="promo-cta-label">Texto del botón</Label>
                <Input
                  id="promo-cta-label"
                  value={borrador.ctaLabel}
                  maxLength={40}
                  placeholder="Ver cursos"
                  onChange={(e) => set({ ctaLabel: e.target.value })}
                />
              </div>
              <div className="space-y-1.5 md:col-span-3">
                <Label htmlFor="promo-image">Imagen de la agencia (jpeg, png o webp, hasta 5 MB)</Label>
                <div className="flex flex-wrap items-center gap-3">
                  {editando?.imageVersion != null && !imagen && (
                    // eslint-disable-next-line @next/next/no-img-element -- vista previa de un archivo propio, sin optimizador
                    <img
                      src={`/api/settings/promotions/${editando.id}/image?v=${editando.imageVersion}`}
                      alt={`Imagen actual del popup de ${editando.name}`}
                      className="h-24 w-auto rounded-md border"
                    />
                  )}
                  <Input
                    id="promo-image"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="max-w-xs"
                    onChange={(e) => setImagen(e.target.files?.[0] ?? null)}
                  />
                  {editando?.imageVersion != null && (
                    <Button size="sm" variant="ghost" onClick={() => void quitarImagen(editando.id)}>
                      Quitar imagen
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              disabled={saving || !borrador.name.trim() || !borrador.startDate || !borrador.endDate}
              onClick={() => void guardar()}
            >
              {saving ? "Guardando…" : "Guardar promoción"}
            </Button>
            <Button variant="ghost" disabled={saving} onClick={() => setAbierta(null)}>
              Cancelar
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  function alcanceDe(p: Promocion): string {
    if (p.scope === "all") return "Todos los cursos";
    if (p.scope === "category") {
      const c = categories.find((x) => x.id === p.categoryId);
      return c ? `Categoría ${c.name}` : "Categoría (ya no existe)";
    }
    return `${p.courseIds.length} ${p.courseIds.length === 1 ? "curso" : "cursos"}`;
  }

  function fila(p: Promocion) {
    const estado = ESTADO[p.status];
    return (
      <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <Tag className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span className="truncate">{p.name}</span>
            <Badge variant={estado.variant}>{estado.label}</Badge>
            {p.imageVersion !== null && <Badge variant="secondary">Con popup</Badge>}
          </p>
          <p className="text-xs text-muted-foreground">
            {resumenDeDescuento(p)} · {alcanceDe(p)} · {verDia(p.startDate)} al {verDia(p.endDate)} (inclusive)
            {p.salesCount > 0 && ` · ${p.salesCount} ${p.salesCount === 1 ? "venta" : "ventas"}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {aBorrar === p.id ? (
            <>
              <span className="text-xs text-muted-foreground">¿Borrar esta promoción?</span>
              <Button size="sm" variant="destructive" onClick={() => void borrar(p.id)}>
                Sí, borrar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setABorrar(null)}>
                No
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" aria-label={`Editar ${p.name}`} onClick={() => abrirEdicion(p)}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={p.active ? `Desactivar ${p.name}` : `Activar ${p.name}`}
                title={p.active ? "Desactivar" : "Activar"}
                onClick={() => void alternarActiva(p)}
              >
                <Power className="h-4 w-4" />
              </Button>
              {p.salesCount === 0 && (
                <Button size="sm" variant="ghost" aria-label={`Borrar ${p.name}`} onClick={() => setABorrar(p.id)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  const ordenadas = [...promos].sort((a, b) => {
    const peso = { vigente: 0, programada: 1, inactiva: 2, vencida: 3 } as const;
    return peso[a.status] - peso[b.status] || a.startDate.localeCompare(b.startDate);
  });

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="font-semibold">Promociones</h3>
          <p className="text-sm text-muted-foreground">
            Descuentos con fecha de fin sobre el precio de lista de los cursos{hoy ? ` (hoy es ${verDia(hoy)})` : ""}.
            Al inscribir, el monto se carga con el descuento mientras la promoción esté vigente.
          </p>
        </div>
        {!abierta && (
          <Button onClick={abrirNueva}>
            <Plus className="h-4 w-4" />
            Nueva promoción
          </Button>
        )}
      </div>

      {abierta && formulario()}

      <div className="space-y-2">
        {loading && (
          <>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </>
        )}
        {loadError && (
          <p className="text-sm text-danger">
            No pudimos cargar las promociones. Podés recargar la página en un momento.
          </p>
        )}
        {!loading && !loadError && promos.length === 0 && !abierta && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ImagePlus className="h-4 w-4" aria-hidden />
            Todavía no hay promociones. Creá una para que los precios y el popup de la web muestren el descuento.
          </p>
        )}
        {ordenadas.map(fila)}
      </div>
    </div>
  );
}
