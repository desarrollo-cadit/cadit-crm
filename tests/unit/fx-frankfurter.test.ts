import { describe, expect, it, vi } from "vitest";
import { leerTasas, URL_DE_FRANKFURTER } from "@/lib/fx";

/**
 * 2026-12-03 — El adaptador de cotizaciones (Frankfurter: BCU para UYU, BCP para
 * PYG). Jamás llama a la red real en los tests: `fetchImpl` se inyecta.
 */
const respuesta = (cuerpo: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => cuerpo,
  }) as unknown as Response;

const fila = (date: string, quote: string, rate: unknown, base = "USD") => ({ date, base, quote, rate });

describe("leerTasas", () => {
  it("pide el proveedor correcto de cada moneda, en USD, con el rango", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuesta([]));
    await leerTasas("UYU", { desde: "2026-11-25", hasta: "2026-12-03" }, { fetchImpl });
    await leerTasas("PYG", { desde: "2026-11-25", hasta: "2026-12-03" }, { fetchImpl });
    expect(fetchImpl.mock.calls[0]![0]).toBe(
      `${URL_DE_FRANKFURTER}/v2/providers/bcu/rates?base=usd&quotes=uyu&from=2026-11-25&to=2026-12-03`
    );
    expect(fetchImpl.mock.calls[1]![0]).toBe(
      `${URL_DE_FRANKFURTER}/v2/providers/bcp/rates?base=usd&quotes=pyg&from=2026-11-25&to=2026-12-03`
    );
  });

  it("usa la URL base que se le pase (instancia propia)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuesta([]));
    await leerTasas("UYU", { desde: "2026-01-01", hasta: "2026-01-02" }, { fetchImpl, baseUrl: "https://fx.ejemplo.test/" });
    expect(String(fetchImpl.mock.calls[0]![0])).toMatch(/^https:\/\/fx\.ejemplo\.test\/v2\/providers\/bcu\/rates\?/);
  });

  it("devuelve las cotizaciones ordenadas, con su fuente", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(respuesta([fila("2026-12-01", "UYU", 40.914), fila("2026-11-30", "UYU", 40.784)]));
    const r = await leerTasas("UYU", { desde: "2026-11-30", hasta: "2026-12-01" }, { fetchImpl });
    expect(r).toEqual({
      ok: true,
      tasas: [
        { fecha: "2026-11-30", rate: 40.784, source: "bcu" },
        { fecha: "2026-12-01", rate: 40.914, source: "bcu" },
      ],
      descartadas: 0,
    });
  });

  it("descarta lo absurdo o de otra moneda, y lo cuenta", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      respuesta([
        fila("2026-12-01", "UYU", 40.914),
        fila("2026-12-02", "UYU", 0),
        fila("2026-12-03", "UYU", 4_091_400),
        fila("2026-12-04", "UYU", "40,9"),
        fila("2026-12-05", "PYG", 6352.21),
        fila("2026-12-06", "UYU", 40.9, "EUR"),
        fila("diciembre", "UYU", 40.9),
      ])
    );
    const r = await leerTasas("UYU", { desde: "2026-12-01", hasta: "2026-12-06" }, { fetchImpl });
    expect(r.ok && r.tasas.map((t) => t.fecha)).toEqual(["2026-12-01"]);
    expect(r.ok && r.descartadas).toBe(6);
  });

  it("un rango sin días hábiles es válido y vacío", async () => {
    const r = await leerTasas("PYG", { desde: "2026-12-05", hasta: "2026-12-06" }, { fetchImpl: vi.fn().mockResolvedValue(respuesta([])) });
    expect(r).toEqual({ ok: true, tasas: [], descartadas: 0 });
  });

  it("un error HTTP no lanza: devuelve un fallo con código", async () => {
    const r = await leerTasas("UYU", { desde: "2026-12-01", hasta: "2026-12-02" }, { fetchImpl: vi.fn().mockResolvedValue(respuesta({}, 503)) });
    expect(r).toMatchObject({ ok: false, code: "http" });
  });

  it("la red caída no lanza", async () => {
    const r = await leerTasas("UYU", { desde: "2026-12-01", hasta: "2026-12-02" }, { fetchImpl: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) });
    expect(r).toMatchObject({ ok: false, code: "red" });
  });

  it("una respuesta que no es una lista no lanza", async () => {
    const r = await leerTasas("UYU", { desde: "2026-12-01", hasta: "2026-12-02" }, { fetchImpl: vi.fn().mockResolvedValue(respuesta({ message: "x" })) });
    expect(r).toMatchObject({ ok: false, code: "formato" });
  });

  it("un JSON roto no lanza", async () => {
    const rota = { ok: true, status: 200, json: async () => { throw new Error("bad json"); } } as unknown as Response;
    const r = await leerTasas("UYU", { desde: "2026-12-01", hasta: "2026-12-02" }, { fetchImpl: vi.fn().mockResolvedValue(rota) });
    expect(r).toMatchObject({ ok: false, code: "formato" });
  });

  it("rechaza un rango mal formado sin llamar a la red", async () => {
    const fetchImpl = vi.fn();
    const r = await leerTasas("UYU", { desde: "ayer", hasta: "hoy" }, { fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "formato" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("no manda nada propio: solo la moneda y las fechas", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuesta([]));
    await leerTasas("UYU", { desde: "2026-12-01", hasta: "2026-12-02" }, { fetchImpl });
    const init = (fetchImpl.mock.calls[0]![1] ?? {}) as RequestInit;
    expect(init.method ?? "GET").toBe("GET");
    expect(init.body).toBeUndefined();
    expect(Object.keys((init.headers as Record<string, string>) ?? {}).map((h) => h.toLowerCase())).not.toContain("authorization");
  });
});
