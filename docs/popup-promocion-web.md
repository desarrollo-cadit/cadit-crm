# Popup de promoción para el sitio comercial

Un diálogo con la **imagen que entrega la agencia** que aparece al entrar al sitio
mientras hay una promoción vigente (Cyber, Black Friday…). Sin dependencias, sin
librerías: se pega una vez en el sitio y lo gobierna el CRM.

## Cómo funciona

1. En el CRM: **Configuración › Promociones**. Se crea la promoción (descuento,
   primer y último día, a qué cursos aplica), se sube la imagen y, si se quiere,
   el título y el botón (texto y enlace).
2. El sitio pide `GET <BASE>/api/public/promotions/active`. Si hay una promoción
   vigente **con imagen**, el script muestra el popup. Si no, no hace nada.
3. El último día es **inclusive**: si la promoción termina el 14/12, el popup se
   ve todo el 14 y el 15 desaparece solo (el endpoint responde `{ "promotion": null }`,
   con un caché de hasta 60 s). No hay que tocar el sitio para prender ni apagar.
4. Se muestra **una sola vez por sesión del navegador y por promoción**
   (`sessionStorage`). Una promoción nueva vuelve a mostrarse aunque la anterior
   se haya cerrado.

El contrato del endpoint está en la sección 10 de
[`integracion-catalogo-web.md`](./integracion-catalogo-web.md).

## El script

Pegalo antes de `</body>` en todas las páginas donde quieras el popup (o en el
layout global). Cambiá solo `CRM_BASE`.

```html
<style>
  .cadit-promo-backdrop {
    position: fixed; inset: 0; z-index: 2147483000;
    display: flex; align-items: center; justify-content: center;
    padding: 16px; background: rgba(0, 0, 0, 0.6);
    animation: cadit-promo-fade 0.2s ease-out;
  }
  .cadit-promo-dialog {
    position: relative; display: flex; flex-direction: column;
    width: min(92vw, 520px); max-height: 92vh; overflow: auto;
    border-radius: 12px; background: #fff; color: #111;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
    animation: cadit-promo-pop 0.22s ease-out;
  }
  .cadit-promo-dialog img { display: block; width: 100%; height: auto; }
  .cadit-promo-close {
    position: absolute; top: 8px; right: 8px; width: 36px; height: 36px;
    border: 0; border-radius: 50%; cursor: pointer;
    background: rgba(0, 0, 0, 0.65); color: #fff; font-size: 22px; line-height: 1;
  }
  .cadit-promo-close:focus-visible, .cadit-promo-cta:focus-visible {
    outline: 3px solid #4d90fe; outline-offset: 2px;
  }
  .cadit-promo-cta {
    display: block; margin: 12px; padding: 12px 16px; border-radius: 8px;
    background: #001b5e; color: #fff; text-align: center; font: 600 16px/1.2 system-ui, sans-serif;
    text-decoration: none;
  }
  @keyframes cadit-promo-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes cadit-promo-pop { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) {
    .cadit-promo-backdrop, .cadit-promo-dialog { animation: none; }
  }
</style>
<script>
(function () {
  "use strict";

  // URL donde está desplegado el CRM (la misma de APP_BASE_URL), sin barra final.
  var CRM_BASE = "https://crm.tudominio.com";

  /** sessionStorage puede lanzar (modo privado, cookies bloqueadas): nunca rompe el sitio. */
  function seen(id) {
    try { return window.sessionStorage.getItem("cadit-promo-seen:" + id) === "1"; } catch (e) { return false; }
  }
  function markSeen(id) {
    try { window.sessionStorage.setItem("cadit-promo-seen:" + id, "1"); } catch (e) { /* sin storage: se vuelve a mostrar */ }
  }
  function isHttpUrl(u) { return typeof u === "string" && /^https?:\/\//i.test(u); }

  function show(promo) {
    var previousFocus = document.activeElement;
    var titleId = "cadit-promo-title";

    var backdrop = document.createElement("div");
    backdrop.className = "cadit-promo-backdrop";

    var dialog = document.createElement("div");
    dialog.className = "cadit-promo-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", titleId);

    // El título queda disponible para lectores de pantalla; la imagen ya lo muestra.
    var title = document.createElement("span");
    title.id = titleId;
    title.textContent = promo.title;
    title.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";

    var img = document.createElement("img");
    img.src = promo.imageUrl;
    img.alt = promo.title;

    var close = document.createElement("button");
    close.type = "button";
    close.className = "cadit-promo-close";
    close.setAttribute("aria-label", "Cerrar");
    close.textContent = "×";

    dialog.appendChild(title);
    dialog.appendChild(img);
    dialog.appendChild(close);

    var cta = null;
    if (promo.ctaUrl && isHttpUrl(promo.ctaUrl)) {
      cta = document.createElement("a");
      cta.className = "cadit-promo-cta";
      cta.href = promo.ctaUrl;
      cta.textContent = promo.ctaLabel || "Ver más";
      dialog.appendChild(cta);
    }
    backdrop.appendChild(dialog);

    var previousOverflow = document.body.style.overflow;
    function hide() {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = previousOverflow;
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
    }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); hide(); return; }
      if (e.key !== "Tab") return;
      // El foco queda adentro del diálogo.
      var focusables = cta ? [close, cta] : [close];
      var first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    close.addEventListener("click", hide);
    backdrop.addEventListener("click", function (e) { if (e.target === backdrop) hide(); });

    document.body.appendChild(backdrop);
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey, true);
    close.focus();
    markSeen(promo.id);
  }

  function run() {
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 5000) : null;

    fetch(CRM_BASE + "/api/public/promotions/active", controller ? { signal: controller.signal } : undefined)
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        var promo = data && data.promotion;
        if (!promo || !isHttpUrl(promo.imageUrl) || seen(promo.id)) return;
        // Ya venció (reloj del navegador): no se muestra, aunque el caché de 60 s todavía la traiga.
        if (promo.endsAt && Date.parse(promo.endsAt) < Date.now()) return;
        // Se muestra recién con la imagen cargada: nunca un cuadro vacío.
        var probe = new Image();
        probe.onload = function () { show(promo); };
        probe.src = promo.imageUrl;
      })
      .catch(function () { /* sin red o CRM caído: el sitio sigue como si no hubiera promoción */ })
      .then(function () { if (timer) clearTimeout(timer); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();
</script>
```

## Notas

- **CORS**: el endpoint responde con las cabeceras de `PUBLIC_CORS_ORIGINS`. Si el
  popup no aparece y la consola del navegador habla de CORS, agregá el dominio del
  sitio a esa variable en el CRM.
- **La imagen** es la que entrega la agencia (jpeg, png o webp, hasta 5 MB). El
  popup se ve bien con una imagen vertical o cuadrada de ~1000 px de ancho.
- **Probar sin esperar**: en el CRM creá una promoción con fechas de hoy y una
  imagen; abrí el sitio en una ventana privada (la sesión del navegador arranca
  limpia) y debería aparecer. Para volver a verlo en la misma sesión:
  `sessionStorage.clear()` en la consola.
- **Precios**: el popup solo anuncia. El descuento en las tarjetas y el detalle sale
  de `price` en `/api/public/courses` (sección 10 de la guía del catálogo).
