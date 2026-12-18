import { z } from "zod";
import { apiError, parseBody, requireCapability } from "@/lib/api";
import { sessionCapabilities } from "@/lib/capabilities";
import { cobroContadoSchema } from "@/lib/cobro-moneda-schema";
import { MAX_NUMERO } from "@/lib/facturacion";
import { registrarCobroTotal } from "@/server/cobros";
import { registrarFactura } from "@/server/facturacion";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * `.strict()`: una clave que no sea `invoiceNumber` es un 422, no un campo que
 * se ignora en silencio. Quien mande `amount` acá está probando una puerta.
 * `null` o vacío = borrar (una corrección).
 */
const bodySchema = z
  .object({
    invoiceNumber: z.string().max(MAX_NUMERO, `El número de factura admite hasta ${MAX_NUMERO} caracteres`).nullable(),
    /** La empresa PROPIA que emitió la factura; obligatoria con un número (422 `emisora_requerida`). */
    issuingCompanyId: z.string().min(1).nullable().optional(),
    /** El día real en que se emitió la factura; obligatorio con un número (422 `fecha_factura_requerida`). */
    invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha de la factura tiene que ser AAAA-MM-DD").nullable().optional(),
    /**
     * 2026-12-18 — Factura CONTADO: se paga en el momento, así que al anotarla se
     * puede registrar también el cobro del saldo completo (en la moneda de la
     * venta o en otra). Pide `cobranza.registrar` además de `facturacion.editar`.
     */
    cobro: cobroContadoSchema.nullable().optional(),
  })
  .strict();

/**
 * 042 — Anotar, corregir o borrar el número de factura de una venta.
 *
 * `facturacion.editar` y NO `inscripciones.editar`: esa también cambia montos,
 * moneda y cuotas, y Administración transcribe, no cobra (026). Esta ruta no
 * llama a la edición comercial; escribe el número y quién lo anotó, y nada
 * más. Con un número, la empresa emisora es obligatoria (422 `emisora_requerida`).
 * Un número repetido en otra persona se guarda igual y vuelve como
 * `aviso` (ver `avisoDeFacturaRepetida`).
 */
export const PATCH = requireCapability(
  "facturacion.editar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, bodySchema);
    if (!body.ok) return body.response;

    const cobro = body.data.cobro ?? null;
    if (cobro) {
      // Antes de escribir nada: cobrar es otra capacidad y necesita una factura.
      if (!sessionCapabilities(session).includes("cobranza.registrar")) {
        return apiError(403, "sin_permiso_de_cobro", "Registrar el cobro lo puede hacer quien tiene «Registrar cobranza».");
      }
      if (!body.data.invoiceNumber?.trim()) {
        return apiError(422, "cobro_sin_factura", "El cobro de contado se registra junto con el número de factura.");
      }
    }

    /*
      El cobro va PRIMERO: sus rechazos (sin monto, cotización inválida…) ocurren
      antes de escribir nada y vuelven con su mensaje, sin tocar la factura. Si
      después la factura se rechaza, se LANZA para que la transacción del pedido
      revierta también el cobro (devolver una Response no revierte).
    */
    let cobrado: Awaited<ReturnType<typeof registrarCobroTotal>> | null = null;
    let avisoDeCobro: string | null = null;
    if (cobro) {
      cobrado = await registrarCobroTotal(session.organizationId, id, {
        ...cobro,
        foreign: cobro.foreign ? { ...cobro.foreign, fxRateDate: cobro.foreign.fxRateDate ?? null } : null,
        recordedBy: session.userId,
      });
      if (!cobrado.ok && cobrado.code === "ya_cobrada") {
        // Ya estaba cobrada: la factura se anota igual y se dice.
        avisoDeCobro = cobrado.message;
        cobrado = null;
      } else if (!cobrado.ok) {
        return apiError(cobrado.status, cobrado.code, cobrado.message);
      }
    }

    const r = await registrarFactura(
      session.organizationId,
      id,
      body.data.invoiceNumber,
      session.userId,
      body.data.issuingCompanyId,
      body.data.invoiceDate
    );
    if (!r.ok) {
      if (cobrado?.ok) throw new Error(`factura de contado: la factura se rechazó (${r.code}) y se revierte el cobro`);
      return apiError(r.status, r.code, r.message);
    }
    return Response.json({
      factura: r.factura,
      aviso: r.aviso,
      cobro: cobrado?.ok ? cobrado.data : null,
      avisoDeCobro,
    });
  }
);
