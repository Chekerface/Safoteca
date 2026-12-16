// «Mi perfil» (PRE, config.js → perfil): se descarga solo cuando alguien toca su foto o abre #/perfil.
//  - Panel que entra por la derecha desde tu foto: tus cifras, «Avisos que evito», «Mi cuenta» y «Cerrar sesión».
//  - Página «Mi cuenta» (#/perfil): tus valoraciones (se cambian con la hoja de confirmación), tus listas,
//    tus sugerencias de temáticas y avisos con su estado y tus datos (descargar, cerrar sesión, borrar).
// Solo lee lo de la propia persona (las reglas de Firestore no dejan leer lo de nadie más).
(function () {
  "use strict";
  let X = null;                       // contexto que pasa app.js
  const P = { conf: null, hoy: 0, uid: null, vals: null, sugs: null, error: "", orden: "nota", todas: false, todasSug: false, cargando: null, leido: 0 };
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
    ]).then(([v, s, c, l]) => {
      if (P.uid !== uid) return;
      P.conf = c && c.exists() ? c.data() : { propuso: false, valoraciones: 0, nuevas: false };
      const lim = l && l.exists() ? l.data() : null, dia = lim && fechaDe(lim.ts);
      P.hoy = dia && dia.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10) ? (lim.obras || []).length : 0;
      P.error = "";
      P.vals = v.docs.map((d) => d.data()).filter((d) => d.puntos > 0 && X.E.porId.has(d.obra))
        .map((d) => ({ obra: d.obra, puntos: d.puntos | 0, fecha: fechaDe(d.actualizado) }));
      P.vals.forEach((d) => X.E.misValores.set(d.obra, d.puntos));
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
    const vistos = new Set([...vals.map((v) => v.obra), ...E.favs]);
    const peso = new Map();
    vals.forEach((v) => { if (v.puntos >= 7) peso.set(v.obra, (v.puntos - 5) / 5); else if (v.puntos <= 4) peso.set(v.obra, -0.5 * (5 - v.puntos) / 5); });
    E.favs.forEach((id) => peso.set(id, Math.max(peso.get(id) || 0, 0.6)));
    const punt = new Map(), motivo = new Map();
    peso.forEach((w, s) => {
      const o = E.porId.get(s); if (!o) return;
      const rel = X.relIds(o); if (!rel.length) return;
      rel.forEach((r, k) => {
        if (vistos.has(r) || !E.porId.has(r)) return;
        const c = w * (1 - k / rel.length);
        punt.set(r, (punt.get(r) || 0) + c);
        if (c > 0 && (!motivo.has(r) || c > motivo.get(r).c)) motivo.set(r, { s, c });
      });
    });
    const orden = [...punt].filter(([r, v]) => v > 0 && motivo.has(r) && !X.tieneEvitado(E.porId.get(r))).sort((a, b) => b[1] - a[1]).map(([r]) => r);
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
      cuerpo = '<p class="resumen">De momento no tenemos más obras parecidas a las que te gustan. Prueba a valorar alguna más.</p>';
    } else {
      cuerpo = `<div class="carrusel">${lista.map(({ id, motivo }) => X.tarjeta(X.E.porId.get(id))
        .replace(/<p class="meta">[\s\S]*?<\/p>/, `<p class="pt-motivo">Porque te gustó <b>${X.esc(X.E.porId.get(motivo).titulo)}</b></p>`)).join("")}</div>
        <p class="resumen" style="margin-top:.5rem">Según lo que has valorado y guardado. Solo lo ves tú.</p>`;
    }
    return `<section class="pf-sec" aria-labelledby="pf-t-pt"><h2 id="pf-t-pt">Para ti</h2>${cuerpo}</section>`;
  }

  // ---------- «Tu participación»: qué falta para sugerir temáticas y avisos que no están en la lista ----------
  // Permiso (confianza/{uid}.nuevas, cada noche): haber enviado una obra con «Proponer» y haber valorado 5. Con
  // permiso solo queda la línea «Colaboradora»; sin él, los dos pasos con lo que falta y un enlace para hacerlo.
  const PARA_NUEVAS = 5, MAX_DIA = 30;
  function seccionParticipacion() {
    if (!X.CFG.votarEtiquetas || !P.conf || !P.vals) return "";
    const hoy = P.hoy ? `<p class="resumen pp-hoy">Hoy has votado temáticas o avisos en ${P.hoy} de ${MAX_DIA} obras.</p>` : "";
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
  function pintarVista() {
    if (!enPerfil()) return;
    const E = X.E, conCuenta = sesion();
    let html = `<h1 class="solo-lectores">Mi cuenta</h1><div class="perfil">
      <div class="pf-cab">${cabecera(56)}</div>${conCuenta ? cifras() : ""}`;
    if (!conCuenta) {
      html += X.CFG.cuentas ? `<div class="cuenta-aviso"><p>Entra con tu cuenta de Google para tener tus favoritos y tus listas en todos tus dispositivos${X.VALORAR ? ", y para valorar las obras" : ""}.</p>
        <button class="boton" type="button" data-accion="cuenta-entrar">${X.esc(X.textoEntrar())}</button></div>` : "";
    }
    if (P.error) html += `<p class="nota">${X.esc(P.error)}</p>`;
    if (conCuenta) html += seccionParticipacion();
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
        html += `<div class="pf-orden" role="group" aria-label="Ordenar"><button class="chip" type="button" data-pf-orden="nota" aria-pressed="${P.orden === "nota"}">Mejor valoradas</button><button class="chip" type="button" data-pf-orden="fecha" aria-pressed="${P.orden === "fecha"}">Más recientes</button></div>
          <ul class="pf-lista">${vis.map((v) => {
            const o = E.porId.get(v.obra);
            return `<li class="pf-val"><a class="pf-val__poster" href="#/obra/${o.id}" tabindex="-1" aria-hidden="true">${X.poster(o)}</a>
              <div><a href="#/obra/${o.id}">${X.esc(o.titulo)}</a><div class="pf-val__meta">${X.esc([X.TIPO[o.tipo], X.anios(o)].filter(Boolean).join(" "))}${v.fecha ? " · " + hace(v.fecha) : ""}</div></div>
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
      valoraciones: (P.vals || []).map((v) => ({ id: v.obra, titulo: t(v.obra), liras: v.puntos / 2, fecha: v.fecha ? v.fecha.toISOString() : null })),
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
    if (e.target.closest("[data-pf-todas]")) { P.todas = !P.todas; return pintarVista(); }
    if (e.target.closest("[data-pf-todas-sug]")) { P.todasSug = !P.todasSug; return pintarVista(); }
    if (e.target.closest("[data-pf-descargar]")) return descargar();
    const c = e.target.closest("[data-pf-cambiar]"); if (c) X.cambiarValor(Number(c.dataset.pfCambiar));
  });
  // Al cambiar o quitar una valoración (desde la hoja), se actualiza la lista y las cifras.
  document.addEventListener("safoteca:valor", (e) => {
    if (!P.vals) return;
    const { id, puntos } = e.detail, v = P.vals.find((x) => x.obra === id);
    if (!puntos) P.vals = P.vals.filter((x) => x.obra !== id);
    else if (v) { v.puntos = puntos; v.fecha = new Date(); }
    else P.vals.push({ obra: id, puntos, fecha: new Date() });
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

  window.SafotecaPerfil = { abrirCajon, vista, cuentaCambiada };
})();
