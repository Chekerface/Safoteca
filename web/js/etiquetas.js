/* La Safoteca · votar temáticas y avisos (opción B3) y revisión del equipo.

   Se descarga solo cuando alguien toca «¿Sobra o falta alguna temática o aviso?» en una ficha, o abre #/revision.
   Usa el mismo Firebase que las cuentas (js/cuenta.js), sin descargarlo dos veces.

   Qué se guarda (Firestore, ver tools/cuentas/firestore.rules):
     entornos/{pro|pre}/sugerencias/{obra}_{uid}   → { obra, uid, encaja:[], sobra:[], nuevas:[], actualizado }
       Cada etiqueta va como «t:Nombre» (temática) o «a:Nombre» (aviso).
       encaja / sobra: etiquetas que la ficha YA tiene. nuevas: las que la persona echa en falta (máx. 10).
     entornos/{pro|pre}/revision/{obra}             → { decisiones: {clave: quitar|mantener|anadir|descartar}, nombres }
       Solo el equipo. La clave es «t:» o «a:» + el nombre sin tildes ni mayúsculas.
     entornos/{pro|pre}/equipo/{uid}                → existe = es del equipo (se crea a mano en la consola).

   Los recuentos que ve todo el mundo salen de data/votos.json, que calcula cada noche tools/contar_votos.py.
   Nunca se publica quién ha votado qué. */
(() => {
  "use strict";
  let X = null;                       // contexto que pasa app.js (CFG, E, esc, toast, hoja, cuenta()…)
  const S = { obra: null, uid: null, mio: null, cargando: false, error: "", sucio: false, t: null, estado: "", borrar: false, tipo: "t" };
  // Revisión (#/revision): escucha en vivo sugerencias, decisiones y valoraciones (onSnapshot): lo que cambie
  // cualquiera del equipo, o cualquier persona al votar, se ve al momento en las dos pestañas, sin recargar.
  const R = { vista: null, docs: [], rev: new Map(), val: [], cargando: false, uid: null, unsub: [], listo: {}, errVal: "",
    pestana: "etiquetas", pendiente: false };
  const MAX_NUEVAS = 10;

  const esc = (s) => X.esc(s);
  const sin = (s) => X.norm(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const nk = (k) => k.slice(0, 2) + sin(k.slice(2));          // clave normalizada: «t:epoca»
  const NOMBRE = { t: "temática", a: "aviso" };
  const mayus = (s) => (s.charAt(0) !== s.charAt(0).toLocaleLowerCase("es") ? 1 : 0);
  const NUEVA = { t: "temática nueva", a: "aviso nuevo" };

  function fb() { const c = X.cuenta(); return c && c.fb && c.fb.uid() ? c.fb : null; }
  const refSug = (f, obra) => f.F.doc(f.db, "entornos", f.entorno, "sugerencias", `${obra}_${f.uid()}`);
  // Límites contra abusos (las reglas de Firestore los imponen; aquí solo se avisa antes):
  //  - MAX_DIA obras distintas al día por persona (limites/{uid} = {ts, obras}; el día es el del servidor, en UTC);
  //  - temáticas o avisos que no están en las listas, solo con permiso (confianza/{uid}.nuevas, cada noche):
  //    haber enviado una obra con «Proponer» y haber valorado VALORAR_PARA_NUEVAS obras.
  const MAX_DIA = 30, VALORAR_PARA_NUEVAS = 5;
  const refLim = (f) => f.F.doc(f.db, "entornos", f.entorno, "limites", f.uid());
  const refConf = (f) => f.F.doc(f.db, "entornos", f.entorno, "confianza", f.uid());
  const hoyUTC = () => new Date().toISOString().slice(0, 10);
  const diaDe = (t) => { const d = t && (t.toDate ? t.toDate() : t.seconds ? new Date(t.seconds * 1000) : null); return d ? d.toISOString().slice(0, 10) : ""; };
  function obrasDeHoy() { return S.lim && S.lim.dia === hoyUTC() ? S.lim.obras : new Set(); }
  const puedeVotar = (obra) => { const h = obrasDeHoy(); return h.has(obra) || h.size < MAX_DIA; };
  const puedeNuevas = () => !!(S.conf && S.conf.nuevas);
  const etiquetas = (o) => ({ t: o.tematicas, a: o.avisos.map((a) => a.nombre) });
  // Listas aceptadas (catalogos.json): las temáticas son textos y los avisos objetos {nombre, categoria}.
  const catalogo = (tipo) => ((tipo === "t" ? X.E.cat.tematicas : X.E.cat.avisos) || []).map((x) => (typeof x === "string" ? x : x && x.nombre)).filter(Boolean);

  // Nombres válidos: empiezan por letra o número; después solo letras, números, espacios y signos básicos;
  // máximo 40. Nada de «=», «<», «@», comillas… (lo mismo comprueban tools/contar_votos.py y editar_obras.py).
  const VALIDO = /^[\p{L}\p{N}][\p{L}\p{N} '’.,:;()¡!¿?\/&+-]{0,39}$/u;
  const valido = (n) => VALIDO.test(n);
  // Una etiqueta de las listas aceptadas siempre vale (p. ej. «"Cosas de chicas"», con comillas).
  const claveValida = (k) => typeof k === "string" && /^[ta]:/.test(k) && (valido(k.slice(2)) || enCatalogo(k[0], k.slice(2)));

  // Si coincide con una etiqueta de la lista se usa tal cual; si es nueva, solo la primera letra en mayúscula.
  // Devuelve null si tiene caracteres que no se aceptan.
  function limpiarNombre(tipo, txt) {
    const t = String(txt || "").replace(/\s+/g, " ").trim().replace(/[.;,]+$/, "");
    if (!t) return "";
    const igual = catalogo(tipo).find((x) => sin(x) === sin(t));
    if (igual) return igual;
    if (!valido(t)) return null;
    return t.charAt(0).toLocaleUpperCase("es") + t.slice(1).toLocaleLowerCase("es");
  }
  const enCatalogo = (tipo, nombre) => catalogo(tipo).some((x) => sin(x) === sin(nombre));

  // =====================================================================================================
  // Hoja «Temáticas y avisos» (para todo el mundo)
  // =====================================================================================================
  // tipo: "t" (temáticas) o "a" (avisos de contenido): la hoja enseña solo esa parte.
  function abrir(id, ctx, tipo) {
    X = ctx;
    const o = X.E.porId.get(id); if (!o) return;
    S.tipo = tipo === "a" ? "a" : "t";
    // Cada vez que se abre, los votos se vuelven a leer de la cuenta (pueden haber cambiado en otro dispositivo).
    // Antes se guarda lo que estuviera pendiente, para no leer una versión anterior a los últimos toques.
    const pendiente = guardarYa();
    S.obra = id; S.mio = null; S.error = ""; S.estado = ""; S.borrar = false;
    const h = X.hoja();
    h.dataset.modo = "etiquetas";
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">${S.tipo === "a" ? "Avisos de contenido" : "Temáticas"}</h2><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo" id="ev-cuerpo"></div>
      <div class="hoja__pie"><button class="boton" type="button" data-accion="cerrar-hoja">Listo</button></div>`;
    pintarHoja();
    eventos(h);
    if (!h.open) h.showModal();
    pendiente.finally(cargarMio);
  }

  function pintarHoja(foco) {
    const h = X.hoja(); if (!h.open && h.dataset.modo !== "etiquetas") return;
    const cuerpo = h.querySelector("#ev-cuerpo"); if (!cuerpo) return;
    const o = X.E.porId.get(S.obra); if (!o) return;
    const arriba = cuerpo.scrollTop;
    const V = (X.E.votos && X.E.votos.obras && X.E.votos.obras[o.id]) || {};
    const listo = !!S.mio;
    let acceso = "";
    if (!X.conSesion()) {
      acceso = X.guardar.leer("cuenta", false)
        ? `<p class="resumen">Cargando tu cuenta…</p>`
        : `<div class="cuenta-aviso ev-acceso"><p>Para votar, entra con tu cuenta de Google. Solo publicamos los recuentos, nunca quién ha votado.</p>
            <button class="boton" type="button" data-accion="cuenta-entrar">${esc(X.textoEntrar())}</button></div>`;
    } else if (!listo) {
      acceso = `<p class="resumen">${S.error ? esc(S.error) : "Cargando tus votos…"}</p>`;
    } else if (!puedeVotar(o.id)) {
      acceso = `<div class="cuenta-aviso ev-acceso"><p>Has votado ${MAX_DIA} obras hoy, el máximo diario. Mañana podrás seguir. Lo que ya has votado se queda guardado.</p></div>`;
    }
    const tags = etiquetas(o);
    const fecha = X.E.votos && X.E.votos.generado
      ? new Date(X.E.votos.generado).toLocaleDateString("es-ES", { day: "numeric", month: "long" }) : "";
    cuerpo.innerHTML = `
      <p class="ev-intro">${S.tipo === "a"
        ? `¿Encajan estos avisos con <b>${esc(o.titulo)}</b>? Dinos si alguno sobra y sugiere los que faltan.`
        : `¿Encajan estas temáticas con <b>${esc(o.titulo)}</b>? Dinos si alguna sobra y sugiere las que faltan.`} El equipo lo revisa antes de cambiar la ficha.</p>
      ${acceso}
      <section class="ev-grupo">${S.tipo === "a"
        ? `${tags.a.length ? "" : '<p class="resumen">Esta ficha no tiene avisos. Si echas alguno en falta, sugiérelo.</p>'}${bloque("a", tags.a, V, listo)}`
        : `${tags.t.length ? "" : '<p class="resumen">Esta ficha no tiene temáticas. Si echas alguna en falta, sugiérela.</p>'}${bloque("t", tags.t, V, listo)}`}</section>
      <p class="resumen ev-pie">${fecha ? `Recuentos del ${esc(fecha)}: se actualizan cada noche, así que tu voto se suma mañana.` : "Los recuentos se actualizan cada noche, así que tu voto se suma mañana."}</p>
      <p class="resumen ev-estado" id="ev-estado" aria-live="polite">${esc(S.estado)}</p>
      ${listo && (S.mio.encaja.size || S.mio.sobra.size || S.mio.nuevas.size) ? `<p class="ev-borrar"><button class="enlace-suave boton-texto" type="button" data-ev-borrar>${S.borrar
        ? "Pulsa otra vez: se borran todos tus votos y sugerencias de esta obra"
        : "Borrar todos mis votos de esta obra"}</button><span class="resumen">Incluye los de temáticas y los de avisos.</span></p>` : ""}`;
    cuerpo.scrollTop = arriba;
    if (foco) { const b = cuerpo.querySelector(`[data-ev="${foco.ev}"][data-k="${CSS.escape(foco.k)}"]`); if (b) b.focus(); }
  }

  function textoPermiso(tipo) {
    const c = S.conf || {}, v = Math.min(c.valoraciones || 0, VALORAR_PARA_NUEVAS);
    return `Puedes elegir ${tipo === "t" ? "temáticas" : "avisos"} de la lista. Para sugerir ${tipo === "t" ? "una que no esté" : "uno que no esté"}, propón una obra (${c.propuso ? "hecho ✓" : "todavía no"}) y valora ${VALORAR_PARA_NUEVAS} (llevas ${v}). Se actualiza cada noche.`;
  }
  function bloque(tipo, nombres, V, listo) {
    const dis = listo && puedeVotar(S.obra) ? "" : "disabled";
    const cuenta = V[tipo] || {};
    const mio = S.mio;
    const filas = nombres.map((n) => {
      const k = `${tipo}:${n}`;
      const [si, no] = cuenta[n] || [0, 0], total = si + no;
      const voto = mio ? (mio.encaja.has(k) ? "si" : mio.sobra.has(k) ? "no" : "") : "";
      return `<li class="voto">
        <div class="voto__texto"><span class="voto__nombre">${esc(n)}</span>
          <span class="voto__cuenta">${total ? `${si} encaja · ${no} sobra` : "Sin votos todavía"}</span>
          ${total ? `<span class="voto__barra" aria-hidden="true"><span style="width:${Math.round((si * 100) / total)}%"></span></span>` : ""}</div>
        <div class="voto__botones" role="group" aria-label="${esc(n)}">
          <button class="voto__b" type="button" data-ev="si" data-k="${esc(k)}" aria-pressed="${voto === "si"}" ${dis}><span aria-hidden="true">👍</span> Encaja</button>
          <button class="voto__b voto__b--no" type="button" data-ev="no" data-k="${esc(k)}" aria-pressed="${voto === "no"}" ${dis}><span aria-hidden="true">👎</span> Sobra</button>
        </div></li>`;
    }).join("");

    // Sugeridas: las publicadas anoche (de cualquiera) + las mías, juntas por nombre
    const sug = new Map();
    Object.entries(V["s" + tipo] || {}).filter(([n]) => valido(n)).forEach(([n, c]) => sug.set(sin(n), { n, c, mia: false, k: `${tipo}:${n}` }));
    if (mio) mio.nuevas.forEach((k) => {
      if (!k.startsWith(tipo + ":") || !claveValida(k)) return;
      const x = sug.get(sin(k.slice(2)));
      if (x) { x.mia = true; x.k = k; } else sug.set(sin(k.slice(2)), { n: k.slice(2), c: 0, mia: true, k });
    });
    const sugeridas = [...sug.values()].sort((a, b) => b.c - a.c || a.n.localeCompare(b.n, "es")).map((x) => `<li class="voto voto--sugerida">
        <div class="voto__texto"><span class="voto__nombre">${esc(x.n)}</span>
          <span class="voto__cuenta">${x.c ? (x.c === 1 ? "1 persona la echa en falta" : `${x.c} personas la echan en falta`) : "Tu sugerencia"}</span></div>
        <div class="voto__botones">${x.c
          ? `<button class="voto__b" type="button" data-ev="yo" data-k="${esc(x.k)}" aria-pressed="${x.mia}" ${dis}>${x.mia ? "✓ Yo también" : "Yo también"}</button>`
          : `<button class="voto__b" type="button" data-ev="yo" data-k="${esc(x.k)}" aria-pressed="true" aria-label="Quitar mi sugerencia ${esc(x.n)}" ${dis}>✕ Quitar</button>`}</div></li>`).join("");

    const ya = new Set(nombres.map(sin));
    const opciones = catalogo(tipo).filter((n) => !ya.has(sin(n))).map((n) => `<option value="${esc(n)}">`).join("");
    return `${filas ? `<ul class="votos">${filas}</ul>` : ""}
      ${sugeridas ? `<h4 class="ev-sub">Sugeridas por la comunidad</h4><ul class="votos">${sugeridas}</ul>` : ""}
      <form class="ev-nueva" data-ev-form="${tipo}">
        <label for="ev-nueva-${tipo}">¿Falta ${tipo === "t" ? "alguna temática" : "algún aviso"}?</label>
        <div class="ev-nueva__fila"><input class="campo" id="ev-nueva-${tipo}" list="ev-dl-${tipo}" maxlength="40" autocomplete="off"
          placeholder="${tipo === "t" ? "Escribe o elige una temática" : "Escribe o elige un aviso"}" ${dis}>
          <button class="boton boton--claro" type="submit" ${dis}>Sugerir</button></div>
        <datalist id="ev-dl-${tipo}">${opciones}</datalist>
        ${listo && !puedeNuevas() ? `<p class="resumen ev-permiso">${textoPermiso(tipo)}</p>` : ""}
      </form>`;
  }

  async function cargarMio() {
    const f = fb();
    if (!f) { S.mio = null; S.uid = null; pintarHoja(); return; }
    if (S.uid !== f.uid()) { S.mio = null; S.uid = f.uid(); }
    if (S.mio) return;
    const turno = (S.turno = (S.turno || 0) + 1);   // solo vale la última lectura (si se abre otra obra entretanto)
    S.error = "";
    const obra = S.obra;
    try {
      const [d, l, c] = await Promise.all([
        f.F.getDoc(refSug(f, obra)),
        f.F.getDoc(refLim(f)).catch(() => null),
        S.conf && S.confUid === f.uid() ? null : f.F.getDoc(refConf(f)).catch(() => null),
      ]);
      if (turno !== S.turno || S.obra !== obra) return;
      if (l) { const x = l.exists() ? l.data() : {}; S.lim = { dia: diaDe(x.ts), obras: new Set(x.obras || []) }; }
      if (c) { S.confUid = f.uid(); S.conf = c.exists() ? c.data() : { propuso: false, valoraciones: 0, nuevas: false }; }
      const x = d.exists() ? d.data() : {};
      S.mio = { encaja: new Set(x.encaja || []), sobra: new Set(x.sobra || []), nuevas: new Set(x.nuevas || []) };
    } catch (e) {
      if (turno !== S.turno) return;
      console.warn("[etiquetas]", e);
      S.error = "No hemos podido leer tus votos. Cierra y vuelve a abrir para intentarlo de nuevo.";
    }
    pintarHoja();
  }

  function cambiado(foco) {
    S.sucio = true; S.estado = "Guardando…";
    clearTimeout(S.t); S.t = setTimeout(guardarYa, 1200);
    pintarHoja(foco);
  }

  // Guarda ya lo pendiente. Devuelve la promesa del guardado en curso (abrir() la espera antes de volver a leer).
  function guardarYa() {
    clearTimeout(S.t); S.t = null;
    if (!S.sucio || !S.mio) return S.guardando || Promise.resolve();
    S.guardando = guardar().finally(() => { S.guardando = null; });
    return S.guardando;
  }
  async function guardar() {
    const f = fb(); if (!f) return;
    const obra = S.obra, m = S.mio;
    S.sucio = false;
    try {
      if (!m.encaja.size && !m.sobra.size && !m.nuevas.size) await f.F.deleteDoc(refSug(f, obra));
      else {
        const datos = { obra, uid: f.uid(), encaja: [...m.encaja], sobra: [...m.sobra], nuevas: [...m.nuevas], actualizado: f.F.serverTimestamp() };
        const escribir = async () => {
          const hoy = new Set(obrasDeHoy()); hoy.add(obra);
          const b = f.F.writeBatch(f.db);
          b.set(refSug(f, obra), datos);
          b.set(refLim(f), { ts: f.F.serverTimestamp(), obras: [...hoy] });
          await b.commit();
          S.lim = { dia: hoyUTC(), obras: hoy };
        };
        try { await escribir(); }
        catch (e) {
          // Puede que el día del servidor no sea el de este dispositivo, o que se haya votado desde otro: se relee y
          // se intenta una vez más.
          const l = await f.F.getDoc(refLim(f)); const x = l.exists() ? l.data() : {};
          S.lim = { dia: diaDe(x.ts), obras: new Set(x.obras || []) };
          if (!puedeVotar(obra)) { S.limite = true; throw Object.assign(new Error("límite"), { limite: true }); }
          await escribir();
        }
      }
      if (S.obra === obra) S.estado = "Guardado. ¡Gracias!";
    } catch (e) {
      console.warn("[etiquetas]", e);
      if (S.obra === obra) {
        S.sucio = !e.limite;
        S.estado = e.limite ? `Has votado ${MAX_DIA} obras hoy, el máximo diario. Mañana podrás seguir.` : "No se ha podido guardar. Comprueba tu conexión y vuelve a tocar.";
        if (e.limite) { pintarHoja(); return; }
      }
      else X.toast("No se ha podido guardar tu último voto.");
    }
    const el = document.getElementById("ev-estado"); if (el) el.textContent = S.estado;
  }

  // Borra el documento de esta persona para esta obra (temáticas y avisos). Pide confirmación con un segundo toque.
  async function borrarMios() {
    if (!S.mio) return;
    if (!S.borrar) {
      S.borrar = true; pintarHoja();
      clearTimeout(S.tb); S.tb = setTimeout(() => { if (S.borrar) { S.borrar = false; pintarHoja(); } }, 5000);
      return;
    }
    const f = fb(); if (!f) return;
    clearTimeout(S.t); clearTimeout(S.tb); S.t = null; S.sucio = false; S.borrar = false;
    const obra = S.obra;
    try {
      await f.F.deleteDoc(refSug(f, obra));
      if (S.obra === obra) { S.mio = { encaja: new Set(), sobra: new Set(), nuevas: new Set() }; S.estado = "Hemos borrado tus votos de esta obra."; }
    } catch (e) {
      console.warn("[etiquetas]", e);
      S.estado = "No se han podido borrar. Comprueba tu conexión e inténtalo de nuevo.";
    }
    pintarHoja();
  }

  function eventos(h) {
    if (h.dataset.evListo) return;
    h.dataset.evListo = "1";
    h.addEventListener("click", (e) => {
      if (h.dataset.modo !== "etiquetas") return;
      if (e.target.closest("[data-ev-borrar]")) { borrarMios(); return; }
      const b = e.target.closest("[data-ev]"); if (!b || b.disabled || !S.mio) return;
      const k = b.dataset.k, m = S.mio;
      if (b.dataset.ev === "si") { if (m.encaja.has(k)) m.encaja.delete(k); else { m.encaja.add(k); m.sobra.delete(k); } }
      else if (b.dataset.ev === "no") { if (m.sobra.has(k)) m.sobra.delete(k); else { m.sobra.add(k); m.encaja.delete(k); } }
      else if (b.dataset.ev === "yo") {
        if (m.nuevas.has(k)) m.nuevas.delete(k);
        else if (m.nuevas.size >= MAX_NUEVAS) { X.toast(`Puedes sugerir hasta ${MAX_NUEVAS} etiquetas por obra.`); return; }
        else m.nuevas.add(k);
      }
      cambiado({ ev: b.dataset.ev, k });
    });
    h.addEventListener("submit", (e) => {
      if (h.dataset.modo !== "etiquetas") return;
      const f = e.target.closest("[data-ev-form]"); if (!f) return;
      e.preventDefault();
      if (!S.mio) return;
      const tipo = f.dataset.evForm, campo = f.querySelector("input");
      const nombre = limpiarNombre(tipo, campo.value);
      if (nombre === null) { X.toast("Usa solo letras, números, espacios y signos básicos (máximo 40).", 3500); campo.focus(); return; }
      if (!nombre) { campo.focus(); return; }
      const o = X.E.porId.get(S.obra);
      if (etiquetas(o)[tipo].some((n) => sin(n) === sin(nombre))) { X.toast(`«${nombre}» ya está en la ficha: vota si encaja o sobra.`, 3500); return; }
      const k = `${tipo}:${nombre}`;
      if ([...S.mio.nuevas].some((x) => nk(x) === nk(k))) { X.toast("Ya la habías sugerido."); return; }
      if (S.mio.nuevas.size >= MAX_NUEVAS) { X.toast(`Puedes sugerir hasta ${MAX_NUEVAS} etiquetas por obra.`); return; }
      if (!enCatalogo(tipo, nombre) && !puedeNuevas()) { X.toast(`«${nombre}» no está en la lista. ${textoPermiso(tipo).split(". ").slice(1).join(". ")}`, 6000); campo.focus(); return; }
      if (!puedeVotar(S.obra)) { X.toast(`Has votado ${MAX_DIA} obras hoy, el máximo diario.`); return; }
      S.mio.nuevas.add(k);
      X.toast(enCatalogo(tipo, nombre) ? `Sugerida: «${nombre}»` : `Sugerida: «${nombre}» (${NUEVA[tipo]}: la revisará el equipo)`, 3000);
      cambiado();
      const c = document.getElementById("ev-nueva-" + tipo); if (c) c.focus();
    });
    h.addEventListener("close", () => { if (h.dataset.modo === "etiquetas" && S.sucio) guardarYa(); });
  }

  // =====================================================================================================
  // Pantalla #/revision (solo el equipo)
  // =====================================================================================================
  async function revision(vista, ctx) {
    X = ctx; R.vista = vista;
    if (!X.conSesion()) {
      R.uid = null; parar();
      vista.innerHTML = `<div class="revision"><h1 class="revision__titulo">Revisar temáticas y avisos</h1>
        ${X.guardar.leer("cuenta", false) ? '<p class="cargando">Cargando tu cuenta…</p>'
          : `<p style="margin-bottom:1rem">Esta pantalla es para el equipo. Entra con tu cuenta de Google.</p><button class="boton" type="button" data-accion="cuenta-entrar">${esc(X.textoEntrar())}</button>`}</div>`;
      return;
    }
    const f = fb(); if (!f) return;
    R.uid = f.uid();
    vista.innerHTML = '<p class="cargando">Cargando los votos…</p>';
    try {
      const eq = await f.F.getDoc(f.F.doc(f.db, "entornos", f.entorno, "equipo", f.uid()));
      if (!eq.exists()) {
        X.guardar.escribir("equipo", false);
        vista.innerHTML = `<div class="revision"><h1 class="revision__titulo">Revisar temáticas y avisos</h1>
          <p style="margin-bottom:.75rem">Esta pantalla es solo para el equipo y tu cuenta todavía no está dada de alta.</p>
          <p class="resumen" style="margin-bottom:.5rem">Para darla de alta, en la consola de Firebase → Firestore → <code>entornos/${esc(f.entorno)}/equipo</code>, crea un documento con este identificador (sin campos):</p>
          <p><code class="revision__uid">${esc(f.uid())}</code> <button class="boton boton--claro" type="button" data-accion="copiar-enlace" data-url="${esc(f.uid())}">Copiar</button></p></div>`;
        return;
      }
      X.guardar.escribir("equipo", true);
    } catch (e) {
      console.warn("[etiquetas]", e);
      vista.innerHTML = '<div class="vacio"><p>No hemos podido comprobar si eres del equipo. Revisa tu conexión y recarga.</p></div>';
      return;
    }
    R.pestana = /[?&]ver=valoraciones\b/.test(location.hash) ? "valoraciones" : "etiquetas";
    escuchar(f);
    eventosRevision(vista);
  }

  function parar() { R.unsub.forEach((u) => { try { u(); } catch { /* nada */ } }); R.unsub = []; R.listo = {}; }
  function escuchar(f) {
    parar();
    const col = (n) => f.F.collection(f.db, "entornos", f.entorno, n);
    const fallo = (que) => (e) => {
      console.warn("[revision]", que, e);
      if (que === "valoraciones") { R.errVal = "No se pueden leer las valoraciones: faltan las reglas nuevas de Firestore (bloque «valoraciones» con lectura para el equipo)."; R.listo.val = true; }
      else { R.errEt = "No hemos podido leer los votos de temáticas y avisos. Comprueba que las reglas de Firestore están publicadas."; R.listo.sug = R.listo.rev = true; }
      pintarTodo();
    };
    R.errVal = ""; R.errEt = "";
    const completo = R.recargar; R.recargar = false;
    const sigue = (nombre, cb) => seguir(f, nombre, cb, completo, fallo(nombre))
      .then((u) => { if (R.uid === f.uid() && location.hash.startsWith("#/revision")) R.unsub.push(u); else u(); }).catch(fallo(nombre));
    sigue("sugerencias", (docs) => { R.docs = docs; R.listo.sug = true; pintarTodo(); });
    R.unsub.push(f.F.onSnapshot(col("revision"), (s) => { R.rev = new Map(s.docs.map((d) => [Number(d.id), d.data()])); R.listo.rev = true; pintarTodo(); }, fallo("revision")));
    sigue("valoraciones", (docs) => { R.val = docs; R.listo.val = true; R.errVal = ""; pintarTodo(); });
  }
  // Lectura incremental (capacidad): antes, abrir la Revisión leía TODAS las sugerencias y valoraciones cada vez (una
  // lectura de Firebase por documento). Ahora se guarda una copia en este dispositivo y solo se escucha lo que ha
  // cambiado desde la última vez (where actualizado > …). Una vez por semana, o con «Volver a leer todo», se lee
  // todo otra vez: así se recogen también los documentos borrados (quitar votos, borrar cuenta) que no se ven cambiar.
  const SEMANA = 7 * 864e5;
  const msDe = (t) => (!t ? 0 : t.toMillis ? t.toMillis() : t.seconds ? t.seconds * 1000 : typeof t === "string" && !isNaN(Date.parse(t)) ? Date.parse(t) : 0);
  const limpio = (v) => { const o = { ...v, _t: msDe(v.actualizado) }; delete o.actualizado; return o; };
  async function seguir(f, nombre, alCambiar, completo, alFallar) {
    const clave = `revision.${f.entorno}.${f.uid()}.${nombre}`;
    let c = completo ? null : X.guardar.leer(clave, null);
    const col = f.F.collection(f.db, "entornos", f.entorno, nombre);
    if (!c || !c.docs || Date.now() - (c.lleno || 0) > SEMANA) {
      const s = await f.F.getDocs(col);
      c = { lleno: Date.now(), docs: {} };
      s.docs.forEach((d) => { c.docs[d.id] = limpio(d.data()); });
    }
    const guardarC = () => { try { X.guardar.escribir(clave, c); } catch { /* sin sitio: se leerá todo la próxima vez */ } };
    guardarC();
    alCambiar(Object.values(c.docs));
    const ultimo = Object.values(c.docs).reduce((m, v) => Math.max(m, v._t || 0), 0);
    const desde = f.F.Timestamp.fromMillis(Math.max(0, ultimo - 120000));   // 2 min de margen por los relojes
    return f.F.onSnapshot(f.F.query(col, f.F.where("actualizado", ">", desde)), (s) => {
      s.docChanges().forEach((ch) => {
        if (ch.type === "removed") delete c.docs[ch.doc.id];
        else c.docs[ch.doc.id] = limpio(ch.doc.data());
      });
      guardarC();
      alCambiar(Object.values(c.docs));
    }, alFallar);
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-rev-recargar]")) return;
    const f = fb(); if (!f) return;
    R.recargar = true; R.listo = {}; escuchar(f); pintarTodo();
  });
  // Al salir de #/revision se deja de escuchar (no gasta lecturas de Firebase).
  window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#/revision")) parar(); });

  function pintarTodo() {
    if (!R.vista || !R.vista.isConnected || !location.hash.startsWith("#/revision")) return;
    // Si alguien está escribiendo el nombre de una etiqueta nueva, se espera a que termine para no borrárselo.
    const activo = document.activeElement;
    if (activo && R.vista.contains(activo) && activo.matches("input")) { R.pendiente = true; return; }
    R.pendiente = false;
    const f = fb();
    const tab = (id, texto) => `<button class="chip" type="button" role="tab" id="rev-tab-${id}" aria-selected="${R.pestana === id}" aria-controls="rev-panel" data-rev-tab="${id}">${texto}</button>`;
    const listo = R.pestana === "valoraciones" ? R.listo.val : R.listo.sug && R.listo.rev;
    R.vista.innerHTML = `<div class="revision">
      <h1 class="revision__titulo">Revisión</h1>
      <div class="rev-pestanas chips" role="tablist" aria-label="Qué revisar">${tab("etiquetas", "Temáticas y avisos")}${tab("valoraciones", "Valoraciones")}</div>
      <p class="resumen rev-recargar">Se actualiza solo con lo nuevo. <button class="enlace-suave boton-texto" type="button" data-rev-recargar>Volver a leer todo</button> (gasta más lecturas; hazlo si algo no cuadra).</p>
      <p class="resumen">Entorno ${esc(f ? f.entorno.toUpperCase() : "")} · se actualiza solo, al momento. En las fichas, los recuentos cambian cada noche.</p>
      <div id="rev-panel" role="tabpanel" aria-labelledby="rev-tab-${R.pestana}">${!listo ? '<p class="cargando">Cargando…</p>'
        : R.pestana === "valoraciones" ? cuerpoValoraciones() : cuerpoEtiquetas()}</div></div>`;
  }

  // Junta los votos de todas por obra: misma cuenta que tools/contar_votos.py
  function agrupar() {
    const porObra = new Map();
    R.docs.forEach((d) => {
      const o = X.E.porId.get(d.obra); if (!o) return;
      if (!porObra.has(o.id)) porObra.set(o.id, { o, items: new Map() });
      const g = porObra.get(o.id), tags = etiquetas(o);
      const item = (k) => {
        if (!claveValida(k)) return null;
        const tipo = k.slice(0, 1), clave = nk(k);
        if (!g.items.has(clave)) {
          const actual = tags[tipo] && tags[tipo].find((n) => sin(n) === sin(k.slice(2)));
          g.items.set(clave, { clave, tipo, enObra: !!actual, nombre: actual || k.slice(2), si: 0, no: 0, pide: 0, formas: new Map() });
        }
        return g.items.get(clave);
      };
      (d.encaja || []).forEach((k) => { const x = item(k); if (x && x.enObra) x.si++; });
      (d.sobra || []).forEach((k) => { const x = item(k); if (x && x.enObra) x.no++; });
      (d.nuevas || []).forEach((k) => {
        const x = item(k);
        if (!x) return;
        if (x.enObra) x.si++;       // ya está en la ficha: cuenta como que encaja
        else { x.pide++; x.formas.set(k.slice(2), (x.formas.get(k.slice(2)) || 0) + 1); }
      });
    });
    porObra.forEach((g, id) => {
      const rev = R.rev.get(id) || {};
      g.items.forEach((x) => {
        if (!x.enObra && x.formas.size) x.nombre = [...x.formas].sort((a, b) => b[1] - a[1] || mayus(b[0]) - mayus(a[0]))[0][0];   // empate: la que empieza en mayúscula
        x.decision = (rev.decisiones || {})[x.clave] || "";
        x.nombreFinal = (rev.nombres || {})[x.clave] || x.nombre;
        x.nueva = !x.enObra && !enCatalogo(x.tipo, x.nombreFinal);
      });
    });
    return porObra;
  }

  function senalItem(x) {
    const cfg = X.CFG.votarEtiquetas || {}, n = x.si + x.no;
    if (!x.enObra || n < (cfg.minimo || 5)) return "";
    if (x.no > x.si && x.decision !== "mantener") return '<span class="rev-senal rev-senal--duda">En duda en la ficha</span>';
    if (x.si / n >= (cfg.confirmada || 0.75)) return '<span class="rev-senal">Confirmada en la ficha</span>';
    return "";
  }

  function cuerpoEtiquetas() {
    if (R.errEt) return `<div class="vacio"><p>${esc(R.errEt)}</p></div>`;
    const porObra = agrupar();
    const pendientes = [], exportar = [], decididas = [];
    porObra.forEach((g) => g.items.forEach((x) => {
      const r = { g, x };
      if (x.enObra) {
        if (x.decision === "quitar") exportar.push(r);
        else if (x.decision === "mantener") decididas.push(r);
        else if (x.no > 0) pendientes.push(r);
      } else if (x.pide > 0) {
        if (x.decision === "anadir") exportar.push(r);
        else if (x.decision === "descartar") decididas.push(r);
        else if (!x.decision) pendientes.push(r);
      }
    }));
    const peso = (r) => (r.x.enObra ? r.x.no * 2 - r.x.si : r.x.pide * 2);
    const porFicha = (lista) => {
      const m = new Map();
      lista.sort((a, b) => peso(b) - peso(a)).forEach((r) => { if (!m.has(r.g.o.id)) m.set(r.g.o.id, { o: r.g.o, filas: [] }); m.get(r.g.o.id).filas.push(r); });
      return [...m.values()];
    };
    const fila = (r, modo) => {
      const { x, g } = r, id = g.o.id, nombreTipo = NOMBRE[x.tipo];
      const datos = `data-obra="${id}" data-clave="${esc(x.clave)}"`;
      let texto, botones;
      if (x.enObra) {
        texto = `<span class="rev-item__nombre">${esc(x.nombre)}</span> <span class="rev-item__tipo">${nombreTipo}</span>
          <span class="rev-item__cuenta">${x.si} encaja · ${x.no} sobra</span>${senalItem(x)}`;
        botones = modo === "pendiente"
          ? `<button class="boton boton--claro" type="button" data-rev="quitar" ${datos}>Quitar de la ficha</button><button class="boton boton--claro" type="button" data-rev="mantener" ${datos}>Se queda</button>`
          : `<span class="rev-item__decision">${x.decision === "quitar" ? "Se quitará" : "Se queda"}</span><button class="boton-texto enlace-suave" type="button" data-rev="" ${datos}>Deshacer</button>`;
      } else {
        const nombre = modo === "pendiente" && !enCatalogo(x.tipo, x.nombre)
          ? `<input class="campo rev-item__campo" value="${esc(x.nombreFinal)}" maxlength="40" aria-label="Nombre (${NUEVA[x.tipo]})" data-rn="${esc(x.clave)}" data-obra="${id}">`
          : `<span class="rev-item__nombre">${esc(x.nombreFinal)}</span>`;
        texto = `${nombre} <span class="rev-item__tipo">${x.nueva ? NUEVA[x.tipo] : `añadir ${nombreTipo}`}</span>
          <span class="rev-item__cuenta">${x.pide === 1 ? "1 persona la pide" : `${x.pide} personas la piden`}</span>`;
        botones = modo === "pendiente"
          ? `<button class="boton boton--claro" type="button" data-rev="anadir" ${datos}>Añadir</button><button class="boton boton--claro" type="button" data-rev="descartar" ${datos}>Descartar</button>`
          : `<span class="rev-item__decision">${x.decision === "anadir" ? "Se añadirá" : "Descartada"}</span><button class="boton-texto enlace-suave" type="button" data-rev="" ${datos}>Deshacer</button>`;
      }
      return `<li class="rev-item"><div class="rev-item__texto">${texto}</div><div class="rev-item__botones">${botones}</div></li>`;
    };
    const fichas = (lista, modo) => porFicha(lista).map((b) => `<div class="rev-obra">
        <h3><a class="enlace-suave" href="#/obra/${b.o.id}">${esc(b.o.titulo)}</a> <span class="resumen">· id ${b.o.id}</span></h3>
        <ul class="rev-items">${b.filas.map((r) => fila(r, modo)).join("")}</ul></div>`).join("");
    const personas = new Set(R.docs.map((d) => d.uid)).size;
    R.exportar = exportar;
    return `<p class="resumen" style="margin-bottom:1rem">${R.docs.length} ${R.docs.length === 1 ? "ficha votada" : "fichas votadas"} por ${personas} ${personas === 1 ? "persona" : "personas"}.</p>
      <section class="bloque"><h2>Por revisar (${pendientes.length})</h2>
        ${pendientes.length ? fichas(pendientes, "pendiente") : '<p class="resumen">No hay nada pendiente. 🎉</p>'}</section>
      <section class="bloque"><h2>Listo para cambiar en las fichas (${exportar.length})</h2>
        ${exportar.length ? `<p style="margin-bottom:.75rem">Descarga el archivo, súbelo a Safoteca-datos → <b>ediciones/</b> y lanza la acción «Editar obras» (primero en «simular»). Cuando mergees el PR, estas filas desaparecen solas de aquí.</p>
          <p style="margin-bottom:1rem"><button class="boton" type="button" data-rev-exportar>Descargar para «Editar obras»</button></p>${fichas(exportar, "hecha")}`
          : '<p class="resumen">Cuando decidas quitar o añadir alguna etiqueta, aparecerá aquí para descargarla.</p>'}</section>
      ${decididas.length ? `<details class="bloque"><summary><h2 style="display:inline">Ya decididas (${decididas.length})</h2></summary>
        <p class="resumen" style="margin:.5rem 0 1rem">Las que se quedan dejan de salir «en duda» en la ficha. Las descartadas no se enseñan como sugerencia.</p>${fichas(decididas, "hecha")}</details>` : ""}`;
  }

  // ---------- Pestaña «Valoraciones» (liras) ----------
  // Por obra: media, nº de valoraciones, si ya se ve en la ficha y cómo se reparten (de media lira a 5).
  // Nunca se enseña quién ha valorado. Misma cuenta que tools/contar_votos.py.
  const LIRA = (p) => `<span class="lira" style="--p:${p}%;--w:20px"><i></i><b></b></span>`;
  const lirasMedia = (m) => { const x = Math.round(m * 2) / 2; return [1, 2, 3, 4, 5].map((i) => LIRA(x >= i ? 100 : x >= i - 0.5 ? 50 : 0)).join(""); };
  const dec = (x) => x.toLocaleString("es-ES", { maximumFractionDigits: 1 });
  function agruparValoraciones() {
    const m = new Map();
    R.val.forEach((d) => {
      const o = X.E.porId.get(d.obra), p = d.puntos;
      if (!o || !Number.isInteger(p) || p < 1 || p > 10) return;
      if (!m.has(o.id)) m.set(o.id, { o, n: 0, suma: 0, reparto: Array(10).fill(0) });
      const g = m.get(o.id); g.n++; g.suma += p; g.reparto[p - 1]++;
    });
    return [...m.values()].map((g) => ({ ...g, media: Math.round((g.suma / g.n / 2) * 10) / 10 }))
      .sort((a, b) => b.n - a.n || b.media - a.media || a.o.titulo.localeCompare(b.o.titulo, "es"));
  }
  function cuerpoValoraciones() {
    if (R.errVal) return `<div class="vacio"><p>${esc(R.errVal)}</p></div>`;
    const lista = agruparValoraciones(), minimo = (X.CFG.valorar && X.CFG.valorar.minimo) || 3;
    R.exportarVal = lista;
    const personas = new Set(R.val.map((d) => d.uid)).size;
    if (!lista.length) return '<p class="resumen">Todavía no hay ninguna valoración con liras.</p>';
    const filas = lista.map((g) => {
      const max = Math.max(...g.reparto);
      const barras = g.reparto.map((c, i) => `<span class="rev-barra" title="${dec((i + 1) / 2)} ${i === 1 ? "lira" : "liras"}: ${c}" style="--h:${max ? Math.max(c ? 8 : 0, Math.round((c / max) * 100)) : 0}%"></span>`).join("");
      const texto = g.reparto.map((c, i) => (c ? `${dec((i + 1) / 2)}: ${c}` : "")).filter(Boolean).join(", ");
      const ficha = g.n >= minimo ? '<span class="rev-senal">Se ve en la ficha</span>'
        : `<span class="rev-senal rev-senal--gris">Falta${minimo - g.n === 1 ? "" : "n"} ${minimo - g.n} para verse</span>`;
      return `<li class="rev-item rev-val">
        <div class="rev-item__texto"><a class="enlace-suave rev-item__nombre" href="#/obra/${g.o.id}">${esc(g.o.titulo)}</a> <span class="rev-item__tipo">id ${g.o.id}</span></div>
        <div class="rev-val__datos"><span class="liras" aria-hidden="true">${lirasMedia(g.media)}</span><b>${dec(g.media)}</b>
          <span class="rev-item__cuenta">${g.n} ${g.n === 1 ? "valoración" : "valoraciones"}</span>${ficha}</div>
        <div class="rev-reparto" role="img" aria-label="Reparto: ${esc(texto)}">${barras}</div></li>`;
    }).join("");
    return `<p class="resumen" style="margin-bottom:1rem">${R.val.length} ${R.val.length === 1 ? "valoración" : "valoraciones"} de ${personas} ${personas === 1 ? "persona" : "personas"} en ${lista.length} ${lista.length === 1 ? "obra" : "obras"}. La media sale en la ficha a partir de ${minimo} valoraciones.</p>
      <p style="margin-bottom:1rem"><button class="boton boton--claro" type="button" data-rev-exportar-val>Descargar las valoraciones (CSV)</button></p>
      <ul class="rev-items">${filas}</ul>
      <p class="resumen" style="margin-top:.75rem">Las barras de cada obra van de media lira (izquierda) a 5 liras (derecha).</p>`;
  }
  function exportarValoraciones() {
    const cab = ["ID", "Obra", "Media", "Valoraciones", ...Array.from({ length: 10 }, (_, i) => `${dec((i + 1) / 2)} ${i === 1 ? "lira" : "liras"}`)];
    const filas = [cab, ...(R.exportarVal || []).map((g) => [g.o.id, g.o.titulo, dec(g.media), g.n, ...g.reparto])];
    descargarCSV(filas, "valoraciones");
  }

  async function decidir(obra, clave, valor) {
    const f = fb(); if (!f) return;
    const actual = R.rev.get(obra) || { decisiones: {}, nombres: {} };
    const nuevo = { decisiones: { ...(actual.decisiones || {}) }, nombres: { ...(actual.nombres || {}) } };
    if (valor) nuevo.decisiones[clave] = valor; else delete nuevo.decisiones[clave];
    const campo = R.vista.querySelector(`[data-rn="${CSS.escape(clave)}"][data-obra="${obra}"]`);
    if (campo && valor === "anadir") {
      const n = limpiarNombre(clave.slice(0, 1), campo.value);
      if (!n) { X.toast(n === null ? "Usa solo letras, números, espacios y signos básicos (máximo 40)." : "Escribe el nombre de la etiqueta."); pintarTodo(); return; }
      nuevo.nombres[clave] = n;
    }
    if (!valor) delete nuevo.nombres[clave];
    try {
      await f.F.setDoc(f.F.doc(f.db, "entornos", f.entorno, "revision", String(obra)), { ...nuevo, actualizado: f.F.serverTimestamp() });
      R.rev.set(obra, nuevo);
      pintarTodo();
    } catch (e) { console.warn("[etiquetas]", e); X.toast("No se ha podido guardar la decisión."); }
  }

  function exportar() {
    const filas = [["ID", "Obra", "Qué cambiar", "Valor nuevo"]];
    (R.exportar || []).forEach(({ g, x }) => {
      const t = x.tipo === "t" ? "temática" : "aviso";
      const que = x.enObra ? `Quitar ${t}` : x.nueva ? (x.tipo === "t" ? "Añadir temática nueva" : "Añadir aviso nuevo") : `Añadir ${t}`;
      filas.push([g.o.id, g.o.titulo, que, x.enObra ? x.nombre : x.nombreFinal]);
    });
    descargarCSV(filas, "etiquetas_votadas");
    X.toast(`Descargado: ${filas.length - 1} ${filas.length === 2 ? "cambio" : "cambios"}`);
  }
  function descargarCSV(filas, nombre) {
    const csv = "\ufeff" + filas.map((r) => r.map((c) => {
      let s = String(c);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;      // que Excel nunca lo trate como fórmula
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\r\n") + "\r\n";
    const hoy = new Date(), dd = (n) => String(n).padStart(2, "0");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `${nombre}_${hoy.getFullYear()}${dd(hoy.getMonth() + 1)}${dd(hoy.getDate())}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function eventosRevision(vista) {
    if (vista.dataset.revListo) return;
    vista.dataset.revListo = "1";
    vista.addEventListener("click", (e) => {
      if (!R.vista || !R.vista.isConnected || !vista.querySelector(".revision")) return;
      const t = e.target.closest("[data-rev-tab]");
      if (t) {
        R.pestana = t.dataset.revTab;
        history.replaceState(null, "", "#/revision" + (R.pestana === "valoraciones" ? "?ver=valoraciones" : ""));
        pintarTodo(); const n = document.getElementById("rev-tab-" + R.pestana); if (n) n.focus();
        return;
      }
      const b = e.target.closest("[data-rev]");
      if (b) { b.disabled = true; decidir(Number(b.dataset.obra), b.dataset.clave, b.dataset.rev); return; }
      if (e.target.closest("[data-rev-exportar]")) exportar();
      if (e.target.closest("[data-rev-exportar-val]")) { exportarValoraciones(); X.toast("Valoraciones descargadas"); }
    });
    // flechas entre pestañas
    vista.addEventListener("keydown", (e) => {
      const t = e.target.closest && e.target.closest("[data-rev-tab]");
      if (!t || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      const otra = document.querySelector(`[data-rev-tab="${t.dataset.revTab === "etiquetas" ? "valoraciones" : "etiquetas"}"]`);
      if (otra) otra.click();
    });
    // al salir del campo de nombre, se pinta lo que hubiera llegado mientras se escribía
    vista.addEventListener("focusout", () => setTimeout(() => { if (R.pendiente) pintarTodo(); }, 0));
  }

  // La cuenta ha cambiado (entrar, salir, terminar de cargar): se repinta lo que esté abierto.
  function cuentaCambiada(ctx) {
    X = ctx;
    const h = X.hoja();
    if (h && h.open && h.dataset.modo === "etiquetas") { if (S.sucio && !X.conSesion()) S.sucio = false; cargarMio(); pintarHoja(); }
    // en #/revision: se vuelve a cargar solo si ha cambiado quién ha entrado (no en cada sincronización)
    if (R.vista && R.vista.isConnected && location.hash.startsWith("#/revision") && !R.cargando) {
      const f = fb(), uid = f ? f.uid() : null;
      if (uid !== R.uid) { R.uid = uid; R.cargando = true; revision(R.vista, ctx).finally(() => { R.cargando = false; }); }
    }
  }

  window.SafotecaEtiquetas = { abrir, revision, cuentaCambiada };
})();
