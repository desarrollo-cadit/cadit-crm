import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 2026-12-29 — El cache de 30 s de `tiposDeLaOrganizacion`. */
const historiales = vi.fn();
vi.mock("@/server/recorrido-comercial", () => ({
  historialesDeLaOrganizacion: (...a: unknown[]) => historiales(...a),
}));

import { reiniciarCacheDeTipos, tiposDeLaOrganizacion } from "@/server/contact-types";

beforeEach(() => {
  vi.useFakeTimers();
  reiniciarCacheDeTipos();
  historiales.mockReset();
  historiales.mockResolvedValue(new Map());
});
afterEach(() => vi.useRealTimers());

describe("tiposDeLaOrganizacion — cache", () => {
  it("dentro de los 30 s lee una sola vez, aunque los pedidos sean simultáneos", async () => {
    await Promise.all([tiposDeLaOrganizacion("org_1"), tiposDeLaOrganizacion("org_1")]);
    await tiposDeLaOrganizacion("org_1");
    expect(historiales).toHaveBeenCalledTimes(1);
  });

  it("pasado el TTL vuelve a leer", async () => {
    await tiposDeLaOrganizacion("org_1");
    vi.advanceTimersByTime(30_001);
    await tiposDeLaOrganizacion("org_1");
    expect(historiales).toHaveBeenCalledTimes(2);
  });

  it("dos organizaciones no comparten resultado", async () => {
    await tiposDeLaOrganizacion("org_1");
    await tiposDeLaOrganizacion("org_2");
    expect(historiales).toHaveBeenCalledTimes(2);
    expect(historiales.mock.calls.map((c) => c[0])).toEqual(["org_1", "org_2"]);
  });

  it("una lectura fallida no se guarda: el siguiente pedido reintenta", async () => {
    historiales.mockRejectedValueOnce(new Error("db caída"));
    await expect(tiposDeLaOrganizacion("org_1")).rejects.toThrow("db caída");
    await tiposDeLaOrganizacion("org_1");
    expect(historiales).toHaveBeenCalledTimes(2);
  });
});
