import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { armarAvisoComercial, avisaACoordinacion, sujetoComercial } from "@/lib/aviso-inscripcion-comercial";
import { capabilitiesFor, SYSTEM_ROLES } from "@/lib/capabilities";
import { claveDeAviso, columnasDelSujeto, sujetoDeRegistro } from "@/lib/staff-notices";

const rol = (k: string) => SYSTEM_ROLES.find((r) => r.key === k)!.capabilities;

describe("who triggers the notice to Coordination", () => {
  it("Sales does; Coordination, Direction, Support and Administration do not", () => {
    expect(avisaACoordinacion(rol("ventas"))).toBe(true);
    for (const k of ["coordinacion", "direccion", "soporte", "administracion"]) {
      expect(avisaACoordinacion(rol(k)), k).toBe(false);
    }
  });

  it("whoever receives the notice never triggers it", () => {
    expect(avisaACoordinacion(["inscripciones.avisar_alta", "inscripciones.avisos"])).toBe(false);
  });

  it("Coordination and Direction receive it, also through the code fallback", () => {
    for (const k of ["coordinacion", "direccion"]) expect(rol(k)).toContain("inscripciones.avisos");
    for (const k of ["soporte", "ventas", "administracion"]) expect(rol(k)).not.toContain("inscripciones.avisos");
    expect(capabilitiesFor("soporte")).not.toContain("inscripciones.avisar_alta");
  });
});

describe("the notice subject", () => {
  const sujeto = sujetoComercial("en_1", "us_9");

  it("keys by enrollment and author, and survives a round trip through the row", () => {
    expect(claveDeAviso(sujeto)).toBe("inscripcion_comercial:en_1:us_9");
    expect(
      sujetoDeRegistro({ kind: "inscripcion_comercial", dedupKey: claveDeAviso(sujeto), ...columnasDelSujeto(sujeto) })
    ).toEqual(sujeto);
  });
});

describe("the email", () => {
  it("names the student, group and author, escaped, with a link and no money", () => {
    const { subject, html } = armarAvisoComercial({
      alumno: "Ana <b>",
      curso: "Revit",
      cohorte: "Marzo",
      autor: "Beto",
      url: "https://x.test/cohorts/co_1",
    });
    expect(subject).toContain("Revit");
    expect(html).toContain("Ana &lt;b&gt;");
    expect(html).toContain("Beto");
    expect(html).toContain("https://x.test/cohorts/co_1");
    expect(html).not.toMatch(/monto|importe|\$/i);
  });
});

describe("migration 0118", () => {
  const sql = readFileSync(path.join(process.cwd(), "drizzle", "0118_aviso_inscripcion_comercial.sql"), "utf8");
  const updates = [...sql.matchAll(/update "role"[\s\S]*?;/g)].map((m) => m[0]);

  it.each([
    ["inscripciones.avisar_alta", "ventas"],
    ["inscripciones.avisos", "direccion"],
    ["inscripciones.avisos", "coordinacion"],
  ])("gives %s to %s once", (cap, key) => {
    const suyo = updates.find((u) => u.includes(`'${cap}'`) && u.includes(`"key" = '${key}'`));
    expect(suyo).toContain(`not ("capabilities" @> jsonb_build_array('${cap}'))`);
  });
});
