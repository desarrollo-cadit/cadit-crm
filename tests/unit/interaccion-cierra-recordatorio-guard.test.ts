import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { avisoDeExtension, efectoDelReemplazo } from "@/lib/clase-de-reemplazo";

const leer = (ruta: string) => readFileSync(ruta, "utf8");

describe("una interacción cierra los recordatorios vencidos", () => {
  it("registrarActividad resuelve los vencidos del contacto con quien interactuó", () => {
    const fuente = leer("src/server/seguimiento.ts");
    expect(fuente).toMatch(/resolverVencidosPorInteraccion\(\s*organizationId,\s*contactId,\s*authorUserId/);
  });

  it("solo cierra pendientes con fecha <= hoy, nunca los futuros", () => {
    const fuente = leer("src/server/recordatorios.ts");
    const cuerpo = fuente.slice(fuente.indexOf("export async function resolverVencidosPorInteraccion"));
    expect(cuerpo).toMatch(/isNull\(schema\.contactReminder\.doneAt\)/);
    expect(cuerpo).toMatch(/lte\(schema\.contactReminder\.dueDate, hoy\)/);
  });
});

describe("clase nueva que pasa el fin del grupo", () => {
  it("estira el fin y corre la entrega los mismos días", () => {
    const efecto = efectoDelReemplazo({
      endDate: "2026-12-20",
      deliveryDeadline: "2026-12-30",
      reemplazo: "2026-12-27",
    });
    expect(efecto.extiendeFin).toBe(true);
    expect(efecto.finNuevo).toBe("2026-12-27");
    expect(efecto.entregaCorrida).toBe("2027-01-06");
    expect(avisoDeExtension({ endDate: efecto.finNuevo, deliveryDeadline: efecto.entregaCorrida })).toBe(
      "El fin del curso pasa a ser 27/12 y la entrega final a 06/01."
    );
  });

  it("dentro del plan no cambia nada", () => {
    const efecto = efectoDelReemplazo({ endDate: "2026-12-20", deliveryDeadline: null, reemplazo: "2026-12-15" });
    expect(efecto.extiendeFin).toBe(false);
  });

  it("la ruta crea la clase por crearClaseNueva con academico.editar", () => {
    const ruta = leer("src/app/api/cohorts/[id]/classes/route.ts");
    expect(ruta).toMatch(/export const POST = requireCapability\(\s*"academico\.editar"/);
    expect(ruta).toContain("crearClaseNueva");
  });
});
