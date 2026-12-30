// «Mi perfil» (PRE, config.js → perfil): se descarga solo cuando alguien toca su foto o abre #/perfil.
//  - Panel que entra por la derecha desde tu foto: tus cifras, «Avisos que evito», «Mi cuenta» y «Cerrar sesión».
//  - Página «Mi cuenta» (#/perfil): tus valoraciones (se cambian con la hoja de confirmación), tus listas,
//    tus sugerencias de temáticas y avisos con su estado y tus datos (descargar, cerrar sesión, borrar).
// Solo lee lo de la propia persona (las reglas de Firestore no dejan leer lo de nadie más).
(function () {
  "use strict";
  let X = null;                       // contexto que pasa app.js
  const P = { conf: null, hoy: 0, uid: null, vals: null, sugs: null, error: "", orden: "fecha", todas: false, todasSug: false, cargando: null, leido: 0,
    props: null, abiertas: new Set() };
  const RELEER = 10 * 60000;   // capacidad: abrir otra vez el panel o «Mi cuenta» en 10 minutos no vuelve a leer Firebase
  const $ = (s) => document.querySelector(s);

  // ---------- Datos ----------
  const fechaDe = (t) => (!t ? null : t.toDate ? t.toDate() : t.seconds ? new Date(t.seconds * 1000) : typeof t === "string" && !isNaN(Date.parse(t)) ? new Date(t) : null);
  function hace(f) {
    if (!f) return "";
    const d = Math.floor((Date.now() - f.getTime()) / 864e5);
    return d < 1 ? "hoy" : d === 1 ? "ayer" : d < 30 ? `hace ${d} días` : f.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
  }
  const sesion = () => X.conSesion() && X.cuenta() && X.cuenta().fb;
  function cargar() {
    if (!sesion()) { P.uid = null; P.vals = []; P.sugs = []; return Promise.resolve(); }
    const f = X.cuenta().fb, uid = f.uid();
    if (P.uid !== uid) { P.uid = uid; P.vals = null; P.sugs = null; P.leido = 0; }
    if (P.vals && P.sugs && Date.now() - P.leido < RELEER) return Promise.resolve();
    if (P.cargando && P.cargando.uid === uid) return P.cargando;
    const col = (n) => f.F.getDocs(f.F.query(f.F.collection(f.db, "entornos", f.entorno, n), f.F.where("uid", "==", uid)));
    const doc = (n) => f.F.getDoc(f.F.doc(f.db, "entornos", f.entorno, n, uid)).catch(() => null);
    P.cargando = Promise.all([
      X.VALORAR ? col("valoraciones") : Promise.resolve({ docs: [] }),
      X.CFG.votarEtiquetas ? col("sugerencias") : Promise.resolve({ docs: [] }),
      X.CFG.votarEtiquetas ? doc("confianza") : null,
      X.CFG.votarEtiquetas ? doc("limites") : null,
      X.VISTAS ? f.F.getDoc(f.F.doc(f.db, "entornos", f.entorno, "usuarias", uid, "privado", "propositos")).catch(() => null) : null,
    ]).then(([v, s, c, l, pr]) => {
      if (P.uid !== uid) return;
      P.conf = c && c.exists() ? c.data() : { propuso: false, valoraciones: 0, nuevas: false };
      const lim = l && l.exists() ? l.data() : null, dia = lim && fechaDe(lim.ts);
      P.hoy = dia && dia.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10) ? (lim.obras || []).length : 0;
      P.error = "";
      P.vals = v.docs.map((d) => d.data()).filter((d) => d.puntos > 0 && X.E.porId.has(d.obra))
        .map((d) => ({ obra: d.obra, puntos: d.puntos | 0, fecha: fechaDe(d.actualizado), vista: X.VISTAS ? X.vistaDe(d) : "" }));
      P.vals.forEach((d) => { X.E.misValores.set(d.obra, d.puntos); if (X.VISTAS) X.E.misVistas.set(d.obra, d.vista); });
      P.props = pr && pr.exists() ? pr.data().anios || {} : {};
      if (X.VALORAR) X.E.valTodas = Date.now();
      P.leido = Date.now();
      P.sugs = s.docs.map((d) => d.data()).filter((d) => X.E.porId.has(d.obra));
    }).finally(() => { P.cargando = null; }).catch((e) => { console.warn("[perfil]", e); P.error = "No hemos podido cargar tus datos. Comprueba tu conexión."; if (!P.vals) P.vals = []; if (!P.sugs) P.sugs = []; });
    P.cargando.uid = uid;
    return P.cargando;
  }
  const media = () => (P.vals && P.vals.length ? P.vals.reduce((s, v) => s + v.puntos, 0) / P.vals.length / 2 : 0);

  // ---------- Panel desde la derecha ----------
  function cabecera(tam) {
    const st = X.cuenta() && X.cuenta().estado, u = st && st.usuaria;
    const estado = !u ? "Sin cuenta: todo se guarda en este dispositivo"
      : st.sincronizando ? "Sincronizando…" : st.error ? "No se ha podido sincronizar" : "Guardado en tu cuenta";
    const foto = u ? X.fotoCuenta(u, tam) : `<span class="pf-foto-vacia" style="width:${tam}px;height:${tam}px">${X.ICONO.persona}</span>`;
    return `${foto}<div class="pf-cab__texto"><b>${X.esc(u ? u.nombre || "Tu cuenta" : "Tu perfil")}</b><span>${estado}</span></div>`;
  }
  function cifras() {
    const n = P.vals ? String(P.vals.length) : "…";
    const m = P.vals ? (P.vals.length ? X.decimal(Math.round(media() * 10) / 10) : "–") : "…";
    return `<div class="pf-cifras">
      ${X.VALORAR ? `<div class="pf-cifra"><b>${n}</b><span>${P.vals && P.vals.length === 1 ? "valoración" : "valoraciones"}</span></div>
      <div class="pf-cifra"><b>${m}</b><span>tu media</span></div>` : ""}
      <div class="pf-cifra"><b>${X.E.favs.size}</b><span>favoritos</span></div></div>`;
  }
  // Accesos directos a las partes de «Mi perfil». Solo salen las que tienen algo: «Para ti» si ya hay recomendaciones,
  // «Mis listas» si hay favoritos o listas, «Mis valoraciones» y «Mis sugerencias» si has mandado alguna.
  function accesos() {
    if (!sesion() || !P.vals) return "";
    const E = X.E, a = [];
    if (P.vals.length + E.favs.size >= PT.minimo && paraTi().lista.length) a.push(["pf-t-pt", "Para ti"]);
    if (E.favs.size || E.listas.length) a.push(["pf-t-lis", "Mis listas"]);
    if (X.VALORAR && P.vals.length) a.push(["pf-t-val", "Mis valoraciones"]);
    if (P.sugs && P.sugs.length) a.push(["pf-t-sug", "Mis sugerencias"]);
    a.push(["pf-t-dat", "Tus datos"]);
    return `<div class="pf-sub">${a.map(([sec, t]) => `<a href="#/perfil" data-pf="ir" data-sec="${sec}"><span>${t}</span></a>`).join("")}</div>`;
  }
  // Ir a una parte de «Mi perfil»: abre la página si hace falta y baja hasta esa sección cuando ya está pintada.
  function irA(sec) {
    if (!location.hash.startsWith("#/perfil")) location.hash = "#/perfil";
    let n = 0;
    const buscar = () => {
      const h = document.getElementById(sec);
      if (h) { (h.closest(".pf-sec") || h).scrollIntoView({ block: "start" }); return; }
      if (++n < 40) setTimeout(buscar, 75);
    };
    setTimeout(buscar, 30);
  }
  function pintarCajon() {
    const c = $("#cajon"); if (!c) return;
    const ev = X.E.evitar.size;
    const entrar = sesion() ? "" : (X.CFG.cuentas ? `<div class="cajon__entrar"><p>Entra con tu cuenta de Google para tener tus favoritos y tus valoraciones en todos tus dispositivos.</p>
        <button class="boton" type="button" data-accion="cuenta-entrar">${X.esc(X.textoEntrar())}</button></div>` : "");
    c.innerHTML = `<div class="cajon__panel">
      <div class="pf-cab"><a class="pf-cab__enlace" href="#/perfil" data-pf="cuenta" aria-label="Ir a Mi perfil">${cabecera(52)}</a><button class="cajon__cerrar" type="button" data-pf="cerrar" aria-label="Cerrar">${X.ICONO.cerrar}</button></div>
      ${sesion() ? cifras() : entrar}
      <nav class="pf-enlaces" aria-label="Tu perfil">
        <button type="button" data-pf="evitar"><span>Avisos que evito</span>${ev ? `<small>${ev}</small>` : ""}</button>
        <a class="pf-enlaces__padre" href="#/perfil" data-pf="cuenta"><span>Mi perfil</span></a>
        ${accesos()}
        ${sesion() ? '<button type="button" class="pf-enlaces__suave" data-accion="cuenta-salir"><span>Cerrar sesión</span></button>' : ""}
      </nav></div>`;
  }
  function abrirCajon(ctx) {
    X = ctx;
    let c = $("#cajon");
    if (!c) {
      c = document.createElement("dialog");
      c.id = "cajon"; c.className = "cajon"; c.setAttribute("aria-label", "Tu perfil");
      document.body.appendChild(c);
      c.addEventListener("click", (e) => {
        if (e.target === c) return c.close();   // tocar fuera del panel
        const a = e.target.closest("[data-pf]"); if (!a) return;
        if (a.dataset.pf === "cerrar") c.close();
        else if (a.dataset.pf === "evitar") { c.close(); X.abrirEvitar(); }
        else if (a.dataset.pf === "ir") { e.preventDefault(); c.close(); irA(a.dataset.sec); }
        else if (a.dataset.pf === "cuenta" && location.hash.startsWith("#/perfil")) { e.preventDefault(); c.close(); }
      });
      // Deslizar hacia la derecha cierra el panel.
      let x0 = null;
      c.addEventListener("pointerdown", (e) => { x0 = e.clientX; });
      c.addEventListener("pointerup", (e) => { if (x0 !== null && e.clientX - x0 > 70) c.close(); x0 = null; });
      c.addEventListener("close", () => { const b = $("#btn-perfil"); if (b && document.activeElement === document.body) b.focus(); });
    }
    pintarCajon();
    if (!c.open) c.showModal();
    cargar().then(() => { if (c.open) pintarCajon(); });
  }

  // ---------- «Para ti» (fase 2): recomendaciones calculadas en el propio dispositivo ----------
  // Cada ficha trae en obras.json sus obras más parecidas («rel», de más a menos), mezcladas con las colectivas (fase 4). Tus obras con 3,5 liras o más y
  // tus favoritos suman a sus parecidas (más cuanto más alta la nota y más arriba en la lista); las de 2 liras o menos
  // restan. Se quitan las que ya has valorado o guardado y las que tienen avisos que evitas. Como mucho 3 por cada
  // obra que te gustó, para que haya variedad (si quedan huecos, se rellenan). Hacen falta 3 obras valoradas o en favoritos.
  // POSIBLE MEJORA (cuando haya más usuarias): una fila «Para ti» en el panel de la foto, siempre debajo de
  // «Avisos que evito».
  const PT = { minimo: 3, total: 10, porObra: 3 };
  function paraTi() {
    const E = X.E, vals = P.vals || [];
    const vistos = new Set([...vals.map((v) => v.obra), ...E.favs]), fuera = E.descartadas || new Set();
    const peso = new Map();
    vals.forEach((v) => { if (v.puntos >= 7) peso.set(v.obra, (v.puntos - 5) / 5); else if (v.puntos <= 4) peso.set(v.obra, -0.5 * (5 - v.puntos) / 5); });
    E.favs.forEach((id) => peso.set(id, Math.max(peso.get(id) || 0, 0.6)));
    const punt = new Map(), motivo = new Map();
    peso.forEach((w, s) => {
      const o = E.porId.get(s); if (!o) return;
      const rel = X.relIds(o); if (!rel.length) return;
      rel.forEach((r, k) => {
        if (vistos.has(r) || fuera.has(r) || !E.porId.has(r)) return;
        const c = w * (1 - k / rel.length);
        punt.set(r, (punt.get(r) || 0) + c);
        if (c > 0 && (!motivo.has(r) || c > motivo.get(r).c)) motivo.set(r, { s, c });
      });
    });
    const tipo = tipoPT();
    const orden = [...punt].filter(([r, v]) => v > 0 && motivo.has(r) && !X.tieneEvitado(E.porId.get(r)) && (tipo === "todas" || E.porId.get(r).tipo === tipo)).sort((a, b) => b[1] - a[1]).map(([r]) => r);
    const porSemilla = new Map(), lista = [], puestas = new Set();
    orden.some((r) => {
      const s = motivo.get(r).s, n = porSemilla.get(s) || 0;
      if (n < PT.porObra) { porSemilla.set(s, n + 1); lista.push({ id: r, motivo: s }); puestas.add(r); }
      return lista.length >= PT.total;
    });
    // Si te gustan pocas obras, el tope por obra deja huecos: se rellenan con las siguientes que más suman.
    orden.some((r) => { if (lista.length >= PT.total) return true; if (!puestas.has(r)) lista.push({ id: r, motivo: motivo.get(r).s }); return false; });
    return { lista, llevas: vistos.size };
  }
  // «No me interesa»: la obra deja de salir en «Para ti» (solo ahí). Se guarda en el dispositivo y, con cuenta, en la
  // biblioteca (campo «descartadas»), como los favoritos. «Deshacer» en el aviso y «Ver descartadas» para recuperarlas.
  function guardarDescartadas() { X.guardar.escribir("descartadas", [...X.E.descartadas]); }
  function descartar(id) {
    const o = X.E.porId.get(id); if (!o) return;
    X.E.descartadas.add(id); guardarDescartadas(); pintarVista();
    const sel = vistaEl && vistaEl.querySelector("[data-pt-descartar]"); if (sel) sel.focus();
    X.toast(`Quitada «${o.titulo}» de Para ti`, 6000, { texto: "Deshacer", hacer: () => { X.E.descartadas.delete(id); guardarDescartadas(); pintarVista(); } });
  }
  function abrirDescartadas() {
    const h = X.hoja(); h.dataset.modo = "descartadas";
    const pintarLista = () => {
      const ids = [...X.E.descartadas].filter((id) => X.E.porId.has(id)), c = $("#desc-cuerpo"); if (!c) return;
      c.innerHTML = ids.length ? `<ul class="pf-lista">${ids.map((id) => { const o = X.E.porId.get(id); return `<li class="pf-val pf-desc">
          <a class="pf-val__poster" href="#/obra/${o.id}" tabindex="-1" aria-hidden="true">${X.poster(o)}</a>
          <div><a href="#/obra/${o.id}">${X.esc(o.titulo)}</a><div class="pf-val__meta">${X.esc([X.TIPO[o.tipo], X.anios(o)].filter(Boolean).join(" "))}</div></div>
          <button type="button" class="boton boton--claro pt-volver" data-pt-volver="${o.id}">Volver a mostrar</button></li>`; }).join("")}</ul>`
        : `<p class="resumen">No tienes ninguna obra descartada.</p>`;
    };
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">Descartadas de Para ti</h2><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo"><div><p class="resumen" style="margin-bottom:.6rem">No salen en «Para ti», pero siguen en el catálogo. Solo las ves tú.</p><div id="desc-cuerpo"></div></div></div>`;
    pintarLista(); abrirDescartadas.pintar = pintarLista;
    if (!h.open) h.showModal();
  }
  document.addEventListener("click", (e) => {
    const h = X && X.hoja(); if (!h || !h.open || h.dataset.modo !== "descartadas") return;
    const b = e.target.closest("[data-pt-volver]"); if (!b) return;
    X.E.descartadas.delete(Number(b.dataset.ptVolver)); guardarDescartadas(); abrirDescartadas.pintar(); pintarVista();
    const sig = h.querySelector("[data-pt-volver]"); if (sig) sig.focus();
  });
  // Selector «Todas · Películas · Series» de «Para ti» (se recuerda en el dispositivo: ptTipo).
  const tipoPT = () => { const t = X.guardar.leer("ptTipo", "todas"); return ["pelicula", "serie"].includes(t) ? t : "todas"; };
  const selectorPT = () => `<div class="pf-orden" role="group" aria-label="Qué recomendarte">${[["todas", "Todas"], ["pelicula", "Películas"], ["serie", "Series"]]
    .map(([k, t]) => `<button class="chip" type="button" data-pt-tipo="${k}" aria-pressed="${tipoPT() === k}">${t}</button>`).join("")}</div>`;
  function seccionParaTi() {
    if (!P.vals) return "";
    const { lista, llevas } = paraTi();
    let cuerpo;
    if (llevas < PT.minimo) {
      cuerpo = `<aside class="pt-vacio"><span class="pt-vacio__lira" aria-hidden="true"></span><div>
        <p>Valora o guarda en favoritos <b>${PT.minimo} obras</b> y aquí te saldrán otras parecidas.</p>
        <div class="pt-progreso" role="progressbar" aria-valuemin="0" aria-valuemax="${PT.minimo}" aria-valuenow="${llevas}" aria-label="Obras valoradas o guardadas"><span style="width:${Math.round(llevas / PT.minimo * 100)}%"></span></div>
        <p class="resumen">Llevas ${llevas} de ${PT.minimo}</p></div></aside>`;
    } else if (!lista.length) {
      cuerpo = selectorPT() + `<p class="resumen">De momento no tenemos más ${{ pelicula: "películas", serie: "series" }[tipoPT()] || "obras"} parecidas a las que te gustan. Prueba a valorar alguna más.</p>`;
    } else {
      cuerpo = selectorPT() + `<div class="carrusel">${lista.map(({ id, motivo }) => X.tarjeta(X.E.porId.get(id))
        .replace(/<p class="meta">[\s\S]*?<\/p>/, `<p class="pt-motivo">Porque te gustó <a href="#/obra/${motivo}">${X.esc(X.E.porId.get(motivo).titulo)}</a></p>
          <button type="button" class="pt-desc" data-pt-descartar="${id}" aria-label="No me interesa: ${X.esc(X.E.porId.get(id).titulo)}">No me interesa</button>`)).join("")}</div>
        <p class="resumen" style="margin-top:.5rem">Según lo que has valorado y guardado. Solo lo ves tú.</p>`;
    }
    const nd = (X.E.descartadas || new Set()).size;
    if (nd && llevas >= PT.minimo) cuerpo += `<p class="pt-pie"><span>Has descartado ${nd}</span><button type="button" class="enlace-suave boton-texto" data-pt-ver-descartadas>Ver descartadas</button></p>`;
    return `<section class="pf-sec" aria-labelledby="pf-t-pt"><h2 id="pf-t-pt">Para ti</h2>${cuerpo}</section>`;
  }

  // ---------- «Tu participación»: qué falta para sugerir temáticas y avisos que no están en la lista ----------
  // Permiso (confianza/{uid}.nuevas, cada noche): haber enviado una obra con «Proponer» y haber valorado 5. Con
  // permiso solo queda la línea «Colaboradora»; sin él, los dos pasos con lo que falta y un enlace para hacerlo.
  const PARA_NUEVAS = 5, MAX_DIA = 30;
  function seccionParticipacion() {
    if (!X.CFG.votarEtiquetas || !P.conf || !P.vals) return "";
    const hoy = P.hoy ? `<p class="resumen pp-hoy">Hoy has votado temáticas o avisos en ${P.hoy} de ${MAX_DIA} obras.</p>` : "";
    if (P.conf.nuevas && X.VISTAS) {
      // Colaboradora: lo que ha aportado y accesos (la línea de la cajita plegada ya dice «✦ Colaboradora»).
      let env = 0;
      (P.sugs || []).forEach((d) => { env += (d.nuevas || []).length + (d.sobra || []).length; });
      const obras = Object.values(P.conf.obras || {}).reduce((a, n) => a + (n | 0), 0);
      const dato = (n, uno, varios) => `<div><b>${n}</b><span>${n === 1 ? uno : varios}</span></div>`;
      return `<section class="pf-sec pp pp-insignia" aria-labelledby="pf-t-pp"><h2 id="pf-t-pp" class="solo-lectores">Tu participación</h2>
        <p class="pc-txt">¡Gracias por construir comunidad!</p>
        <div class="pc-datos">${dato(obras, "obra propuesta añadida", "obras propuestas añadidas")}${dato(env, "sugerencia enviada", "sugerencias enviadas")}</div>
        <div class="pc-acc">${X.CFG.proponer ? '<a class="boton boton--claro" href="#/proponer">Proponer una obra</a>' : ""}${P.sugs && P.sugs.length ? '<button class="boton boton--claro" type="button" data-pf-ir-sug>Mis sugerencias</button>' : ""}</div>${hoy}</section>`;
    }
    if (P.conf.nuevas) {
      return `<section class="pf-sec pp" aria-labelledby="pf-t-pp"><h2 id="pf-t-pp" class="solo-lectores">Tu participación</h2>
        <p class="pp-insignia"><span aria-hidden="true">✦</span> <b>Colaboradora</b> · ya puedes sugerir temáticas y avisos que no están en la lista</p>${hoy}</section>`;
    }
    const CHK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
    const nVal = Math.max(P.vals.length, P.conf.valoraciones || 0), valOk = nVal >= PARA_NUEVAS, propOk = !!P.conf.propuso;
    const paso = (hecho, titulo, detalle, n, de, href, enlace) => `<li class="pp-item ${hecho ? "pp-item--hecho" : ""}">
        <span class="pp-check">${hecho ? CHK : ""}<span class="solo-lectores">${hecho ? "Hecho" : "Pendiente"}</span></span>
        <div class="pp-texto"><b>${titulo}</b><span>${detalle}</span>
          ${de ? `<span class="pp-barra" aria-hidden="true"><span style="width:${Math.min(100, Math.round(n / de * 100))}%"></span></span>` : ""}</div>
        ${!hecho && href ? `<a class="enlace-suave pp-ir" href="${href}">${enlace}</a>` : ""}</li>`;
    return `<section class="pf-sec pp" aria-labelledby="pf-t-pp"><h2 id="pf-t-pp">Tu participación</h2>
      <p class="resumen" style="margin-bottom:.6rem">Para sugerir temáticas y avisos que no están en la lista:</p>
      <ul class="pp-lista">
        ${paso(propOk, "Propón una obra", propOk ? "Hecho" : "Una serie o película que falte en La Safoteca", 0, 0, X.CFG.proponer ? "#/proponer" : "", "Proponer ›")}
        ${paso(valOk, `Valora ${PARA_NUEVAS} obras`, valOk ? `${nVal} valoradas` : `Llevas ${nVal} de ${PARA_NUEVAS}`, Math.min(nVal, PARA_NUEVAS), PARA_NUEVAS, "#/catalogo", "Ir al catálogo ›")}
      </ul>
      <p class="resumen pp-hoy">${propOk && valOk ? "¡Listo! El permiso llega con el recuento de esta noche." : "Se actualiza cada noche."}${P.hoy ? ` Hoy has votado temáticas o avisos en ${P.hoy} de ${MAX_DIA} obras.` : ""}</p></section>`;
  }

  // ---------- Página «Mi cuenta» (#/perfil) ----------
  let vistaEl = null;
  // La página de Mi perfil usa el mismo contenedor que las demás pantallas: solo se pinta si seguimos en #/perfil
  // (si no, al valorar desde una ficha se pintaba Mi perfil encima de la ficha).
  const enPerfil = () => !!(vistaEl && vistaEl.isConnected && /^#\/perfil(\?|$)/.test(location.hash));
  const norm = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  function sugerencias() {
    const filas = []; let confirmadas = 0;
    (P.sugs || []).slice().sort((a, b) => (fechaDe(b.actualizado) || 0) - (fechaDe(a.actualizado) || 0)).forEach((d) => {
      const o = X.E.porId.get(d.obra); if (!o) return;
      const en = { t: new Set(o.tematicas.map(norm)), a: new Set(o.avisos.map((a) => norm(a.nombre || a))) };
      confirmadas += (d.encaja || []).length;
      const fila = (k, sobra) => {
        const tipo = k.slice(0, 1) === "a" ? "a" : "t", nombre = k.slice(2), esta = en[tipo].has(norm(nombre));
        const hecho = sobra ? !esta : esta;
        filas.push(`<li><span><a href="#/obra/${o.id}">${X.esc(o.titulo)}</a> · ${sobra ? `«${X.esc(nombre)}» sobra` : `${tipo === "a" ? "aviso" : "temática"} «${X.esc(nombre)}»`}</span>
          <span class="pf-estado ${hecho ? "pf-estado--ok" : "pf-estado--pend"}">${hecho ? (sobra ? "Quitado" : "Ya en la ficha") : "En revisión"}</span></li>`);
      };
      (d.nuevas || []).forEach((k) => fila(k, false));
      (d.sobra || []).forEach((k) => fila(k, true));
    });
    return { filas, confirmadas };
  }
  // ---------- Vistas, propósitos y resumen del año (config.js → vistas) ----------
  // Todo se calcula en el dispositivo con tus valoraciones (cada una lleva el día en que la viste) y un único
  // documento privado «usuarias/{uid}/privado/propositos» = { anios: { "2027": {paises: 8, peliculas: 20, orden: ["paises", "peliculas"]} } } (solo los añadidos).
  // Clásicas: de hace 20 años o más respecto al año del propósito (en 2027, de 2007 o anteriores).
  // [clave, nombre, texto de la barra, subtítulo]
  const PROP = [["peliculas", "Películas", "películas", ""], ["series", "Series", "series", ""],
    ["clasicas", "Clásicas", "clásicas", ""], ["paises", "Vuelta al mundo", "países distintos", "Obras de países distintos"],
    ["espanolas", "Hecho en casa", "obras españolas", "Obras de España"],
    ["aportaciones", "Colaboradora del año", "aportaciones aceptadas", "Proponer obras, temáticas y avisos de contenido que el equipo acepta"]];
  // Propósitos de un año en el orden en que se añadieron (campo «orden»; los guardados antes, en el orden de PROP).
  const ordenDe = (pr) => {
    pr = pr || {}; const vale = (k) => pr[k] > 0 && PROP.some((x) => x[0] === k);
    const o = (Array.isArray(pr.orden) ? pr.orden : []).filter((k, i, a) => vale(k) && a.indexOf(k) === i);
    return o.concat(PROP.map((x) => x[0]).filter((k) => vale(k) && !o.includes(k))).map((k) => PROP.find((x) => x[0] === k));
  };
  const subtitulo = (k, anio) => (k === "clasicas" ? `Obras de ${anio - 20} o anteriores` : (PROP.find((x) => x[0] === k) || [])[3] || "");
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const fechaLarga = (v) => { const [a, m, d] = v.split("-").map(Number); return `${d} de ${MESES[m - 1]} de ${a}`; };
  // Vistas de un año: [{obra, puntos, vista}] con la obra, de la más reciente a la más antigua.
  const vistasDe = (anio) => (P.vals || []).filter((v) => v.vista && v.vista.startsWith(anio + "-"))
    .map((v) => ({ ...v, o: X.E.porId.get(v.obra) })).filter((v) => v.o).sort((a, b) => b.vista.localeCompare(a.vista));
  // Países de una obra, separados y con un solo nombre por país (en los datos hay «EEUU», «EE.UU», «Estados
  // Unidos», «Japan»… y coproducciones como «Alemania, Israel»).
  const ALIAS_PAIS = { "eeuu": "EE.UU.", "ee.uu": "EE.UU.", "ee.uu.": "EE.UU.", "estados unidos": "EE.UU.", "usa": "EE.UU.",
    "japan": "Japón", "españa (cataluña)": "España", "uk": "Reino Unido" };
  const paisesDe = (o) => String(o.pais || "").split(/\s*(?:,|\/|\sy\s)\s*/).map((p) => p.trim()).filter(Boolean)
    .map((p) => ALIAS_PAIS[p.toLowerCase()] || p);
  function cuentaAnio(anio) {
    const vs = vistasDe(anio);
    return { vs, peliculas: vs.filter((v) => v.o.tipo === "pelicula").length, series: vs.filter((v) => v.o.tipo === "serie").length,
      clasicas: vs.filter((v) => v.o.anio && v.o.anio <= anio - 20).length,
      paises: new Set(vs.flatMap((v) => paisesDe(v.o))).size,
      espanolas: vs.filter((v) => paisesDe(v.o).includes("España")).length,
      aportaciones: aportacionesDe(anio) };
  }
  // «Colaboradora del año»: sugerencias de temáticas y avisos de ese año que ya están aplicadas en la ficha, más las
  // obras propuestas con «Proponer» que ya están en el catálogo (las cuenta el recuento de cada noche:
  // confianza/{uid}.obras = { "2027": n }).
  function aportacionesDe(anio) {
    let n = (P.conf && P.conf.obras && P.conf.obras[anio]) | 0;
    (P.sugs || []).forEach((d) => { const f = fechaDe(d.actualizado); if (f && f.getFullYear() === anio) n += aceptadasEn(d); });
    return n;
  }
  // Cuántas sugerencias de un documento ya están aplicadas en la ficha (añadidas las nuevas, quitadas las que sobran).
  function aceptadasEn(d) {
    const o = X.E.porId.get(d.obra); if (!o) return 0;
    const en = { t: new Set(o.tematicas.map(norm)), a: new Set(o.avisos.map((a) => norm(a.nombre || a))) };
    const esta = (k) => en[k.slice(0, 1) === "a" ? "a" : "t"].has(norm(k.slice(2)));
    return (d.nuevas || []).filter(esta).length + (d.sobra || []).filter((k) => !esta(k)).length;
  }
  // Temporada: app.js → calendarioVistas() (config.js → vistas.temporada). Los propósitos del año en curso se pueden
  // poner y ver siempre. El resumen del año solo existe desde vistas.resumenDesde (el primero, el de 2027).
  function calendario() {
    const c = X.calendarioVistas(), desde = (X.CFG.vistas && X.CFG.vistas.resumenDesde) || 0;
    return { ...c, resumen: c.resumen && c.resumen >= desde ? c.resumen : 0 };
  }
  function barraProposito(anio, c) {
    const pr = (P.props || {})[anio] || {};
    const filas = ordenDe(pr).map(([k, , txt]) => {
      const n = Math.min(c[k], pr[k]), pct = Math.round((n / pr[k]) * 100);
      return `<li><span>${c[k]} de ${pr[k]} ${txt}${c[k] >= pr[k] ? " · ¡cumplido!" : ""}</span>
        <span class="pp-barra" role="progressbar" aria-valuemin="0" aria-valuemax="${pr[k]}" aria-valuenow="${n}"><i style="width:${pct}%"></i></span></li>`;
    });
    return filas.length ? `<ul class="pf-prop">${filas.join("")}</ul>` : "";
  }
  // Cajitas plegables de arriba de Mi perfil (participación y propósitos): plegadas al entrar, para que en el
  // móvil se vea ya «Para ti». Se recuerda cuáles abre mientras dure la visita (Mi perfil se repinta a menudo).
  const plegable = (id, tid, titulo, resumen, cuerpo, extra = "") => `<details class="pf-sec pf-pleg ${extra}" id="${id}"${P.abiertas.has(id) ? " open" : ""}>
      <summary><span><b id="${tid}">${titulo}</b><small>${resumen}</small></span></summary><div class="pf-pleg__cuerpo">${cuerpo}</div></details>`;
  function plegarParticipacion(h) {
    if (!h) return "";
    const colab = h.includes("pp-insignia"), hechos = (h.match(/pp-item--hecho/g) || []).length, total = (h.match(/class="pp-item/g) || []).length;
    const cuerpo = h.replace(/^<section[^>]*>/, "").replace(/<\/section>$/, "").replace(/<h2 id="pf-t-pp"[^>]*>Tu participación<\/h2>/, "");
    return plegable("pf-pp", "pf-t-pp", "Tu participación", colab ? "✦ Colaboradora" : `${hechos} de ${total} pasos para ser colaboradora`, cuerpo, "pp");
  }
  // Resumen del año (tarjeta, en la campaña) y cajita de propósitos.
  function seccionAnio() {
    const cal = calendario(), A = cal.anio, c = cuentaAnio(A), esc = X.esc;
    let resumen = "";
    if (cal.resumen) {
      const r = cuentaAnio(cal.resumen);
      if (r.vs.length) resumen = `<button type="button" class="pf-resumen" data-pf-resumen="${cal.resumen}">
        <span><b>Tu ${cal.resumen} en La Safoteca</b><small>${r.vs.length} ${r.vs.length === 1 ? "obra vista" : "obras vistas"} · descúbrelo y compártelo</small></span><span aria-hidden="true">›</span></button>`;
    }
    const props = P.props || {}, tiene = (a) => PROP.some(([k]) => (props[a] || {})[k] > 0);
    let prop = "";
    if (tiene(A)) prop += `<div class="pf-prop-caja">${barraProposito(A, c)}
      <button type="button" class="enlace-suave boton-texto" data-pf-propositos="${A}">Cambiar</button></div>`;
    if (cal.proximo) prop += tiene(cal.proximo)
      ? `<div class="pf-prop-caja"><h3>Tus propósitos para ${cal.proximo}</h3><p class="resumen">${ordenDe(props[cal.proximo]).map(([k, , txt]) => `${props[cal.proximo][k]} ${txt}`).join(" · ")}. Empiezan a contar el 1 de enero.</p>
        <button type="button" class="enlace-suave boton-texto" data-pf-propositos="${cal.proximo}">Cambiar</button></div>`
      : `<button type="button" class="boton" data-pf-propositos="${cal.proximo}">Ponte tus propósitos para ${cal.proximo}</button>`;
    else if (!tiene(A)) prop += `<p class="resumen"><button type="button" class="enlace-suave boton-texto" data-pf-propositos="${A}">Ponte un propósito para ${A}</button>: cuántas películas o series quieres ver este año.</p>`;
    // Título y resumen de la línea plegada
    const anioT = !tiene(A) && cal.proximo ? cal.proximo : A, pr = props[A] || {};
    const act = ordenDe(pr), hechos = act.filter(([k]) => c[k] >= pr[k]).length;
    const linea = tiene(A) ? (act.length > 2 ? `${act.length} propósitos · ${hechos ? hechos + (hechos === 1 ? " cumplido" : " cumplidos") : "ninguno cumplido todavía"}`
      : act.map(([k, , txt]) => `${c[k]} de ${pr[k]} ${txt}`).join(" · "))
      : cal.proximo && tiene(cal.proximo) ? "Empiezan a contar el 1 de enero" : "Aún no tienes ninguno · toca para ponerlos";
    return { resumen, propositos: plegable("pf-prop", "pf-t-prop", `Tus propósitos para ${anioT}`, esc(linea), prop) };
  }
  // Hoja «Propósitos para AAAA»: un contador por objetivo; se guarda al pulsar «Guardar».
  // Ventana «Propósitos para AAAA»: lista de los añadidos (− / + / ×) y, debajo, un desplegable con los que faltan y
  // un botón «+» para añadir el elegido. Se guarda al pulsar «Guardar propósitos».
  const PR = { anio: 0, v: {}, orden: [], sel: "", menu: false, antes: false };
  function abrirPropositos(anio) {
    const ya = (P.props || {})[anio] || {}, orden = ordenDe(ya).map(([k]) => k);
    Object.assign(PR, { anio, v: Object.fromEntries(orden.map((k) => [k, ya[k]])), orden, sel: "", menu: false, antes: orden.length > 0 });
    const h = X.hoja(); h.dataset.modo = "propositos";
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">Propósitos para ${anio}</h2><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo"><div><p class="resumen" style="margin-bottom:.6rem">¿Qué objetivo sáfico te gustaría cumplir este año? Márcate cuántas obras quieres ver para cada categoría.</p><div id="prop-cuerpo"></div></div></div>
      <div class="hoja__pie"><button class="boton" type="button" id="prop-guardar">Guardar propósitos</button></div>`;
    pintarPropositos();
    if (!h.open) h.showModal();
  }
  function pintarPropositos(foco) {
    const c = $("#prop-cuerpo"); if (!c) return;
    const nombre = (k) => PROP.find((x) => x[0] === k)[1], sub = (k) => subtitulo(k, PR.anio);
    const lista = PR.orden.length
      ? `<ul class="pd-lista">${PR.orden.map((k) => `<li><span id="prop-${k}"><b>${nombre(k)}</b>${sub(k) ? `<small>${sub(k)}</small>` : ""}</span>
          <span class="prop-num"><button type="button" data-prop="${k}" data-d="-1" aria-label="Menos: ${nombre(k)}"${PR.v[k] > 1 ? "" : " disabled"}>−</button>
          <b aria-live="polite">${PR.v[k]}</b><button type="button" data-prop="${k}" data-d="1" aria-label="Más: ${nombre(k)}">+</button></span>
          <button type="button" class="pd-quitar" data-prop-quitar="${k}" aria-label="Quitar ${nombre(k)}">×</button></li>`).join("")}</ul>`
      : `<p class="pd-vacio">Aún no tienes propósitos para ${PR.anio}.<br>Elige uno abajo y pulsa <b>+</b>.</p>`;
    const faltan = PROP.filter(([k]) => !PR.orden.includes(k));
    const anadir = !faltan.length ? `<p class="pd-nota">Ya has añadido todos los propósitos.</p>`
      : `<div class="pd-anadir"><button type="button" class="pd-select" id="prop-select" aria-haspopup="listbox" aria-expanded="${PR.menu}">${PR.sel ? `<span>${nombre(PR.sel)}</span>` : `<span class="pd-ph">Elige un propósito…</span>`}</button>
          <button type="button" class="pd-mas" id="prop-mas" aria-label="Añadir propósito"${PR.sel ? "" : " disabled"}>+</button></div>
        ${PR.menu ? `<ul class="pd-menu" role="listbox" aria-label="Propósitos que puedes añadir">${faltan.map(([k, n]) => `<li role="option" aria-selected="${k === PR.sel}"><button type="button" data-prop-elegir="${k}"${k === PR.sel ? ' class="sel"' : ""}>${n}${sub(k) ? `<small>${sub(k)}</small>` : ""}</button></li>`).join("")}</ul>` : ""}`;
    c.innerHTML = lista + anadir;
    const g = $("#prop-guardar"); if (g) g.disabled = !PR.orden.length && !PR.antes;
    if (foco) { const b = c.querySelector(foco); if (b) b.focus(); }
  }
  async function guardarPropositos() {
    const f = X.cuenta() && X.cuenta().fb; if (!f) return;
    const anios = { ...(P.props || {}) }, v = {};
    PR.orden.forEach((k) => { if (PR.v[k] > 0) v[k] = PR.v[k]; });
    if (Object.keys(v).length) v.orden = PR.orden.filter((k) => v[k] > 0);   // el orden en que se añadieron
    if (Object.keys(v).length) anios[PR.anio] = v; else delete anios[PR.anio];
    try {
      await f.F.setDoc(f.F.doc(f.db, "entornos", f.entorno, "usuarias", f.uid(), "privado", "propositos"), { anios, actualizado: f.F.serverTimestamp() });
      P.props = anios; X.hoja().close(); X.toast("Propósitos guardados"); pintarVista();
      document.dispatchEvent(new CustomEvent("safoteca:propositos", { detail: { anios: Object.keys(anios) } }));
    } catch (e) { console.warn("[propositos]", e); X.toast("No se han podido guardar. Inténtalo de nuevo."); }
  }
  document.addEventListener("click", (e) => {
    const h = X && X.hoja(); if (!h || !h.open || h.dataset.modo !== "propositos") return;
    const b = e.target.closest("[data-prop]");
    if (b) { const k = b.dataset.prop; PR.v[k] = Math.max(1, Math.min(500, PR.v[k] + Number(b.dataset.d))); pintarPropositos(`[data-prop="${k}"][data-d="${b.dataset.d}"]`); return; }
    const q = e.target.closest("[data-prop-quitar]");
    if (q) { const k = q.dataset.propQuitar; PR.orden = PR.orden.filter((x) => x !== k); delete PR.v[k]; pintarPropositos("#prop-select"); return; }
    if (e.target.closest("#prop-select")) { PR.menu = !PR.menu; pintarPropositos(PR.menu ? (PR.sel ? `[data-prop-elegir="${PR.sel}"]` : "[data-prop-elegir]") : "#prop-select"); return; }
    const el = e.target.closest("[data-prop-elegir]");
    if (el) { PR.sel = el.dataset.propElegir; PR.menu = false; pintarPropositos("#prop-mas"); return; }
    if (e.target.closest("#prop-mas") && PR.sel) {
      const k = PR.sel; PR.orden.push(k); PR.v[k] = 1; PR.sel = ""; PR.menu = false;   // al final y con 1
      pintarPropositos(`[data-prop="${k}"][data-d="1"]`); return;
    }
    if (e.target.closest("#prop-guardar")) guardarPropositos();
  });
  // Resumen del año: se calcula aquí mismo y se puede compartir como imagen (1080 × 1920, para historias).
  function datosResumen(anio) {
    const c = cuentaAnio(anio), top = (lista) => { const m = new Map(); lista.forEach((x) => m.set(x, (m.get(x) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1])[0]; };
    const gen = top(c.vs.flatMap((v) => v.o.generos || [])), tem = top(c.vs.flatMap((v) => v.o.tematicas || [])),
      pla = top(c.vs.flatMap((v) => ((v.o.plataformas || [])[0] ? [v.o.plataformas[0].n] : []))), mes = top(c.vs.map((v) => Number(v.vista.slice(5, 7)) - 1));
    const mejores = c.vs.slice().sort((a, b) => b.puntos - a.puntos || b.vista.localeCompare(a.vista)).slice(0, 3);
    const pr = (P.props || {})[anio] || {}, cumplidos = ordenDe(pr), hechos = cumplidos.filter(([k]) => c[k] >= pr[k]);
    return { anio, c, gen: gen && gen[0], tem: tem && tem[0], pla: pla && pla[0], mes: mes !== undefined && mes ? MESES[mes[0]] : null, mejores, cumplidos, hechos, pr };
  }
  function abrirResumen(anio) {
    const r = datosResumen(anio), esc = X.esc, h = X.hoja(); h.dataset.modo = "resumen";
    const caja = (v, t) => (v ? `<div><b>${esc(v.charAt(0).toUpperCase() + v.slice(1))}</b><span>${t}</span></div>` : "");
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">Tu ${anio} en La Safoteca</h2><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo"><div class="resumen-anio">
        <img class="resumen-anio__logo" src="marca/logo-horizontal-oscuro.svg" alt="La Safoteca">
        <p class="resumen-anio__k">Tu ${anio} sáfico</p>
        <p class="resumen-anio__n">${r.c.vs.length}</p>
        <p class="resumen-anio__k">${r.c.vs.length === 1 ? "obra vista" : "obras vistas"} · ${r.c.peliculas} ${r.c.peliculas === 1 ? "película" : "películas"} y ${r.c.series} ${r.c.series === 1 ? "serie" : "series"}</p>
        <div class="resumen-anio__rejilla">${caja(r.gen, "tu género")}${caja(r.pla, "tu plataforma")}${caja(r.tem, "tu temática")}${caja(r.mes, "tu mes más sáfico")}</div>
        ${r.mejores.length ? `<p class="resumen-anio__k">Tus mejor valoradas</p><div class="resumen-anio__posters">${r.mejores.map((v) => X.poster(v.o)).join("")}</div>` : ""}
        ${r.cumplidos.length ? `<p class="resumen-anio__k" style="margin-top:1rem">${r.hechos.length === r.cumplidos.length ? "🏆 ¡Propósitos cumplidos!" : `Propósitos: ${r.hechos.length} de ${r.cumplidos.length} cumplidos`}</p>` : ""}
      </div></div>
      <div class="hoja__pie"><button class="boton" type="button" id="resumen-compartir">Compartir</button></div>`;
    if (!h.open) h.showModal();
    PR.resumen = r;
  }
  const cargarImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  async function imagenResumen(r) {
    const W = 1080, H = 1920, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const g = cv.getContext("2d"), fondo = g.createLinearGradient(0, 0, W * 0.6, H);
    fondo.addColorStop(0, "#5d4a8a"); fondo.addColorStop(0.4, "#5d4a8a"); fondo.addColorStop(0.85, "#9c88bb"); fondo.addColorStop(1, "#b9a8d6");
    g.fillStyle = fondo; g.fillRect(0, 0, W, H); g.fillStyle = "#fff"; g.textAlign = "center";
    const serif = 'Georgia, "Iowan Old Style", serif', sans = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const logo = await cargarImg("marca/logo-horizontal-oscuro.svg");
    if (logo) { const lw = 460, lh = Math.min(240, lw * (logo.naturalHeight / logo.naturalWidth || 0.45)); g.drawImage(logo, (W - lw) / 2, 130, lw, lh); }
    g.font = `500 48px ${sans}`; g.fillText(`Tu ${r.anio} sáfico`, W / 2, 470);
    g.font = `400 260px ${serif}`; g.fillText(String(r.c.vs.length), W / 2, 760);
    g.font = `500 44px ${sans}`; g.fillText(`${r.c.vs.length === 1 ? "obra vista" : "obras vistas"} · ${r.c.peliculas} ${r.c.peliculas === 1 ? "película" : "películas"} y ${r.c.series} ${r.c.series === 1 ? "serie" : "series"}`, W / 2, 850);
    const cajas = [[r.gen, "tu género"], [r.pla, "tu plataforma"], [r.tem, "tu temática"], [r.mes, "tu mes más sáfico"]].filter(([v]) => v);
    cajas.forEach(([v, t], i) => {
      const x = 90 + (i % 2) * 465, y = 930 + Math.floor(i / 2) * 190;
      g.fillStyle = "rgba(255,255,255,.16)"; g.beginPath(); g.roundRect(x, y, 435, 165, 32); g.fill();
      g.fillStyle = "#fff"; g.textAlign = "left"; g.font = `700 50px ${serif}`;
      let txt = v.charAt(0).toUpperCase() + v.slice(1); while (g.measureText(txt).width > 390 && txt.length > 3) txt = txt.slice(0, -2) + "…";
      g.fillText(txt, x + 30, y + 78); g.font = `400 34px ${sans}`; g.fillText(t, x + 30, y + 130); g.textAlign = "center";
    });
    if (r.mejores.length) {
      g.font = `500 42px ${sans}`; g.fillText("Tus mejor valoradas", W / 2, 1390);
      const ps = await Promise.all(r.mejores.map((v) => (v.o.poster ? cargarImg(`img/${v.o.poster}_300.webp`) : Promise.resolve(null))));
      const pw = 200, ph = 296, x0 = (W - (ps.length * pw + (ps.length - 1) * 30)) / 2;
      ps.forEach((im, i) => { if (im) { g.save(); g.beginPath(); g.roundRect(x0 + i * (pw + 30), 1430, pw, ph, 18); g.clip(); g.drawImage(im, x0 + i * (pw + 30), 1430, pw, ph); g.restore(); } });
    }
    g.font = `500 38px ${sans}`; g.fillText("lasafoteca.com", W / 2, 1850);
    return new Promise((ok) => cv.toBlob(ok, "image/png"));
  }
  document.addEventListener("click", async (e) => {
    const h = X && X.hoja(); if (!h || !h.open || h.dataset.modo !== "resumen" || !e.target.closest("#resumen-compartir")) return;
    const b = e.target.closest("#resumen-compartir"); b.disabled = true;
    try {
      const blob = await imagenResumen(PR.resumen), file = new File([blob], `mi-${PR.resumen.anio}-en-la-safoteca.png`, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: `Mi ${PR.resumen.anio} en La Safoteca`, text: "Mi año sáfico en lasafoteca.com" });
      else { const u = URL.createObjectURL(blob), a = document.createElement("a"); a.href = u; a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); X.toast("Imagen descargada"); }
    } catch (err) { if (err && err.name !== "AbortError") { console.warn("[resumen]", err); X.toast("No se ha podido crear la imagen."); } }
    b.disabled = false;
  });

  function pintarVista() {
    if (!enPerfil()) return;
    const E = X.E, conCuenta = sesion();
    let html = `<h1 class="solo-lectores">Mi perfil</h1><div class="perfil">
      <div class="pf-cab">${cabecera(56)}</div>${conCuenta ? cifras() : ""}`;
    if (!conCuenta) {
      html += X.CFG.cuentas ? `<div class="cuenta-aviso"><p>Entra con tu cuenta de Google para tener tus favoritos y tus listas en todos tus dispositivos${X.VALORAR ? ", y para valorar las obras" : ""}.</p>
        <button class="boton" type="button" data-accion="cuenta-entrar">${X.esc(X.textoEntrar())}</button></div>` : "";
    }
    if (P.error) html += `<p class="nota">${X.esc(P.error)}</p>`;
    // Arriba: el resumen del año (solo en la campaña), «Tu participación» y «Tus propósitos», plegadas.
    const anio = X.VISTAS && conCuenta && P.vals ? seccionAnio() : { resumen: "", propositos: "" };
    html += anio.resumen;
    if (conCuenta) html += X.VISTAS ? plegarParticipacion(seccionParticipacion()) : seccionParticipacion();
    html += anio.propositos;
    html += seccionParaTi();
    // Listas
    html += `<section class="pf-sec" aria-labelledby="pf-t-lis"><h2 id="pf-t-lis">Mis listas</h2><div class="pf-chips">
      <a class="chip" href="#/favoritos">Favoritos <span class="chip__n">${E.favs.size}</span></a>
      ${E.listas.map((l) => `<a class="chip" href="#/favoritos?lista=${encodeURIComponent(l.id)}">${X.esc(l.nombre)} <span class="chip__n">${l.obras.length}</span></a>`).join("")}</div></section>`;
    // Valoraciones
    if (X.VALORAR && conCuenta) {
      const lista = (P.vals || []).slice().sort((a, b) => P.orden === "nota"
        ? b.puntos - a.puntos || (b.fecha || 0) - (a.fecha || 0) : (b.fecha || 0) - (a.fecha || 0));
      const vis = P.todas ? lista : lista.slice(0, 5);
      html += `<section class="pf-sec" aria-labelledby="pf-t-val"><h2 id="pf-t-val">Mis valoraciones ${P.vals ? `<small>${P.vals.length}</small>` : ""}</h2>`;
      if (!P.vals) html += '<p class="resumen">Cargando tus valoraciones…</p>';
      else if (!lista.length) html += '<p class="resumen">Aún no has valorado ninguna obra. Puedes hacerlo desde la ficha de cada una.</p>';
      else {
        html += `<div class="pf-orden" role="group" aria-label="Ordenar"><button class="chip" type="button" data-pf-orden="fecha" aria-pressed="${P.orden === "fecha"}">Más recientes</button><button class="chip" type="button" data-pf-orden="nota" aria-pressed="${P.orden === "nota"}">Mejor valoradas</button></div>
          <ul class="pf-lista">${vis.map((v) => {
            const o = E.porId.get(v.obra);
            return `<li class="pf-val"><a class="pf-val__poster" href="#/obra/${o.id}" tabindex="-1" aria-hidden="true">${X.poster(o)}</a>
              <div><a href="#/obra/${o.id}">${X.esc(o.titulo)}</a><div class="pf-val__meta">${X.esc([X.TIPO[o.tipo], X.anios(o)].filter(Boolean).join(" "))}${v.fecha ? " · " + hace(v.fecha) : ""}</div>${X.VISTAS && v.vista ? `<div class="pf-val__vista">✓ Vista el ${fechaLarga(v.vista)}</div>` : ""}</div>
              <button class="pf-cambiar" type="button" data-pf-cambiar="${o.id}" aria-label="Tu valoración de ${X.esc(o.titulo)}: ${X.textoValor(v.puntos)}. Cambiar">
                <span class="liras" aria-hidden="true">${X.lirasHTML(v.puntos / 2)}</span><span class="pf-n">${X.decimal(v.puntos / 2)}</span><u>Cambiar</u></button></li>`;
          }).join("")}</ul>
          ${lista.length > 5 ? `<p class="pf-mas"><button class="enlace-suave boton-texto" type="button" data-pf-todas>${P.todas ? "Ver menos" : "Ver las " + lista.length}</button></p>` : ""}`;
      }
      html += "</section>";
    }
    // Sugerencias
    if (X.CFG.votarEtiquetas && conCuenta) {
      html += `<section class="pf-sec" aria-labelledby="pf-t-sug"><h2 id="pf-t-sug">Mis sugerencias <small>temáticas y avisos</small></h2>`;
      if (!P.sugs) html += '<p class="resumen">Cargando tus sugerencias…</p>';
      else {
        const { filas, confirmadas } = sugerencias();
        if (!filas.length && !confirmadas) html += '<p class="resumen">Todavía no has votado temáticas ni avisos. Puedes hacerlo desde la ficha de cada obra.</p>';
        else {
          if (filas.length) html += `<ul class="pf-sug">${(P.todasSug ? filas : filas.slice(0, 6)).join("")}</ul>`;
          if (filas.length > 6) html += `<p class="pf-mas"><button class="enlace-suave boton-texto" type="button" data-pf-todas-sug>${P.todasSug ? "Ver menos" : "Ver las " + filas.length}</button></p>`;
          if (confirmadas) html += `<p class="resumen" style="margin-top:.5rem">Además, has confirmado ${confirmadas === 1 ? "1 temática o aviso" : confirmadas + " temáticas o avisos"} que ya estaban en la ficha.</p>`;
          html += '<p class="resumen" style="margin-top:.35rem">«En revisión»: el equipo todavía no ha cambiado la ficha. Los votos se cuentan cada noche.</p>';
        }
      }
      html += "</section>";
    }
    // Tus datos
    html += `<section class="pf-sec" aria-labelledby="pf-t-dat"><h2 id="pf-t-dat">Tus datos</h2><div class="pf-datos">
      <button class="enlace-suave boton-texto" type="button" data-pf-descargar>Descargar mis datos</button>
      ${conCuenta ? `<button class="enlace-suave boton-texto" type="button" data-accion="cuenta-salir">Cerrar sesión</button>
      <button class="enlace-suave boton-texto" type="button" data-accion="cuenta-borrar">Borrar mi cuenta y mis datos</button>` : ""}</div>
      <p class="resumen" style="margin-top:.6rem">${conCuenta
        ? "Solo guardamos un identificador anónimo, tus favoritos, tus listas, tus votos y tus valoraciones. Nunca tu correo."
        : "Sin cuenta, tus favoritos y tus listas solo están en este dispositivo."}</p></section></div>`;
    vistaEl.innerHTML = html;
  }
  function descargar() {
    const E = X.E, t = (id) => (E.porId.get(id) || {}).titulo || "";
    const datos = {
      generado: new Date().toISOString(),
      favoritos: [...E.favs].map((id) => ({ id, titulo: t(id) })),
      listas: E.listas.map((l) => ({ nombre: l.nombre, obras: l.obras.map((id) => ({ id, titulo: t(id) })) })),
      avisos_que_evito: [...E.evitar],
      valoraciones: (P.vals || []).map((v) => ({ id: v.obra, titulo: t(v.obra), liras: v.puntos / 2, fecha: v.fecha ? v.fecha.toISOString() : null, ...(X.VISTAS ? { vista: v.vista || null } : {}) })),
      ...(X.VISTAS ? { propositos: P.props || {} } : {}),
      descartadas_de_para_ti: [...(X.E.descartadas || [])].map((id) => ({ id, titulo: t(id) })),
      sugerencias: (P.sugs || []).map((d) => ({ id: d.obra, titulo: t(d.obra), encaja: d.encaja || [], sobra: d.sobra || [], nuevas: d.nuevas || [] })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "mis-datos-la-safoteca.json";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    X.toast("Descargando tus datos");
  }
  function vista(el, ctx) {
    X = ctx; vistaEl = el; P.todas = false; P.todasSug = false;
    pintarVista();
    cargar().then(pintarVista);
  }
  document.addEventListener("click", (e) => {
    if (!enPerfil() || !vistaEl.contains(e.target)) return;
    const o = e.target.closest("[data-pf-orden]"); if (o) { P.orden = o.dataset.pfOrden; return pintarVista(); }
    if (e.target.closest("[data-pf-ir-sug]")) { irA("pf-t-sug"); return; }
    const dsc = e.target.closest("[data-pt-descartar]");
    if (dsc) { descartar(Number(dsc.dataset.ptDescartar)); return; }
    if (e.target.closest("[data-pt-ver-descartadas]")) { abrirDescartadas(); return; }
    const pt = e.target.closest("[data-pt-tipo]");
    if (pt) { X.guardar.escribir("ptTipo", pt.dataset.ptTipo); pintarVista(); const b = vistaEl && vistaEl.querySelector(`[data-pt-tipo="${pt.dataset.ptTipo}"]`); if (b) b.focus(); return; }
    if (e.target.closest("[data-pf-todas]")) { P.todas = !P.todas; return pintarVista(); }
    if (e.target.closest("[data-pf-todas-sug]")) { P.todasSug = !P.todasSug; return pintarVista(); }
    if (e.target.closest("[data-pf-descargar]")) return descargar();
    const pp = e.target.closest("[data-pf-propositos]"); if (pp) return abrirPropositos(Number(pp.dataset.pfPropositos));
    const rs = e.target.closest("[data-pf-resumen]"); if (rs) return abrirResumen(Number(rs.dataset.pfResumen));
    const c = e.target.closest("[data-pf-cambiar]"); if (c) X.cambiarValor(Number(c.dataset.pfCambiar));
  });
  document.addEventListener("toggle", (e) => {
    const d = e.target; if (!d.classList || !d.classList.contains("pf-pleg")) return;
    if (d.open) P.abiertas.add(d.id); else P.abiertas.delete(d.id);
  }, true);
  // Al cambiar o quitar una valoración (desde la hoja), se actualiza la lista y las cifras.
  document.addEventListener("safoteca:valor", (e) => {
    if (!P.vals) return;
    const { id, puntos, vista = "" } = e.detail, v = P.vals.find((x) => x.obra === id);
    if (!puntos) P.vals = P.vals.filter((x) => x.obra !== id);
    else if (v) { v.puntos = puntos; v.fecha = new Date(); v.vista = vista; }
    else P.vals.push({ obra: id, puntos, fecha: new Date(), vista });
    pintarVista();
    const c = $("#cajon"); if (c && c.open) pintarCajon();
  });
  // Cuando llegan los recuentos (relacionadas colectivas), «Para ti» se vuelve a calcular.
  document.addEventListener("safoteca:votos", () => pintarVista());
  function cuentaCambiada(ctx) {
    X = ctx;
    const c = $("#cajon"), enVista = enPerfil();
    if (!(c && c.open) && !enVista) return;
    const uid = sesion() ? X.cuenta().fb.uid() : null;
    if (uid !== P.uid) { P.vals = null; P.sugs = null; cargar().then(() => { if (c && c.open) pintarCajon(); pintarVista(); }); }
    if (c && c.open) pintarCajon();
    pintarVista();
  }

  // Desde la tarjeta del Inicio: lee solo el documento de propósitos (si no estaba ya) y abre la hoja.
  async function propositos(anio, ctx) {
    X = ctx; if (!sesion()) return;
    const f = X.cuenta().fb, uid = f.uid();
    if (P.uid !== uid || !P.props) {
      try {
        const d = await f.F.getDoc(f.F.doc(f.db, "entornos", f.entorno, "usuarias", uid, "privado", "propositos"));
        if (P.uid !== uid) { P.uid = uid; P.vals = null; P.sugs = null; P.leido = 0; }
        P.props = d.exists() ? d.data().anios || {} : {};
      } catch (e) { console.warn("[propositos]", e); X.toast("No se han podido cargar tus propósitos. Comprueba tu conexión."); return; }
    }
    abrirPropositos(anio);
  }

  window.SafotecaPerfil = { abrirCajon, vista, cuentaCambiada, propositos };
})();
