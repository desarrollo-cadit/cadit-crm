import { apiError, requireCapability } from "@/lib/api";
import { readPromotionImage, removePromotionImage, savePromotionImage } from "@/server/promotions";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Sube la imagen del popup (multipart, campo `file`; jpeg/png/webp, máx. 5 MB). */
export const PUT = requireCapability(
  "academico.editar",
  async (session, req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const form = await req.formData().catch(() => null);
    if (!form) return apiError(400, "invalid", "Se esperaba multipart/form-data");
    const file = form.get("file");
    if (!(file instanceof File)) {
      return apiError(422, "invalid_body", "Falta el archivo (campo `file`)");
    }
    const data = Buffer.from(await file.arrayBuffer());
    const result = await savePromotionImage(session.organizationId, id, {
      mimeType: file.type || "application/octet-stream",
      sizeBytes: data.byteLength,
      data,
    });
    if (!result.ok) return apiError(result.status, result.code, result.message);
    return Response.json({ imageVersion: result.imageVersion });
  }
);

/** La imagen para la vista previa de Configuración. */
export const GET = requireCapability(
  "academico.ver",
  async (session, _req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const image = await readPromotionImage(session.organizationId, id);
    if (!image) return apiError(404, "not_found", "Esta promoción no tiene imagen");
    return new Response(new Uint8Array(image.data), {
      headers: {
        "content-type": image.mimeType,
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
      },
    });
  }
);

export const DELETE = requireCapability(
  "academico.editar",
  async (session, _req: Request, ctx: Params) => {
    const { id } = await ctx.params;
    const result = await removePromotionImage(session.organizationId, id);
    if (!result.ok) return apiError(result.status, result.code, result.message);
    return Response.json({ ok: true });
  }
);
