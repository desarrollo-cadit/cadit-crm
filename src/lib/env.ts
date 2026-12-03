import { z } from "zod";

/**
 * Validación central del entorno.
 *
 * Lazy + memoizada: se evalúa en el primer uso en runtime, nunca al importar.
 * Durante `next build` no hay secretos (la imagen se construye sin ellos), así
 * que en esa fase se aceptan placeholders — los valores reales llegan al boot.
 */

const envSchema = z.object({
  APP_BASE_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(16),
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, {
      message:
        "ENCRYPTION_KEY debe ser 32 bytes en base64 (genera con: openssl rand -base64 32)",
    }),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(8),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_API_VERSION: z.string().default("v25.0"),
  META_GRAPH_BASE_URL: z.string().url().default("https://graph.facebook.com"),
  OPENROUTER_API_TOKEN: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api"),
  OPENROUTER_MODEL: z.string().optional(),
  OPENROUTER_JUDGE_MODEL: z.string().optional(),
  ALLOW_SIGNUP: z.string().optional(),
  AGENT_COALESCE_MS: z.coerce.number().int().min(0).default(6000),
  WA_MOCK_ENABLED: z.string().optional(),
  // API key de un cerebro externo que conduzca la conversación por /api/bot/*.
  // Sin ella, toda esa superficie responde 401.
  BOT_API_KEY: z.string().optional(),
  // 008: volumen local de adjuntos (constitución II: sin S3/R2).
  MEDIA_DIR: z.string().default("./.dev-media"),
  /**
   * 007 — Orígenes autorizados a llamar `/api/public/*` desde el NAVEGADOR,
   * separados por coma (ej. "https://cadit.com.uy,https://www.cadit.com.uy").
   * `*` (default) permite cualquiera: esos endpoints ya son públicos y sin
   * auth, así que restringirlos no agrega seguridad real —un bot con curl
   * ni pasa por CORS—, solo evita que otro sitio los use desde su front.
   */
  PUBLIC_CORS_ORIGINS: z.string().default("*"),
  /**
   * 007 — Microsoft Graph para el correo transaccional a alumnos
   * (constitución 1.3.0, principio II). Sin estas cuatro, la app arranca
   * igual y las acciones de correo responden "no configurado" en vez de
   * romperse. El buzón `M365_SENDER` debe estar acotado por
   * ApplicationAccessPolicy en Exchange Online (ver src/lib/m365/client.ts).
   */
  M365_TENANT_ID: z.string().optional(),
  M365_CLIENT_ID: z.string().optional(),
  M365_CLIENT_SECRET: z.string().optional(),
  M365_SENDER: z.string().email().optional(),
  /** Copia oculta de cada correo enviado, para registro del equipo. */
  M365_BCC: z.string().email().optional(),
  /**
   * 029 — Bases de Entra ID y de Graph. Vacías en producción (se usan
   * https://login.microsoftonline.com y https://graph.microsoft.com/v1.0); en
   * local apuntan al m365-mock para probar el correo sin un tenant real.
   */
  M365_GRAPH_BASE_URL: z.string().url().optional(),
  M365_LOGIN_BASE_URL: z.string().url().optional(),
  /**
   * 2026-10-05 — Pausa entre dos correos de un envío masivo por cohorte.
   * Exchange Online limita un buzón a unos 30 mensajes por minuto: 2 s deja
   * margen. 0 solo en pruebas.
   */
  BULK_SEND_PAUSE_MS: z.coerce.number().int().min(0).default(2000),
  /**
   * 045 — Pausa entre dos correos de una campaña de marketing. Mismo límite de
   * Exchange (~30 por minuto por buzón): 2000 ≈ 30 correos/min. 0 solo en
   * pruebas.
   */
  MARKETING_SEND_PAUSE_MS: z.coerce.number().int().min(0).default(2000),
  /**
   * 045 — Segundos entre pasadas que retoman campañas `enviando` con el lease
   * vencido o la pausa por límite cumplida. 0 = solo al arrancar.
   */
  MARKETING_TICK_SEC: z.coerce.number().int().min(0).default(60),
  /**
   * 030 — Zoom (constitución 1.6.0). Bases de la API y del OAuth: vacías en
   * producción (se usan https://api.zoom.us/v2 y https://zoom.us); en local
   * apuntan al zoom-mock. Las CREDENCIALES no van acá: se cargan cifradas
   * desde Configuración › Zoom, una conexión por cuenta.
   */
  ZOOM_API_BASE_URL: z.string().url().optional(),
  ZOOM_OAUTH_BASE_URL: z.string().url().optional(),
  /**
   * Minutos entre sincronizaciones periódicas; 0 la apaga (solo botón).
   * Default 0: se enciende a propósito (p. ej. 60) recién después de verificar
   * la cuenta real con el botón (030, T103). Un deploy no la prende solo.
   */
  ZOOM_SYNC_INTERVAL_MIN: z.coerce.number().int().min(0).default(0),
  /**
   * 2026-12-03 (constitución 1.11.0) — Cotizaciones oficiales (BCU para UYU, BCP
   * para PYG) para el objetivo de facturación en USD, por Frankfurter. Sin
   * clave ni cuenta, así que a diferencia de Zoom viene ENCENDIDA: cada 12 h
   * (720) trae lo nuevo y lo guarda. 0 la apaga (queda el botón de Configuración).
   */
  FX_SYNC_INTERVAL_MIN: z.coerce.number().int().min(0).default(720),
  /** Una instancia propia de Frankfurter (autoalojada) en vez de la pública. */
  FX_API_BASE_URL: z.string().url().optional(),
  /**
   * 033 (FR-020) — Minutos entre pasadas del recordatorio de talleres por
   * WhatsApp (el día anterior, a los confirmados); 0 lo apaga. Default 0: se
   * enciende a propósito (p. ej. 15) cuando las plantillas están aprobadas.
   */
  WORKSHOP_REMINDER_INTERVAL_MIN: z.coerce.number().int().min(0).default(0),
  /**
   * 039 — Minutos entre pasadas de los avisos internos por correo (facturación
   * pendiente a Administración 7 y 2 días antes del inicio de una cohorte
   * confirmada, y el reintento del aviso a Soporte); 0 la apaga. Default 0:
   * se enciende a propósito (p. ej. 60) con M365 y las áreas configuradas.
   */
  STAFF_NOTICES_INTERVAL_MIN: z.coerce.number().int().min(0).default(0),
  /**
   * 0084 — Minutos entre pasadas del recordatorio por CORREO a los alumnos que
   * no entregaron una evaluación cuyo plazo vigente está cerca; 0 lo apaga.
   * Default 0: se enciende a propósito (p. ej. 60) con M365 configurado.
   */
  ASSESSMENT_REMINDER_INTERVAL_MIN: z.coerce.number().int().min(0).default(0),
  /** 0084 — Cuántos días antes del plazo vigente se recuerda. Default 2. */
  ASSESSMENT_REMINDER_DAYS: z.coerce.number().int().min(1).max(30).default(2),
  /**
   * Push — Minutos entre pasadas del aviso "clase por empezar" a los alumnos
   * con avisos activados; 0 lo apaga (default). Requiere claves VAPID. Ej.: 5.
   */
  PUSH_CLASS_REMINDER_INTERVAL_MIN: z.coerce.number().int().min(0).default(0),
  /** Push — Cuántos minutos antes del inicio se avisa de la clase. Default 60. */
  PUSH_CLASS_REMINDER_LEAD_MIN: z.coerce.number().int().min(5).max(720).default(60),
  /**
   * 033 (FR-019) — Confirmación por WhatsApp al anotarse a un taller. Apagada
   * salvo `true` (decisión del dueño, 2026-10-15: por ahora sin WhatsApp).
   */
  WORKSHOP_CONFIRMATION_ENABLED: z.string().optional(),
  /** Días hacia atrás de la primera corrida de una conexión. */
  ZOOM_SYNC_BACKFILL_DAYS: z.coerce.number().int().min(1).default(90),
  /** Días que cada corrida vuelve a mirar hacia atrás (grabaciones tardías). */
  ZOOM_SYNC_OVERLAP_DAYS: z.coerce.number().int().min(0).default(3),
  /**
   * Días hacia atrás que vuelve a listar la verificación diaria para detectar
   * grabaciones borradas de Zoom. Tope 180: más atrás Zoom puede no devolver
   * grabaciones que sí existen, y eso se leería como borrado.
   */
  ZOOM_VERIFY_DAYS: z.coerce.number().int().min(7).max(180).default(180),
  /** Días que una grabación faltante se conserva antes de borrarla del CRM. */
  ZOOM_MISSING_PURGE_DAYS: z.coerce.number().int().min(1).default(30),
  /**
   * 2026-10-27 — Grabaciones más cortas que esto (minutos) no se guardan: una
   * clase real nunca dura 15 minutos (pruebas, arranques por error). 0 apaga
   * el filtro. Sin duración conocida se guarda igual.
   */
  ZOOM_MIN_RECORDING_MIN: z.coerce.number().int().min(0).default(15),
  /** Tolerancia de adjudicación: minutos antes del inicio de la clase. */
  ZOOM_MATCH_BEFORE_MIN: z.coerce.number().int().min(0).default(30),
  /** Fin supuesto de una clase sin `end_time`, en minutos desde el inicio. */
  ZOOM_MATCH_AFTER_FALLBACK_MIN: z.coerce.number().int().min(0).default(180),
  /**
   * Constitución 1.9.0 — Minutos entre pasadas de "traer de Zoom" la
   * asistencia sugerida (reporte de participantes de clases ya terminadas,
   * incluidas las pasadas sin asistencia); 0 la apaga (default: el botón
   * sigue andando). Requiere los permisos de reportes en la app de Zoom.
   */
  ZOOM_ATTENDANCE_INTERVAL_MIN: z.coerce.number().int().min(0).default(0),
  /** Minutos después del fin de la clase antes del primer intento. */
  ZOOM_ATTENDANCE_DELAY_MIN: z.coerce.number().int().min(0).default(30),
  /** Días que se guardan los tramos crudos de Zoom (después se borran). */
  ZOOM_ATTENDANCE_RAW_DAYS: z.coerce.number().int().min(1).max(365).default(180),
  /** Clases por pasada de la periódica (los reportes de Zoom son HEAVY). */
  ZOOM_ATTENDANCE_BATCH: z.coerce.number().int().min(1).max(200).default(20),
  /** Pausa entre clases dentro de una pasada (ms); 0 solo en pruebas. */
  ZOOM_ATTENDANCE_PAUSE_MS: z.coerce.number().int().min(0).default(1000),
  /** 007 — Envíos del formulario público permitidos por IP y ventana. */
  PUBLIC_FORM_RATE_LIMIT: z.coerce.number().int().min(1).default(5),
  PUBLIC_FORM_RATE_WINDOW_MS: z.coerce.number().int().min(1000).default(600_000),
  NODE_ENV: z.string().default("development"),
});

export type Env = z.infer<typeof envSchema>;

const BUILD_PLACEHOLDERS: Record<string, string> = {
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://build:build@localhost:5432/build",
  BETTER_AUTH_SECRET: "placeholder-build-secret",
  ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  META_WEBHOOK_VERIFY_TOKEN: "placeholder-verify-token",
};

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  // Los strings vacíos cuentan como ausentes: los compose/paneles suelen
  // inyectar VAR="" para opcionales y eso debe activar los defaults.
  const source = isBuild
    ? { ...BUILD_PLACEHOLDERS, ...stripEmpty(process.env) }
    : stripEmpty(process.env);
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("\n  ");
    throw new Error(
      `Variables de entorno inválidas o faltantes:\n  ${missing}\n` +
        "Revisá .env.example para la guía de cada variable."
    );
  }
  cached = parsed.data;
  return cached;
}

function stripEmpty(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

/** true si el entorno de pruebas interno (mocks) está habilitado y NO es producción. */
export function isMockEnabled(): boolean {
  return (
    process.env.WA_MOCK_ENABLED === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

/** true si hay proveedor de IA configurado (token presente y no vacío). */
export function isAiConfigured(): boolean {
  const token = process.env.OPENROUTER_API_TOKEN;
  return typeof token === "string" && token.trim().length > 0;
}
