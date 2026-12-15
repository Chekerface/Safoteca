/* La Safoteca · «Proponer una obra» (#/proponer)
   Se carga solo al abrir esa pantalla. Entrada con Google, relleno automático desde TMDB (a través del
   servicio de Apps Script, que guarda la clave) y selectores de etiquetas con sugerencias.
   Las propuestas acaban como una fila más de la hoja de respuestas del formulario. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

  let CFG = {}, LISTAS = null, OBRAS = [], credencial = null, tmdbId = "", ctxCuenta = "";
  const elegidas = { tematicas: new Set(), avisos: new Set(), generos: new Set() };

  // Plan B: si algo falla, enlace al Google Form de siempre (se abre en otra pestaña y no se pierde lo escrito)
  const planB = () => (CFG.formularioAltas && /^https:\/\//.test(CFG.formularioAltas)
    ? ` <a class="enlace-suave" href="${esc(CFG.formularioAltas)}" target="_blank" rel="noopener noreferrer">Envíala con el formulario de siempre</a> (se abre en otra pestaña; lo que has escrito aquí no se borra).` : "");
  const servicio = () => (CFG.proponer && CFG.proponer.servicio) || "";
  const clientId = () => (CFG.proponer && CFG.proponer.clientId) || "";

  // ---------- llamadas al servicio ----------
  async function pedir(params) {
    const u = new URL(servicio()); Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
    const r = await fetch(u, { redirect: "follow" });
    if (!r.ok) throw new Error("El buscador no responde (" + r.status + ")");
    const d = await r.json(); if (d.error) throw new Error(d.error); return d;
  }

  // ---------- selector de etiquetas: caja con sugerencias + «ver todas» plegado ----------
  function selector(clave, titulo, opciones, ayuda, otroCampo) {
    return `<section class="prop-grupo" data-sel="${clave}">
      <label class="prop-etq" for="sel-${clave}">${esc(titulo)}</label>
      ${ayuda ? `<p class="prop-ayuda">${esc(ayuda)}</p>` : ""}
      <div class="sel__elegidas" aria-live="polite"></div>
      <div class="sel__caja">
        <input id="sel-${clave}" type="text" autocomplete="off" placeholder="Escribe para buscar…" role="combobox" aria-expanded="false" aria-controls="sug-${clave}">
        <ul class="sel__sug" id="sug-${clave}" role="listbox" hidden></ul>
      </div>
      <details class="sel__todas"><summary>Ver todas (${opciones.length})</summary>
        <input type="search" class="sel__filtro" placeholder="Filtrar la lista" aria-label="Filtrar ${esc(titulo.toLowerCase())}">
        <div class="sel__lista">${opciones.map((o) => `<label class="sel__op"><input type="checkbox" value="${esc(o)}"> ${esc(o)}</label>`).join("")}</div>
      </details>
      ${otroCampo ? `<label class="prop-etq prop-etq--sub" for="otro-${clave}">${esc(otroCampo)}</label>
        <input id="otro-${clave}" class="prop-campo" type="text" placeholder="Separadas por comas" maxlength="300">` : ""}
    </section>`;
  }
  function pintarElegidas(clave) {
    const caja = $(`[data-sel="${clave}"] .sel__elegidas`);
    caja.innerHTML = [...elegidas[clave]].map((v) => `<span class="sel__chip">${esc(v)}<button type="button" data-quitar="${esc(v)}" aria-label="Quitar ${esc(v)}">✕</button></span>`).join("");
    $$(`[data-sel="${clave}"] .sel__lista input`).forEach((c) => { c.checked = elegidas[clave].has(c.value); });
    guardarEnUnRato();
  }
  function activarSelector(clave, opciones) {
    const raiz = $(`[data-sel="${clave}"]`), campo = $("input[role=combobox]", raiz), sug = $(".sel__sug", raiz);
    let marcada = 0, lista = [];
    const cerrar = () => { sug.hidden = true; campo.setAttribute("aria-expanded", "false"); };
    const elegir = (v) => { elegidas[clave].add(v); pintarElegidas(clave); campo.value = ""; cerrar(); campo.focus(); };
    const mostrar = () => {
      const q = norm(campo.value);
      if (!q) return cerrar();
      lista = opciones.filter((o) => !elegidas[clave].has(o) && norm(o).includes(q))
        .sort((a, b) => (norm(b).startsWith(q) - norm(a).startsWith(q)) || a.localeCompare(b, "es")).slice(0, 8);
      marcada = 0;
      sug.innerHTML = lista.length ? lista.map((o, i) => `<li role="option" data-v="${esc(o)}" aria-selected="${i === 0}">${esc(o)}</li>`).join("")
        : `<li class="sel__nada">Nada con «${esc(campo.value)}». Mira «Ver todas» o escríbela en «otras».</li>`;
      sug.hidden = false; campo.setAttribute("aria-expanded", "true");
    };
    campo.addEventListener("input", mostrar);
    campo.addEventListener("keydown", (e) => {
      if (sug.hidden || !lista.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); marcada = (marcada + (e.key === "ArrowDown" ? 1 : lista.length - 1)) % lista.length;
        $$("li", sug).forEach((li, i) => li.setAttribute("aria-selected", i === marcada));
      } else if (e.key === "Enter") { e.preventDefault(); elegir(lista[marcada]); }
      else if (e.key === "Escape") cerrar();
    });
    sug.addEventListener("mousedown", (e) => { const li = e.target.closest("li[data-v]"); if (li) { e.preventDefault(); elegir(li.dataset.v); } });
    campo.addEventListener("blur", () => setTimeout(cerrar, 150));
    raiz.addEventListener("click", (e) => { const b = e.target.closest("[data-quitar]"); if (b) { elegidas[clave].delete(b.dataset.quitar); pintarElegidas(clave); } });
    raiz.addEventListener("change", (e) => {
      if (!e.target.matches(".sel__lista input")) return;
      e.target.checked ? elegidas[clave].add(e.target.value) : elegidas[clave].delete(e.target.value); pintarElegidas(clave);
    });
    $(".sel__filtro", raiz).addEventListener("input", (e) => {
      const q = norm(e.target.value); $$(".sel__op", raiz).forEach((l) => { l.hidden = q && !norm(l.textContent).includes(q); });
    });
  }

  // ---------- pantalla ----------
  function html() {
    const rel = LISTAS.relevancia || {};
    const listo = servicio() && clientId();
    return `<h1 class="solo-lectores">Proponer una obra</h1>
    <form id="proponer" class="prop" novalidate>
      ${listo ? "" : `<p class="nota prop-aviso">Esta pantalla está en pruebas y todavía no se puede enviar.${planB()}</p>`}
      <section class="prop-grupo">
        <h2 class="prop-h">1 · Entra con tu cuenta de Google</h2>
        <p class="prop-ayuda">Solo para evitar el spam. Tu correo no se publica.</p>
        <div id="g-boton"></div><p id="g-estado" class="prop-ayuda"></p>
      </section>
      <section class="prop-grupo">
        <h2 class="prop-h">2 · Busca la serie o película</h2>
        <p class="prop-ayuda">Escribe el título de la obra que quieres añadir. Rellenaremos lo que podamos; lo demás, a mano.</p>
        <div class="prop-fila"><input id="buscar-obra" class="prop-campo" type="text" placeholder="Título de la serie o película" autocomplete="off">
          <button class="boton" type="button" id="btn-buscar" ${servicio() ? "" : "disabled"}>Buscar</button></div>
        <div id="resultados" aria-live="polite"></div>
      </section>
      <section class="prop-grupo">
        <h2 class="prop-h">3 · Revisa los datos</h2>
        <div id="ya-esta" aria-live="polite"></div>
        <fieldset class="prop-radio"><legend class="prop-etq">Tipo *</legend>
          <label><input type="radio" name="Tipo" value="Serie"> Serie</label><label><input type="radio" name="Tipo" value="Película"> Película</label></fieldset>
        ${campo("Título original", "Título original *", { req: true })}
        ${campo("Título en España")}${campo("Título en Latinoamérica")}
        <div class="prop-dos">${campo("País")}${campo("Año", "Año de estreno", { tipo: "number" })}</div>
        <div class="prop-dos solo-serie">${campo("Año fin", "Año en que terminó", { tipo: "number" })}${campo("Temporada de aparición", "Temporadas con la historia")}</div>
        <label class="prop-etq" for="f-sinopsis">Sinopsis</label>
        <textarea id="f-sinopsis" name="Sinopsis" class="prop-campo" rows="5" maxlength="3000"></textarea>
        ${campo("Directore", "Dirección")}${campo("Actrices (separadas por comas)", "Actrices (separadas por comas)")}
        <img id="poster-prev" class="prop-poster" alt="" hidden>
        ${campo("Póster (enlace de la imagen)", "Póster (enlace de la imagen)", { tipo: "url" })}
        ${campo("Dónde verla (enlace)", "Dónde verla (enlace)", { tipo: "url" })}<p id="plataformas" class="prop-ayuda"></p>
        ${campo("Enlace informativo", "Enlace informativo (IMDb, Wikipedia…)", { tipo: "url" })}
        ${campo("Letterboxd (enlace)", "Letterboxd (enlace)", { tipo: "url" })}
      </section>
      <section class="prop-grupo">
        <h2 class="prop-h">4 · Lo que más nos ayuda</h2>
        ${selector("generos", "Género", LISTAS.generos)}
        ${selector("tematicas", "Temáticas", LISTAS.tematicas, "Escribe y elige de la lista. Si no sabes qué poner, abre «Ver todas».", "Otras temáticas que no estén en la lista")}
        ${selector("avisos", "Avisos de contenido", LISTAS.avisos, "Lo que alguien podría querer saber antes de verla.", "Otros avisos que no estén en la lista")}
        <fieldset class="prop-radio prop-radio--col"><legend class="prop-etq">Nivel de relevancia</legend>
          ${["A", "B", "C"].map((k) => `<label><input type="radio" name="Nivel de relevancia" value="${k}"> <b>${k}</b> · ${esc(rel[k] || "")}</label>`).join("")}</fieldset>
        <div class="prop-dos">
          <label class="prop-etq">Edad recomendada<select name="Edad recomendada" class="prop-campo"><option value="">—</option>${LISTAS.edades.map((e) => `<option>${e === "TP" ? "Todos los públicos" : e}</option>`).join("")}</select></label>
        </div>
        <fieldset class="prop-radio"><legend class="prop-etq">¿Final feliz?
            <button type="button" class="prop-info" aria-expanded="false" aria-controls="info-final" aria-label="Qué consideramos final feliz">i</button></legend>
          <p id="info-final" class="prop-info__texto" hidden>Es una historia de amor en la que las protagonistas acaban juntas y la relación es sana.
            <b>No</b> es final feliz si la pareja se rompe o si la relación es tóxica.
            <b>No aplica</b> si no acaban juntas pero es el mejor desenlace posible, o si la relación no es lo importante de la historia.
            Si no sabes qué poner, pregúntate: ¿esta historia te dejó buen regusto al terminar?</p>
          <label><input type="radio" name="Final feliz" value="Sí"> Sí</label><label><input type="radio" name="Final feliz" value="No"> No</label>
          <label><input type="radio" name="Final feliz" value=""> No lo sé o no aplica</label></fieldset>
        <label class="prop-etq">¿Se puede ver en España?<select name="Disponible en España" class="prop-campo"><option value="">No lo sé</option><option>Sí</option><option>No</option></select></label>
      </section>
      <div class="prop-trampa" aria-hidden="true"><label>Web <input name="web" tabindex="-1" autocomplete="off"></label></div>
      <p id="prop-error" class="prop-error" role="alert"></p>
      <button class="boton prop-enviar" type="submit" ${listo ? "" : "disabled"}>Enviar propuesta</button>
      <p class="prop-ayuda">Los datos de las obras vienen de <a class="enlace-suave" href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a>. Revisamos cada propuesta antes de publicarla.</p>
    </form>`;
  }
  function campo(nombre, etiqueta = nombre, { tipo = "text", req = false } = {}) {
    const id = "f-" + norm(nombre).replace(/[^a-z0-9]+/g, "-");
    return `<label class="prop-etq" for="${id}">${esc(etiqueta)}</label><input id="${id}" name="${esc(nombre)}" class="prop-campo" type="${tipo}" ${req ? "required" : ""} ${tipo === "number" ? 'min="1890" max="2100"' : 'maxlength="500"'}>`;
  }
  const poner = (nombre, v) => { const el = $(`[name="${CSS.escape(nombre)}"]`); if (el && v != null && v !== "") el.value = v; };

  // ---------- borrador: lo escrito se guarda en este navegador hasta que se envía ----------
  const CLAVE_BORRADOR = ((window.SAFOTECA_CONFIG || {}).almacen || "safoteca.") + "proponer.borrador";
  const DIAS_BORRADOR = 30;
  let tGuardar = null, restaurando = false;
  function leerFormulario() {
    const form = $("#proponer"); if (!form || !form.elements) return null;
    const campos = {};
    $$("input[name], textarea[name], select[name]", form).forEach((el) => {
      if (el.name === "web") return;
      if (el.type === "radio") { if (el.checked) campos[el.name] = el.value; return; }
      if (String(el.value).trim()) campos[el.name] = el.value;
    });
    const b = {
      campos, tmdbId,
      buscar: $("#buscar-obra")?.value || "",
      otrasTematicas: $("#otro-tematicas")?.value || "", otrosAvisos: $("#otro-avisos")?.value || "",
      elegidas: Object.fromEntries(Object.entries(elegidas).map(([k, v]) => [k, [...v]])),
    };
    const algo = Object.keys(campos).length || b.buscar.trim() || b.otrasTematicas.trim() || b.otrosAvisos.trim() || Object.values(b.elegidas).some((l) => l.length);
    return algo ? b : null;
  }
  function guardarBorrador() {
    clearTimeout(tGuardar); tGuardar = null;
    if (restaurando || !$("#proponer .prop-enviar")) return;            // ya enviada: no se guarda nada
    const b = leerFormulario();
    try { b ? localStorage.setItem(CLAVE_BORRADOR, JSON.stringify({ ...b, fecha: Date.now() })) : localStorage.removeItem(CLAVE_BORRADOR); } catch { /* sin almacenamiento */ }
  }
  const guardarEnUnRato = () => { clearTimeout(tGuardar); tGuardar = setTimeout(guardarBorrador, 400); };
  const borrarBorrador = () => { clearTimeout(tGuardar); tGuardar = null; try { localStorage.removeItem(CLAVE_BORRADOR); } catch { /* nada */ } };
  function leerBorrador() {
    try {
      const b = JSON.parse(localStorage.getItem(CLAVE_BORRADOR) || "null");
      if (b && Date.now() - (b.fecha || 0) < DIAS_BORRADOR * 864e5) return b;
      localStorage.removeItem(CLAVE_BORRADOR);
    } catch { /* nada */ }
    return null;
  }
  function restaurarBorrador(b) {
    restaurando = true;
    tmdbId = b.tmdbId || "";
    Object.entries(b.campos || {}).forEach(([nombre, v]) => {
      const els = $$(`[name="${CSS.escape(nombre)}"]`);
      els.forEach((el) => { if (el.type === "radio") el.checked = el.value === v; else el.value = v; });
    });
    if (b.buscar) $("#buscar-obra").value = b.buscar;
    if (b.otrasTematicas) $("#otro-tematicas").value = b.otrasTematicas;
    if (b.otrosAvisos) $("#otro-avisos").value = b.otrosAvisos;
    Object.entries(b.elegidas || {}).forEach(([k, lista]) => { if (elegidas[k]) { lista.forEach((v) => elegidas[k].add(v)); pintarElegidas(k); } });
    actualizarTipo(); prevPoster(); comprobarRepetida(); marcarEscritura();
    const cuando = new Date(b.fecha || Date.now());
    const hoy = new Date().toDateString() === cuando.toDateString();
    const hora = cuando.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
    const aviso = document.createElement("div");
    aviso.className = "nota prop-borrador";
    aviso.innerHTML = `<p>Hemos recuperado lo que estabas escribiendo ${hoy ? "hoy a las " + hora : "el " + cuando.toLocaleDateString("es-ES", { day: "numeric", month: "long" }) + " a las " + hora}.
      Solo está guardado en este navegador.</p><p><button type="button" class="boton boton--claro" id="borrador-nuevo">Empezar de cero</button></p>`;
    $("#proponer").prepend(aviso);
    $("#borrador-nuevo").addEventListener("click", () => { borrarBorrador(); window.SafotecaProponer.pintar($("#vista"), { CFG, OBRAS }); scrollTo(0, 0); });
    restaurando = false;
  }

  // ---------- relleno desde TMDB ----------
  const paisES = (c) => { if (c === "US") return "EE.UU."; try { return new Intl.DisplayNames(["es"], { type: "region" }).of(c); } catch { return c; } };
  function rellenar(d) {
    tmdbId = (d.tipo === "serie" ? "tv/" : "movie/") + d.tmdb;
    $$(`[name="Tipo"]`).forEach((r) => { r.checked = r.value === (d.tipo === "serie" ? "Serie" : "Película"); });
    ["Título original", "Título en España", "País", "Año", "Año fin", "Temporada de aparición", "Sinopsis", "Directore", "Actrices (separadas por comas)", "Póster (enlace de la imagen)", "Enlace informativo", "Letterboxd (enlace)"]
      .forEach((n) => { const el = $(`[name="${CSS.escape(n)}"]`); if (el) el.value = ""; });
    poner("Título original", d.original); poner("Título en España", d.titulo !== d.original ? d.titulo : "");
    poner("País", d.paises.map(paisES).join(", ")); poner("Año", d.anio); poner("Año fin", d.anio_fin);
    if (d.temporadas) poner("Temporada de aparición", d.temporadas > 1 ? `1-${d.temporadas}` : "1");
    poner("Sinopsis", d.sinopsis); poner("Directore", d.direccion.join(", ")); poner("Actrices (separadas por comas)", d.actrices.join(", "));
    poner("Póster (enlace de la imagen)", d.poster); poner("Enlace informativo", d.info); poner("Letterboxd (enlace)", d.letterboxd);
    // Géneros de TMDB → los nuestros (los que coinciden por nombre pasan tal cual)
    // (18 nov: Aventura y Suspense ya no son géneros: pasan a Acción/Thriller y se marcan como temática)
    const SINON = { "crimen": ["Policíaca"], "misterio": ["Thriller"], "historia": ["Histórico"], "música": ["Musical"],
      "ciencia ficción y fantasía": ["Ciencia Ficción", "Fantasía"], "sci-fi & fantasy": ["Ciencia Ficción", "Fantasía"],
      "aventura": ["Acción"], "acción y aventura": ["Acción"], "action & adventure": ["Acción"], "bélica": ["Histórico"], "western": ["Western"] };
    const SINON_TEM = { "misterio": ["Suspense"], "aventura": ["Aventura"], "acción y aventura": ["Aventura"], "action & adventure": ["Aventura"] };
    const g = new Map(LISTAS.generos.map((x) => [norm(x), x])), t = new Map(LISTAS.tematicas.map((x) => [norm(x), x]));
    const de = (tabla, x) => Object.entries(tabla).find(([k]) => norm(k) === norm(x))?.[1] || [];
    d.generos.forEach((x) => {
      [x, ...de(SINON, x)].forEach((c) => { const m = g.get(norm(c)); if (m) elegidas.generos.add(m); });
      de(SINON_TEM, x).forEach((c) => { const m = t.get(norm(c)); if (m) elegidas.tematicas.add(m); });
    });
    pintarElegidas("generos"); pintarElegidas("tematicas");
    const plat = [...new Set(d.plataformas_es.map((p) => p.replace(/\s+(Standard\s+)?with Ads$/i, "").replace(/\s+Amazon Channel$/i, "")))];
    $("#plataformas").textContent = plat.length ? "En España se puede ver en: " + plat.join(", ") + ". Pega aquí el enlace de la plataforma." : "";
    if (!d.sinopsis) $("#f-sinopsis").placeholder = "TMDB no tiene sinopsis en español: escribe una breve, por favor.";
    marcarEscritura(d);
    actualizarTipo(); prevPoster(); comprobarRepetida(); guardarBorrador();
    $("#f-titulo-original").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  // Avisos junto a los campos: otro alfabeto (la gente no podría buscarlo) o sinopsis en inglés
  const noLatino = (t) => (String(t || "").match(/\p{L}/gu) || []).some((c) => !/\p{Script=Latin}/u.test(c));
  function avisoCampo(el, texto) {
    el.classList.toggle("prop-revisar", !!texto);
    let n = el.nextElementSibling; if (!n || !n.classList.contains("prop-aviso-campo")) { n = document.createElement("p"); n.className = "prop-aviso-campo"; el.after(n); }
    n.textContent = texto || ""; n.hidden = !texto;
  }
  function marcarEscritura(d = {}) {
    ["Título original", "Título en España", "Directore", "Actrices (separadas por comas)"].forEach((nombre) => {
      const el = $(`[name="${CSS.escape(nombre)}"]`);
      avisoCampo(el, noLatino(el.value) ? "Está en otro alfabeto: cámbialo por su versión en letras latinas si la conoces, para que se pueda buscar." : "");
    });
    const orig = $("[name='Título original']");
    if (!orig.classList.contains("prop-revisar") && d.original_escritura) avisoCampo(orig, "En su escritura original: " + d.original_escritura);
    if (d.tmdb) avisoCampo($("#f-sinopsis"), d.sinopsis_idioma === "en" ? "TMDB solo la tiene en inglés: tradúcela si puedes." : "");
  }
  function comprobarRepetida() {
    const t = norm($("#f-titulo-original").value), te = norm($("[name='Título en España']").value), a = parseInt($("[name='Año']").value, 10);
    const o = t && OBRAS.find((x) => (norm(x.titulo_original) === t || norm(x.titulo) === t || (te && norm(x.titulo) === te)) && (!a || !x.anio || x.anio === a));
    $("#ya-esta").innerHTML = o ? `<p class="nota">¡Ya la tenemos! <a href="#/obra/${o.id}">${esc(o.titulo)} (${o.anio || ""})</a> ya está en La Safoteca.</p>` : "";
  }
  const actualizarTipo = () => { const s = $(`[name="Tipo"]:checked`)?.value === "Serie"; $$(".solo-serie").forEach((x) => { x.hidden = !s; }); };
  function prevPoster() { const u = $("[name='Póster (enlace de la imagen)']").value, img = $("#poster-prev"); img.hidden = !/^https:\/\//.test(u); if (!img.hidden) img.src = u; }

  async function buscarObra() {
    const q = $("#buscar-obra").value.trim(), caja = $("#resultados"); if (!q) return;
    caja.innerHTML = `<p class="prop-ayuda">Buscando…</p>`;
    try {
      if (/^https?:\/\//i.test(q)) {
        const d = await pedir({ accion: "enlace", url: q }); caja.innerHTML = ""; rellenar(d);
      } else {
        const { resultados } = await pedir({ accion: "buscar", q });
        caja.innerHTML = resultados.length ? `<ul class="prop-res">${resultados.map((r) => `<li><button type="button" data-tipo="${r.tipo}" data-id="${r.id}">
          ${r.poster ? `<img src="${esc(r.poster)}" alt="" loading="lazy">` : `<span class="prop-res__sin"></span>`}
          <span><b>${esc(r.titulo)}</b>${r.original && r.original !== r.titulo ? `<br><small>${esc(r.original)}</small>` : ""}<br><small>${r.tipo === "serie" ? "Serie" : "Película"}${r.anio ? " · " + r.anio : ""}</small></span></button></li>`).join("")}</ul>`
          : `<p class="prop-ayuda">No encontramos nada con «${esc(q)}». Puedes rellenar los datos a mano.</p>`;
      }
    } catch (e) {
      caja.innerHTML = `<p class="prop-ayuda">${e.message === "letterboxd" ? "Letterboxd no deja leer sus fichas: escribe el título y elige la obra de la lista." : esc(e.message)}</p>`;
    }
  }

  // ---------- Google ----------
  function iniciarGoogle() {
    if (!clientId()) { $("#g-estado").textContent = "La entrada con Google aún no está configurada."; return; }
    const arrancar = () => {
      google.accounts.id.initialize({ client_id: clientId(), callback: (r) => {
        credencial = r.credential;
        try { ctxCuenta = JSON.parse(atob(r.credential.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email || ""; } catch { ctxCuenta = ""; }
        $("#g-estado").textContent = ctxCuenta ? `Has entrado como ${ctxCuenta}.` : "Has entrado con Google.";
      }, auto_select: false, ux_mode: "popup" });
      google.accounts.id.renderButton($("#g-boton"), { theme: "outline", size: "large", text: "signin_with", locale: "es" });
    };
    if (window.google?.accounts?.id) return arrancar();
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = arrancar;
    s.onerror = () => { $("#g-estado").innerHTML = "No se ha podido cargar la entrada con Google." + planB(); };
    document.head.appendChild(s);
  }

  // ---------- enviar ----------
  async function enviar(e) {
    e.preventDefault();
    const err = $("#prop-error"); err.textContent = "";
    const f = new FormData($("#proponer"));
    if (!f.get("Tipo") || !String(f.get("Título original") || "").trim()) { err.textContent = "Indica si es serie o película y su título original."; return; }
    if (!credencial) { err.textContent = "Entra con tu cuenta de Google (paso 1) para poder enviar."; return; }
    const datos = {};
    for (const [k, v] of f.entries()) if (k !== "web" && String(v).trim()) datos[k] = String(v).trim();
    if (datos["Edad recomendada"] === "Todos los públicos") datos["Edad recomendada"] = "TP";
    datos["Temática"] = [...elegidas.tematicas].join(", "); datos["Aviso"] = [...elegidas.avisos].join(", "); datos["Género"] = [...elegidas.generos].join(", ");
    datos["Otras temáticas (separadas por comas)"] = $("#otro-tematicas").value.trim(); datos["Otros avisos (separados por comas)"] = $("#otro-avisos").value.trim();
    const b = $(".prop-enviar"); b.disabled = true; b.textContent = "Enviando…";
    try {
      const r = await fetch(servicio(), { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, redirect: "follow",
        body: JSON.stringify({ credencial, datos, tmdb: tmdbId, web: f.get("web") || "" }) });
      const d = await r.json(); if (d.error) throw new Error(d.error);
      borrarBorrador();
      $("#proponer").innerHTML = `<div class="nota prop-gracias"><p><strong>¡Gracias!</strong> Hemos recibido «${esc(datos["Título original"])}». La revisaremos antes de publicarla.</p>
        <p><a class="boton" href="#/proponer" id="otra">Proponer otra</a> <a class="boton boton--claro" href="#/">Volver al inicio</a></p></div>`;
      $("#otra").addEventListener("click", (ev) => { ev.preventDefault(); window.SafotecaProponer.pintar($("#vista"), { CFG, OBRAS }); });
      scrollTo(0, 0);
    } catch (x) {
      const msg = x instanceof TypeError || x instanceof SyntaxError ? "No hemos podido conectar para enviarla." : (x.message || "No se ha podido enviar.");
      err.innerHTML = esc(msg) + (/mañana|Google|Faltan/.test(msg) ? "" : planB());
      b.disabled = false; b.textContent = "Enviar propuesta";
    }
  }

  window.SafotecaProponer = {
    async pintar(vista, ctx) {
      CFG = ctx.CFG || {}; OBRAS = ctx.OBRAS || []; tmdbId = "";
      Object.values(elegidas).forEach((s) => s.clear());
      try { if (!LISTAS) LISTAS = await (await fetch("data/formulario.json")).json(); }
      catch { vista.innerHTML = `<div class="vacio"><p>No hemos podido cargar el formulario. Comprueba tu conexión.</p></div>`; return; }
      vista.innerHTML = html();
      activarSelector("generos", LISTAS.generos); activarSelector("tematicas", LISTAS.tematicas); activarSelector("avisos", LISTAS.avisos);
      $("#btn-buscar").addEventListener("click", buscarObra);
      $("#buscar-obra").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); buscarObra(); } });
      $("#resultados").addEventListener("click", async (e) => {
        const b = e.target.closest("button[data-id]"); if (!b) return;
        $("#resultados").innerHTML = `<p class="prop-ayuda">Cargando datos…</p>`;
        try { rellenar(await pedir({ accion: "detalle", tipo: b.dataset.tipo, id: b.dataset.id })); $("#resultados").innerHTML = ""; }
        catch (x) { $("#resultados").innerHTML = `<p class="prop-ayuda">${esc(x.message)}</p>`; }
      });
      $$(`[name="Tipo"]`).forEach((r) => r.addEventListener("change", actualizarTipo)); actualizarTipo();
      ["#f-titulo-original", "[name='Título en España']", "[name='Año']"].forEach((s) => $(s).addEventListener("change", comprobarRepetida));
      $("[name='Póster (enlace de la imagen)']").addEventListener("change", prevPoster);
      ["Título original", "Título en España", "Directore", "Actrices (separadas por comas)"].forEach((n) =>
        $(`[name="${CSS.escape(n)}"]`).addEventListener("change", (e) => { if (!noLatino(e.target.value)) avisoCampo(e.target, ""); }));
      $(".prop-info").addEventListener("click", (e) => { const t = $("#info-final"), abrir = t.hidden; t.hidden = !abrir; e.currentTarget.setAttribute("aria-expanded", abrir); });
      $("#proponer").addEventListener("submit", enviar);
      // Borrador: se guarda al escribir (poco después) y al cambiar de campo o de pantalla (al momento)
      $("#proponer").addEventListener("input", guardarEnUnRato);
      $("#proponer").addEventListener("change", guardarBorrador);
      if (!window.SafotecaProponer._escuchando) {
        window.SafotecaProponer._escuchando = true;
        const salir = () => { if ($("#proponer .prop-enviar")) guardarBorrador(); };
        addEventListener("hashchange", salir, true); addEventListener("pagehide", salir);
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") salir(); });
      }
      const borrador = leerBorrador();
      if (borrador) restaurarBorrador(borrador);
      iniciarGoogle();
    },
  };
})();
