import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DESTINOS_MENU } from "@/lib/nav";

/**
 * 2026-12-03 — Cobros: quién pagó de verdad. Reglas que no se pueden romper sin que
 * nadie lo note: quién ve la pantalla, quién cobra, y que cobrar todo sea
 * atómico y no mande un correo por cada cuota.
 */
const leer = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("quién ve y quién cobra", () => {
  it("la pantalla se ve con cobranza.ver (gate en el servidor)", () => {
    const page = leer("src/app/(app)/cobros/page.tsx");
    expect(page).toMatch(/caps\.includes\("cobranza\.ver"\)\) redirect\("\/"\)/);
  });

  it("la lista pide cobranza.ver; el cobro total, cobranza.registrar (como un pago suelto)", () => {
    expect(leer("src/app/api/cobros/route.ts")).toMatch(/requireCapability\("cobranza\.ver"/);
    expect(leer("src/app/api/enrollments/[id]/payments/total/route.ts")).toMatch(/requireCapability\("cobranza\.registrar"/);
  });

  it("el botón de cobrar solo se ofrece a quien puede registrar", () => {
    const client = leer("src/components/cobros/cobros-client.tsx");
    expect(client).toMatch(/puedeRegistrar && f\.saldo > 0/);
  });

  it("el cobro unificado valida el cuerpo con un esquema que admite un monto opcional", () => {
    expect(leer("src/app/api/enrollments/[id]/payments/total/route.ts")).toMatch(/cobroSchema/);
    expect(leer("src/lib/cobro-moneda-schema.ts")).toMatch(/amount: positiveMinorAmount\.nullable\(\)\.optional\(\)/);
  });

  it("la fila abre el diálogo unificado: monto precargado con el saldo, MontoDeCobro, confirmación distinta si es parcial", () => {
    const client = sinComentarios(leer("src/components/cobros/cobros-client.tsx"));
    expect(client).toMatch(/<CobroDialog/);
    expect(client).not.toMatch(/CobroTotalDialog|Cobrar el saldo/);
    expect(client).toMatch(/<MontoDeCobro/);
    expect(client).toMatch(/amount: fila\.saldo/);
    expect(client).toMatch(/Registrar cobro parcial/);
    expect(client).toMatch(/const \[idempotencyKey\] = useState/);
  });

  it("el menú lo muestra con la misma capacidad", () => {
    const item = DESTINOS_MENU.find((d) => d.href === "/cobros");
    expect(item, "falta /cobros en el menú").toBeDefined();
    expect(item!.capability).toBe("cobranza.ver");
  });
});

describe("registrarCobroTotal", () => {
  const src = sinComentarios(leer("src/server/cobros.ts"));
  const fn = src.slice(src.indexOf("export async function registrarCobroTotal"));

  it("reparte con la función pura y registra cada parte con recordPayment", () => {
    expect(fn).toMatch(/repartirCobroTotal\(/);
    expect(fn).toMatch(/recordPayment\(/);
  });

  it("no manda un aviso de «pago registrado» por cada parte", () => {
    expect(fn).toMatch(/avisoInterno: false/);
  });

  it("si una parte falla LANZA: devolver un error no revierte y dejaría cuotas cobradas a medias", () => {
    expect(fn).toMatch(/if \(!r\.ok\) throw new Error/);
  });

  it("rechaza una venta cubierta por una empresa y una ya cobrada", () => {
    expect(fn).toMatch(/estaCubierta\(venta\)/);
    expect(fn).toMatch(/ya_cobrada/);
  });

  it("cada parte lleva una clave derivada de la del intento: el doble clic no cobra dos veces", () => {
    expect(fn).toMatch(/idempotencyKey: input\.idempotencyKey \? `\$\{input\.idempotencyKey\}:\$\{n\}` : null/);
  });
});
