import { describe, expect, it } from "vitest";
import { AUTODESK_ID_MAX, autodeskIdSchema } from "@/lib/autodesk-id";

/**
 * 2026-12-03 — "Id de Autodesk" del grupo: un texto corto que quien crea o
 * edita el grupo pega tal cual. Es opcional; vacío = sin id.
 */
describe("autodeskIdSchema", () => {
  it("acepta un texto corto y le quita los espacios de los bordes", () => {
    expect(autodeskIdSchema.parse("  ABC-123_x  ")).toBe("ABC-123_x");
  });

  it("vacío o solo espacios queda en null (sin id)", () => {
    expect(autodeskIdSchema.parse("")).toBeNull();
    expect(autodeskIdSchema.parse("   ")).toBeNull();
  });

  it("null y ausente se aceptan", () => {
    expect(autodeskIdSchema.parse(null)).toBeNull();
    expect(autodeskIdSchema.parse(undefined)).toBeUndefined();
  });

  it("rechaza un texto más largo que el máximo", () => {
    expect(autodeskIdSchema.safeParse("x".repeat(AUTODESK_ID_MAX + 1)).success).toBe(false);
    expect(autodeskIdSchema.safeParse("x".repeat(AUTODESK_ID_MAX)).success).toBe(true);
  });
});
