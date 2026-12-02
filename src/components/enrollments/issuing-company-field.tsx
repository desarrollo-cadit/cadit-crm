"use client";

import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PAIS_DE_EMISORA, type IssuingCountry } from "@/lib/emisoras";

type Emisora = { id: string; legalName: string; country: IssuingCountry; archived: boolean };

/**
 * La empresa PROPIA que emitió la factura, en el alta y en la edición comercial
 * de una inscripción. Solo aparece cuando hay un número de factura (sin número
 * no hay emisora) y NO trae ninguna preseleccionada: elegirla es una decisión
 * de quien tiene la factura en la mano. La obligatoriedad la decide el
 * servidor (422 `emisora_requerida`); acá solo se anticipa.
 *
 * Una emisora archivada se ofrece únicamente si es la que la factura ya tenía.
 */
export function IssuingCompanyField({
  id,
  value,
  onChange,
  actualId = null,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** La emisora que la factura ya tiene guardada (se conserva aunque esté archivada). */
  actualId?: string | null;
}) {
  const [emisoras, setEmisoras] = useState<Emisora[] | null>(null);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const res = await fetch("/api/issuing-companies").catch(() => null);
      if (!vivo) return;
      if (!res?.ok) {
        setEmisoras([]);
        return;
      }
      setEmisoras(((await res.json()) as { emisoras: Emisora[] }).emisoras);
    })();
    return () => {
      vivo = false;
    };
  }, []);

  const opciones = (emisoras ?? []).filter((e) => !e.archived || e.id === actualId);
  const sinActivas = emisoras !== null && !emisoras.some((e) => !e.archived);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Empresa emisora de la factura *</Label>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{emisoras === null ? "Cargando empresas…" : "Elegí la empresa emisora"}</option>
        {opciones.map((e) => (
          <option key={e.id} value={e.id}>
            {e.legalName} ({PAIS_DE_EMISORA[e.country]}){e.archived ? " · archivada" : ""}
          </option>
        ))}
      </Select>
      {sinActivas && (
        <p className="text-xs text-muted-foreground">
          Todavía no hay empresas emisoras cargadas. Se agregan en{" "}
          <a href="/settings/empresas-emisoras" className="underline">
            Ajustes → Nuestras empresas
          </a>
          , y hasta entonces no se puede registrar un número de factura.
        </p>
      )}
    </div>
  );
}
