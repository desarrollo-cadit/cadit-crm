import { describe, expect, it } from "vitest";
import { ordenarNotasDeFila, promesaVencida, type NotaDeFila } from "@/lib/facturacion";

const nota = (extra: Partial<NotaDeFila>): NotaDeFila => ({
  body: "x",
  dueDate: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  authorName: null,
  cumplida: false,
  vencida: false,
  ...extra,
});

describe("promesaVencida", () => {
  const hoy = "2026-12-29";
  it("ayer sin cumplir: vencida", () => expect(promesaVencida("2026-12-28", false, hoy)).toBe(true));
  it("hoy sin cumplir: vencida (el día ya llegó)", () => expect(promesaVencida("2026-12-29", false, hoy)).toBe(true));
  it("mañana: todavía no", () => expect(promesaVencida("2026-12-30", false, hoy)).toBe(false));
  it("cumplida: nunca vencida", () => expect(promesaVencida("2026-12-01", true, hoy)).toBe(false));
  it("sin fecha: nunca vencida", () => expect(promesaVencida(null, false, hoy)).toBe(false));
});

describe("ordenarNotasDeFila", () => {
  it("las promesas pendientes van primero, la más próxima arriba", () => {
    const lejos = nota({ body: "lejos", dueDate: "2027-01-20" });
    const cerca = nota({ body: "cerca", dueDate: "2027-01-05" });
    const sinFecha = nota({ body: "sin fecha", createdAt: "2026-12-20T10:00:00.000Z" });
    expect(ordenarNotasDeFila([sinFecha, lejos, cerca]).map((n) => n.body)).toEqual(["cerca", "lejos", "sin fecha"]);
  });

  it("una promesa cumplida cuenta como el resto: va después de las pendientes", () => {
    const cumplida = nota({ body: "cumplida", dueDate: "2026-12-01", cumplida: true });
    const pendiente = nota({ body: "pendiente", dueDate: "2027-02-01" });
    expect(ordenarNotasDeFila([cumplida, pendiente]).map((n) => n.body)).toEqual(["pendiente", "cumplida"]);
  });

  it("el resto va de la más nueva a la más vieja, y el empate se mantiene", () => {
    const vieja = nota({ body: "vieja", createdAt: "2026-11-01T10:00:00.000Z" });
    const nueva = nota({ body: "nueva", createdAt: "2026-12-10T10:00:00.000Z" });
    const igual1 = nota({ body: "a", createdAt: "2026-12-15T10:00:00.000Z" });
    const igual2 = nota({ body: "b", createdAt: "2026-12-15T10:00:00.000Z" });
    expect(ordenarNotasDeFila([vieja, igual1, igual2, nueva]).map((n) => n.body)).toEqual(["a", "b", "nueva", "vieja"]);
  });

  it("dos promesas el mismo día: gana la más nueva y no muta la entrada", () => {
    const a = nota({ body: "a", dueDate: "2027-01-05", createdAt: "2026-12-01T10:00:00.000Z" });
    const b = nota({ body: "b", dueDate: "2027-01-05", createdAt: "2026-12-02T10:00:00.000Z" });
    const entrada = [a, b];
    expect(ordenarNotasDeFila(entrada).map((n) => n.body)).toEqual(["b", "a"]);
    expect(entrada.map((n) => n.body)).toEqual(["a", "b"]);
  });
});
