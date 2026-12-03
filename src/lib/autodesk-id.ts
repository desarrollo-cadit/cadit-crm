import { z } from "zod";

/**
 * 2026-12-03 — "Id de Autodesk" de un grupo (`cohort.autodesk_id`): un texto
 * corto que quien crea o edita el grupo pega tal cual. Es opcional y NO se
 * interpreta: no tiene formato fijo, así que solo se recorta y se acota.
 */
export const AUTODESK_ID_MAX = 100;

/** Vacío o solo espacios = sin id (`null`); ausente se deja pasar. */
export const autodeskIdSchema = z
  .string()
  .trim()
  .max(AUTODESK_ID_MAX, `Máximo ${AUTODESK_ID_MAX} caracteres`)
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();
