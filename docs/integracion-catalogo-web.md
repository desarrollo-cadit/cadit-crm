# Integrar el catálogo de cursos en el sitio comercial

Guía para quien construya el sitio web público (humano o agente de IA). Explica
cómo consumir el catálogo del CRM para armar **la página de listado de cursos** y
**la página de detalle de un curso con sus cohortes**.

El CRM es la única fuente de verdad del catálogo. El sitio no guarda copias del
contenido: lo pide por HTTP y lo renderiza. Si alguien corrige el temario en el
CRM, el sitio lo refleja sin tocar código.

---

## 1. Los endpoints

Ambos son **públicos**: no llevan cookie, ni API key, ni header de
autenticación. Responden igual con sesión o sin ella. Son los únicos endpoints
del CRM pensados para consumo externo.

`<BASE>` es la URL donde está desplegado el CRM (la misma de `APP_BASE_URL`).

| Endpoint | Para qué |
|---|---|
| `GET <BASE>/api/public/courses` | Listado del catálogo + categorías |
| `GET <BASE>/api/public/courses/:idOrSlug` | Un curso con su ficha completa, temario y cohortes |
| `GET <BASE>/api/public/promotions/active` | La promoción vigente para el popup de la web (ver sección 10) |

Los dos devuelven `Cache-Control: public, max-age=60`.

### 1.1 Listado — `GET /api/public/courses`

Query param opcional:

| Param | Qué hace |
|---|---|
| `categoria` | Filtra por el **slug** de la categoría. Un slug que no existe devuelve catálogo vacío, no un 404. |

Respuesta real:

```jsonc
{
  "courses": [
    {
      "id": "crs_njmypn7zabiotb76qp4i",
      "slug": "ia-automation",              // usalo para la URL: /cursos/ia-automation
      "name": "IA Automation",
      "tagline": "Automatizá tu negocio con agentes de IA",
      "imageUrl": "https://.../portada-ia.jpg",
      "category": {
        "id": "cat_vq9gzsx66rw2wb0cs3wq",
        "name": "Inteligencia Artificial",
        "slug": "inteligencia-artificial"
      },
      "level": "inicial",                    // inicial | intermedio | avanzado | null
      "modality": "en_vivo",                 // en_vivo | asincronico | presencial | null
      "classCount": 15,                      // cantidad de clases (entero) | null
      "hoursPerClass": 2.5,                  // horas por clase, con decimales | null
      "totalHours": 37.5,                    // duración total en horas, con decimales | null
      "durationWeeks": 12,                   // DEPRECADO: ver más abajo
      "hoursPerWeek": 4,                     // DEPRECADO: ver más abajo
      "price": {                             // ver sección 10; null si el curso no tiene precio cargado
        "list": 12000,                       // precio de lista, en unidades MAYORES (no centésimos)
        "final": 8400,                       // lo que se paga HOY (= list si no hay promoción)
        "currency": "UYU",                   // UYU | PYG | USD
        "discountPct": 30,                   // null sin promoción
        "promoName": "Cyber Uruguay",        // null sin promoción
        "promoEndsAt": "2026-12-14"          // último día en que vale (inclusive); null sin promoción
      },
      "nextCohorts": [                       // ver sección 4
        {
          "id": "coh_1asacyuvben71bhoisz8",
          "startDate": "2026-09-15T00:00:00.000Z",
          "daysOfWeek": [2, 4],
          "startTime": "18:30",
          "endTime": "21:00",
          "timeZone": "America/Montevideo",
          "teacher": null
        }
      ]
    }
  ],
  "categories": [
    { "id": "cat_...", "name": "Inteligencia Artificial", "slug": "inteligencia-artificial" }
  ]
}
```

`categories` viene en la misma respuesta **a propósito**: es para dibujar el
filtro del catálogo sin hacer una segunda llamada. Trae todas las categorías de
la organización, no solo las de los cursos listados.

### 1.2 Detalle — `GET /api/public/courses/:idOrSlug`

El segmento acepta el **slug** (`/api/public/courses/ia-automation`) o el id
interno. Usá siempre el slug en las URLs públicas; el id sigue funcionando para
no romper enlaces viejos.

Respuesta real (trae todo lo del listado, más lo de abajo):

```jsonc
{
  "course": {
    // ... todos los campos del listado ...
    "description": "Un curso práctico para construir automatizaciones reales con IA.",
    "learningObjectives": [
      "Construir agentes",
      "Conectar APIs",
      "Medir resultados"
    ],
    "targetAudience": "Emprendedores sin experiencia previa en programación.",
    "syllabusUrl": "https://.../temario-ia.pdf",
    "modules": [
      { "title": "Fundamentos de IA", "topics": ["Qué es un LLM", "Prompting"] },
      { "title": "Automatización",    "topics": ["Webhooks", "Integraciones"] },
      { "title": "Proyecto final",    "topics": ["Armado", "Presentación"] }
    ]
  }
}
```

Errores:

| Status | `error.code` | Cuándo |
|---|---|---|
| 404 | `not_found` | El slug/id no corresponde a ningún curso |
| 422 | `invalid_query` | `categoria` presente pero vacío |

---

## 2. Qué significa cada campo

| Campo | Uso sugerido en el sitio |
|---|---|
| `slug` | La URL pública del curso. **Nunca muestres `id` en una URL.** |
| `name` | Título del curso |
| `tagline` | Frase corta para la tarjeta del catálogo y el hero |
| `description` | Cuerpo largo de la página (solo en el detalle) |
| `imageUrl` | Portada de la tarjeta y del hero |
| `category` | Chip/etiqueta + filtro del catálogo |
| `level` | Badge "Nivel: Inicial" |
| `modality` | Badge "En vivo" / "Asincrónico" / "Presencial" |
| `totalHours` | "37,5 horas" — la duración del curso; es lo que dice el certificado |
| `classCount` + `hoursPerClass` | "15 clases de 2,5 h" |
| `durationWeeks` + `hoursPerWeek` | **DEPRECADOS.** Ver la nota de abajo |
| `price` | Precio y descuento de la tarjeta (ver sección 10). `null` = sin precio cargado |

**Duración: `totalHours`, `classCount`, `hoursPerClass` (desde 2026-10-26).**
El CRM pasó de "semanas × horas por semana" a cantidad de clases, horas por
clase y duración total. Los tres pueden venir `null` y son **números en horas
con decimales** (`2.5` = dos horas y media; no son plata ni centésimos).
`totalHours` se carga aparte y puede no ser exactamente `classCount ×
hoursPerClass` (un examen, una última clase más corta): para mostrar la
duración usá `totalHours`, no la multiplicación. Con coma decimal en pantalla:
`totalHours.toLocaleString("es-UY")`.

`durationWeeks` y `hoursPerWeek` siguen viniendo **solo por compatibilidad**:
son los valores que quedaron guardados antes del cambio, el CRM ya no los
edita y se van a quitar de la respuesta cuando el sitio deje de leerlos.
Migrá el sitio a `totalHours`.
| `learningObjectives` | Sección "Qué vas a aprender" (lista de bullets) |
| `targetAudience` | Sección "A quién está dirigido" |
| `modules` | Temario, ideal como acordeón: `title` es el módulo, `topics` sus temas |
| `syllabusUrl` | Botón "Descargar temario (PDF)" |
| `nextCohorts` | Fechas de inicio disponibles (ver sección 4) |

**Valores de `level` y `modality`:** vienen como identificadores en snake_case
(`en_vivo`), no como texto para mostrar. Traducilos en el sitio:

```ts
const NIVEL = { inicial: "Inicial", intermedio: "Intermedio", avanzado: "Avanzado" };
const MODALIDAD = { en_vivo: "En vivo", asincronico: "Asincrónico", presencial: "Presencial" };
```

---

## 3. Regla de oro: casi todo puede venir `null`

Todos los campos de la ficha comercial son **opcionales** en el CRM. Un curso
cargado a medias es normal, no un error. Este es el caso real de otro curso del
mismo catálogo:

```jsonc
{
  "id": "crs_7a5x00ey34htsem1aitv",
  "slug": "civil-3d",
  "name": "Civil 3D",
  "tagline": null,
  "imageUrl": null,
  "category": null,
  "level": null,
  "modality": null,
  "classCount": null,
  "hoursPerClass": null,
  "totalHours": null,
  "durationWeeks": null,
  "hoursPerWeek": null,
  "nextCohorts": []
}
```

Sólo `id`, `slug` y `name` están garantizados. `learningObjectives` y `modules`
siempre son arrays (vacíos si no se cargaron), nunca `null`.

**Qué implica para el sitio:**

- No asumas que hay imagen: prevé un placeholder o una tarjeta sin foto.
- Ocultá las secciones vacías en vez de renderizar títulos huérfanos ("Qué vas a
  aprender" seguido de nada).
- `category: null` significa "sin categoría", no un objeto a medias. No leas
  `category.name` sin chequear.
- Una fila de badges (nivel, modalidad, duración) puede quedar completamente
  vacía. Que el layout lo tolere.

---

## 4. Cohortes: lo que hay y lo que no

`nextCohorts` es el listado de **próximas fechas de inicio**, ordenadas de la más
cercana a la más lejana:

```jsonc
"nextCohorts": [
  {
    "id": "coh_1asacyuvben71bhoisz8",
    "startDate": "2026-09-15T00:00:00.000Z", // día de calendario (leer en UTC)
    "daysOfWeek": [2, 4],                    // ISO: 1 = lunes … 7 = domingo | []
    "startTime": "18:30",                    // "HH:MM" en timeZone | null
    "endTime": "21:00",                      // "HH:MM" en timeZone | null
    "timeZone": "America/Montevideo",        // zona IANA de la academia
    "teacher": { "name": "…", "title": "Arquitecta", "photoUrl": "/api/teachers/…/photo" }
  }
]
```

Tres cosas importantes:

**1. Sólo incluye cohortes que todavía no empezaron** (`start_date > ahora`). Una
cohorte en curso o finalizada no aparece. Esto es intencional: el sitio ofrece
fechas a las que alguien todavía se puede anotar.

**2. Un array vacío es un estado normal y frecuente.** Significa "este curso no
tiene fechas abiertas ahora mismo", no que el curso no exista. Manejalo con un
mensaje del estilo *"Próximamente nuevas fechas — dejanos tus datos"* y un
formulario de contacto, en vez de esconder el curso.

**3. Cada cohorte trae inicio, días, horario y profesor** (2026-10-27):
`daysOfWeek`, `startTime`, `endTime` y `timeZone`, además de `teacher` (nombre,
título y foto). Siguen sin salir la fecha de fin, cupo, precio, aula, el correo o
la tarifa del profesor y cualquier dato de alumnos: el contrato público los
excluye a propósito.
Un dato que el grupo todavía no tiene cargado llega como `null` (o `[]` para los
días): mostrá lo que haya y no inventes el resto.

> **Si necesitás mostrar más por cohorte** (por ejemplo el precio), hay que
> ampliar el endpoint público del CRM y decidir antes qué es seguro publicar.
> Pedilo como cambio en el CRM; **no** intentes sacarlo de otra ruta: el resto de
> la API exige autenticación y no es para el sitio público.

**Fecha de inicio (`startDate`).** Es un DÍA de calendario guardado a medianoche
UTC. Formateala **en UTC**: en la zona de Montevideo (UTC-3) esa medianoche es
las 21:00 del día anterior, y la cohorte del 15 de septiembre diría "14".

```ts
new Intl.DateTimeFormat("es-UY", {
  day: "2-digit", month: "long", year: "numeric", timeZone: "UTC",
}).format(new Date(cohorte.startDate));
```

**Días y horario.** `daysOfWeek` usa la numeración ISO 8601 (1 = lunes … 7 =
domingo), **no** la de `Date.getDay()` (0 = domingo). `startTime`/`endTime` son
la hora local de la academia en `timeZone`; mostralos tal cual ("18:30 a 21:00",
hora de Uruguay) o convertilos a la zona del visitante si querés, pero siempre
partiendo de `timeZone`, nunca de la zona del navegador.

```ts
const DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const dias = cohorte.daysOfWeek.map((d) => DIAS[d - 1]).join(" y "); // "martes y jueves"
const horario =
  cohorte.startTime && cohorte.endTime ? `de ${cohorte.startTime} a ${cohorte.endTime}` : "";
```

**Especializaciones.** Las clases las dictan sus módulos, así que la cohorte de una
especialización puede llegar sin días ni horario (`[]` / `null`) aunque sus
módulos los tengan. Manejalo igual que cualquier dato faltante.

---

## 5. Armar la página de listado

1. `GET /api/public/courses` (o con `?categoria=<slug>` si hay filtro activo).
2. Renderizá `categories` como filtro. El estado "Todos" simplemente omite el
   parámetro.
3. Por cada curso, una tarjeta con: `imageUrl`, `name`, `tagline`, chip de
   `category`, badges de `level`/`modality`/duración, y la fecha de inicio más
   próxima (`nextCohorts[0]`) si existe.
4. La tarjeta enlaza a `/cursos/{slug}`.

El filtro por categoría conviene resolverlo del lado del servidor (pasando
`?categoria=`) para que la URL sea compartible e indexable.

---

## 6. Armar la página de detalle

Ruta sugerida: `/cursos/[slug]`.

1. `GET /api/public/courses/{slug}`.
2. Si responde 404, devolvé un 404 real del sitio (no una página vacía con 200).
3. Estructura sugerida, saltando cada bloque que venga vacío:

| Bloque | De dónde sale |
|---|---|
| Hero | `imageUrl`, `name`, `tagline`, badges de `category`/`level`/`modality`/duración |
| Fechas de inicio | `nextCohorts` — o el mensaje de "próximamente" si está vacío |
| Sobre el curso | `description` |
| Qué vas a aprender | `learningObjectives` |
| A quién está dirigido | `targetAudience` |
| Temario | `modules` (acordeón: `title` + lista de `topics`) |
| Descargar temario | botón a `syllabusUrl` |
| CTA de inscripción | tu formulario / WhatsApp, pasando el `id` de la cohorte elegida |

**SEO:** usá `name` + `tagline` para el `<title>` y la meta description, e
`imageUrl` para `og:image`. El slug ya es amigable, no lo transformes.

---

## 7. Tipos TypeScript

Copiá esto en el sitio. Refleja el contrato actual:

```ts
export type Categoria = { id: string; name: string; slug: string };

export type Profesor = { name: string; title: string | null; photoUrl: string | null };

export type Cohorte = {
  id: string;
  /** Día de calendario, ISO 8601 a medianoche UTC (formatear en UTC). Sólo cohortes que aún no empezaron. */
  startDate: string;
  /** ISO 8601: 1 = lunes … 7 = domingo, ordenados. Vacío si no se cargaron. */
  daysOfWeek: number[];
  /** "HH:MM" en timeZone; null si no se cargó. */
  startTime: string | null;
  endTime: string | null;
  /** Zona IANA de la academia, p. ej. "America/Montevideo". */
  timeZone: string;
  teacher: Profesor | null;
};

export type CursoListado = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  imageUrl: string | null;
  category: Categoria | null;
  level: "inicial" | "intermedio" | "avanzado" | null;
  modality: "en_vivo" | "asincronico" | "presencial" | null;
  /** Cantidad de clases. */
  classCount: number | null;
  /** Horas por clase, con decimales (2.5 = dos horas y media). */
  hoursPerClass: number | null;
  /** Duración total en horas, con decimales. Es la que se muestra. */
  totalHours: number | null;
  /** @deprecated Usá `totalHours`. Valor viejo, solo lectura; se va a quitar. */
  durationWeeks: number | null;
  /** @deprecated Usá `totalHours`. Valor viejo, solo lectura; se va a quitar. */
  hoursPerWeek: number | null;
  /** Precio con la promoción vigente, en unidades MAYORES. null = el curso no tiene precio cargado. */
  price: Precio | null;
  nextCohorts: Cohorte[];
};

export type Precio = {
  /** Precio de lista (unidades mayores: 12000 = $ 12.000, 5245.32 = $ 5.245,32). */
  list: number;
  /** Lo que se paga HOY. Igual a `list` si no hay promoción vigente. */
  final: number;
  currency: "UYU" | "PYG" | "USD";
  /** Porcentaje que se ahorra; null sin promoción. */
  discountPct: number | null;
  promoName: string | null;
  /** ÚLTIMO día en que vale (AAAA-MM-DD, inclusive, hora de la academia); null sin promoción. */
  promoEndsAt: string | null;
};

export type PromocionActiva = {
  id: string;
  name: string;
  /** Título del popup (si no se cargó, el nombre). */
  title: string;
  /** URL ABSOLUTA de la imagen de la agencia. */
  imageUrl: string;
  ctaUrl: string | null;
  ctaLabel: string | null;
  startsOn: string;
  /** Último día en que vale (AAAA-MM-DD, inclusive). */
  endsOn: string;
  /** Fin real: 23:59 de `endsOn` en hora de la academia (ISO 8601). */
  endsAt: string | null;
  discount: {
    kind: "percent" | "fixed";
    pct: number | null;
    /** Unidades mayores. Solo `fixed`. */
    amount: number | null;
    currency: "UYU" | "PYG" | "USD" | null;
  };
  scope: "all" | "category" | "courses";
};

export type Modulo = { title: string; topics: string[] };

export type CursoDetalle = CursoListado & {
  description: string | null;
  /** Siempre array; vacío si no se cargó. */
  learningObjectives: string[];
  targetAudience: string | null;
  syllabusUrl: string | null;
  /** Siempre array; en orden de cursada. */
  modules: Modulo[];
};
```

Ejemplo de acceso a datos:

```ts
const BASE = process.env.CRM_BASE_URL!; // ej. https://crm.tudominio.com

export async function listarCursos(categoriaSlug?: string) {
  const url = new URL("/api/public/courses", BASE);
  if (categoriaSlug) url.searchParams.set("categoria", categoriaSlug);

  const res = await fetch(url, { next: { revalidate: 60 } });
  if (!res.ok) throw new Error(`Catálogo no disponible (${res.status})`);
  return res.json() as Promise<{ courses: CursoListado[]; categories: Categoria[] }>;
}

export async function obtenerCurso(slug: string) {
  const res = await fetch(new URL(`/api/public/courses/${slug}`, BASE), {
    next: { revalidate: 60 },
  });
  if (res.status === 404) return null; // el sitio debe responder 404
  if (!res.ok) throw new Error(`Curso no disponible (${res.status})`);
  const { course } = (await res.json()) as { course: CursoDetalle };
  return course;
}
```

---

## 8. Errores que no hay que cometer

- **No hardcodees contenido del curso en el sitio.** Si falta un dato, cargalo en
  el CRM; no lo escribas en el HTML. Se desincroniza y nadie se entera.
- **No uses el `id` en URLs públicas.** Para eso está el `slug`.
- **No renderices `level`/`modality` crudos.** `en_vivo` no es texto para el
  usuario final.
- **No trates `nextCohorts: []` como error.** Es el estado normal entre cohortes.
- **No consumas otras rutas del CRM.** Todo lo que no sea `/api/public/*` exige
  sesión y puede exponer datos de alumnos; no está pensado para el sitio.
- **No caches indefinidamente.** El CRM ya sugiere 60 s; respetalo para que una
  corrección se vea rápido.
- **No confíes en que `imageUrl`/`syllabusUrl` apunten a un host tuyo.** Son URLs
  que carga un operador del CRM; el CRM valida que sean `http(s)`, pero el
  dominio es libre. Tenelo en cuenta si configurás dominios permitidos para
  imágenes (por ejemplo `next.config.js` → `images.remotePatterns`).

---

## 9. Cómo probar

Con el CRM corriendo:

```bash
# Catálogo completo
curl -s <BASE>/api/public/courses | jq

# Filtrado por categoría
curl -s "<BASE>/api/public/courses?categoria=inteligencia-artificial" | jq

# Detalle por slug
curl -s <BASE>/api/public/courses/ia-automation | jq

# 404 esperado
curl -s -o /dev/null -w "%{http_code}\n" <BASE>/api/public/courses/no-existe
```

Ninguno necesita credenciales. Si alguno pide autenticación, estás llamando a la
ruta equivocada.

---

## 10. Precios y promociones

**El precio ya viene en el catálogo.** Cada curso trae `price` (ver los tipos de
la sección 7), así que la tarjeta puede mostrar el precio sin que la persona
tenga que entrar al detalle ni pedir cotización.

- **Unidades mayores.** `list` y `final` están en unidades mayores (`12000` =
  `$ 12.000`, `5245.32` = `$ 5.245,32`), igual que `price` de
  `/api/public/talleres`. **No son centésimos**: no dividas por 100. Formateá con
  `new Intl.NumberFormat("es-UY", { style: "currency", currency: price.currency })`
  (los guaraníes no llevan decimales).
- **`price: null` no es gratis.** Significa que el curso no tiene precio de lista
  cargado: mostrá "Consultar" o nada, nunca "$ 0".
- **Con promoción vigente** `final < list` y vienen `discountPct`, `promoName` y
  `promoEndsAt`. Mostrá el precio de lista tachado, `final` destacado y una
  insignia "−30%". Sin promoción, `discountPct`, `promoName` y `promoEndsAt` son
  `null` y `final === list`.
- **`promoEndsAt` es el ÚLTIMO día en que vale, inclusive**, en la hora de la
  academia: con `"2026-12-14"` la oferta sigue el 14 hasta las 23:59 y el 15 ya no
  existe. Para el texto "Hasta el 14/12" no conviertas a `Date` (el huso lo corre
  un día): partí el string `AAAA-MM-DD`.
- **No calcules descuentos en el sitio.** El CRM ya resolvió cuál promoción gana y
  si aplica a cada curso; el sitio solo muestra `list` y `final`. Cuando la
  promoción vence, el precio vuelve solo a `list` (dentro del caché de 60 s).
- Al inscribirse, el CRM cobra el mismo `final` mientras la promoción esté
  vigente ese día, así que lo que ve la persona en la web es lo que se carga.

### 10.1 El popup de la promoción — `GET /api/public/promotions/active`

Público, con CORS, `Cache-Control: public, max-age=60`. Devuelve la promoción
vigente HOY que tiene imagen cargada (si hay varias, la que vence primero):

```jsonc
{
  "promotion": {
    "id": "promo_AbC123",
    "name": "Cyber Uruguay",
    "title": "Cyber CadIT: hasta 30% off",
    "imageUrl": "https://<BASE>/api/public/promotions/promo_AbC123/image?v=1735000000000",
    "ctaUrl": "https://cadit.com.uy/cursos",
    "ctaLabel": "Ver cursos",
    "startsOn": "2026-12-01",
    "endsOn": "2026-12-14",             // último día, inclusive
    "endsAt": "2026-12-15T02:59:00.000Z", // 14/12 23:59 en Montevideo
    "discount": { "kind": "percent", "pct": 30, "amount": null, "currency": null },
    "scope": "all"
  }
}
```

Sin promoción vigente o sin imagen: `{ "promotion": null }` (no se muestra nada).
`imageUrl` es absoluta y lleva `?v=`, que cambia con cada imagen nueva, así que
se puede cachear sin riesgo. Un script listo para pegar en el sitio está en
[`popup-promocion-web.md`](./popup-promocion-web.md): muestra la imagen en un
diálogo accesible, una sola vez por sesión y por promoción.

---

## 11. Referencia

El contrato formal, con las garantías de privacidad y el detalle de errores, está
en [`specs/005-gestion-academica-operativa/contracts/public-courses.md`](../specs/005-gestion-academica-operativa/contracts/public-courses.md).
Ante cualquier diferencia, ese documento manda.
