/* La Safoteca · aplicación (sin dependencias, sin servidores)
   Lee web/data/obras.json y web/data/catalogos.json.
   Favoritos y preferencias se guardan solo en el dispositivo de cada persona. */
(() => {
  "use strict";

  const CFG = window.SAFOTECA_CONFIG || {};
  const ALMACEN = CFG.almacen || "safoteca.";   // PRE usa «safoteca-pre.» (config.js) para no mezclarse con PRO
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const seguro = (u) => /^https?:\/\//i.test(u);

  // ---------- Almacenamiento local (nunca falla si el navegador lo bloquea) ----------
  const memoria = {};
  const guardar = {
    leer(k, def) {
      try { const v = localStorage.getItem(ALMACEN + k); return v === null ? def : JSON.parse(v); }
      catch { return k in memoria ? memoria[k] : def; }
    },
    escribir(k, v) {
      memoria[k] = v;
      try { localStorage.setItem(ALMACEN + k, JSON.stringify(v)); } catch { /* sin almacenamiento */ }
      // con la sesión iniciada, cada cambio de favoritos o listas se sube también a la cuenta (agrupado)
      if ((k === "favs" || k === "listas" || k === "descartadas") && cuenta && cuenta.cambiado && !aplicandoCuenta) cuenta.cambiado();
    },
    borrar() {
      Object.keys(memoria).forEach((k) => delete memoria[k]);
      try { Object.keys(localStorage).filter((k) => k.startsWith(ALMACEN)).forEach((k) => localStorage.removeItem(k)); } catch { /* nada */ }
    },
  };

  // ---------- Cuenta (opcional, Firebase): ver js/cuenta.js ----------
  // Solo existe si config.js trae «cuentas» con la configuración de Firebase. Si no, todo sigue solo en el dispositivo.
  const CUENTA = CFG.cuentas && CFG.cuentas.firebase && CFG.cuentas.firebase.apiKey ? CFG.cuentas : null;
  let cuenta = null, aplicandoCuenta = false;

  // ---------- Estado ----------
  const E = {
    obras: [], porId: new Map(), cat: { generos: [], tematicas: [], avisos: [] }, meta: {},
    favs: new Set(guardar.leer("favs", [])),
    descartadas: new Set(guardar.leer("descartadas", [])),   // obras que no quieres ver en «Para ti» (Mi perfil)
    listas: guardar.leer("listas", []).filter((l) => l && l.id && Array.isArray(l.obras)),
    listasCambiado: false,
    // «Sexo implícito» pasó a llamarse «Sexo» (17/11/2026): quien lo evitaba sigue evitándolo
    evitar: new Set(guardar.leer("evitar", []).map((k) => (k === "sexo implicito" ? "sexo" : k))),
    verAvisos: guardar.leer("verAvisos", false),
    introVista: guardar.leer("intro", false),
    campanaCerrada: guardar.leer("campana", ""),
    cargado: false, navegado: false, abrirAlCargar: null, evitarCambiado: false, F: null,
  };

  // ---------- Iconos ----------
  const svg = (d, extra = "") => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
  const ICONO = {
    menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
    atras: svg('<path d="M15 5l-7 7 7 7"/>'),
    filtro: svg('<path d="M4 5h16l-6.500 8v5.500L10.500 20v-7z"/>'),
    inicio: svg('<path d="M4 11l8-7 8 7v8.500a1 1 0 0 1-1 1h-4V15H9v5.500H5a1 1 0 0 1-1-1z"/>'),
    claqueta: svg('<rect x="3" y="9" width="18" height="11" rx="2"/><path d="M3 9l2.500-4.500h4L7 9M9.500 9L12 4.500h4L13.500 9M16 9l2.500-4.500H21"/>'),
    corazon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.500s-8-4.900-8-11.200A4.600 4.600 0 0 1 12 6.800a4.600 4.600 0 0 1 8 2.500c0 6.300-8 11.200-8 11.200z"/></svg>',
    ojoNo: svg('<path d="M3 3l18 18M10.600 6.100A9.900 9.900 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-2.600 3.300M6.600 6.600C4.300 8.100 3 12 3 12s4 6 9 6c1.600 0 3-.400 4.300-1"/>'),
    persona: svg('<circle cx="12" cy="8.500" r="3.800"/><path d="M4.500 20c.800-3.900 3.800-6 7.500-6s6.700 2.100 7.500 6"/>'),
    lupa: svg('<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>'),
    cerrar: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    bandera: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>', 'width="18" height="18"'),
    compartir: svg('<circle cx="18" cy="5" r="2.600"/><circle cx="6" cy="12" r="2.600"/><circle cx="18" cy="19" r="2.600"/><path d="M8.300 10.700l7.400-4.200M8.300 13.300l7.400 4.200"/>', 'width="22" height="22"'),
    personas: svg('<circle cx="9" cy="8" r="3.200"/><path d="M3.500 19.500c.600-3.300 2.800-5 5.500-5s4.900 1.700 5.500 5"/><circle cx="16.500" cy="9" r="2.600"/><path d="M15.500 14.600c2.600-.300 4.500 1.200 5 4.400"/>', 'width="15" height="15"'),
    fuera: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', 'width="18" height="18"'),
  };

  // ---------- Votos de temáticas y avisos (B3) ----------
  // config.js → votarEtiquetas: { minimo, confirmada }. La hoja para votar y la revisión del equipo están en
  // js/etiquetas.js (se descarga al abrirlas). Aquí solo se leen los recuentos de anoche (data/votos.json, los
  // escribe la acción «Publicar web» cada noche con tools/contar_votos.py) para poner la señal en la ficha.
  const VOTAR = !!(CFG.votarEtiquetas && CUENTA);
  function senal(o, tipo, nombre) {
    const V = E.votos && E.votos.obras && E.votos.obras[o.id];
    const c = V && V[tipo] && V[tipo][nombre];
    if (!c) return null;
    const [si, no] = c, n = si + no, cfg = CFG.votarEtiquetas;
    if (n < (cfg.minimo || 5)) return null;
    const mantenida = (V.q || []).includes(tipo + ":" + nombre);   // el equipo ya decidió que se queda
    if (no > si && !mantenida) return { duda: true };
    if (si / n >= (cfg.confirmada || 0.75)) return { n: si };
    return null;
  }
  function cargarVotos() {
    if (!(VOTAR || VALORAR) || cargarVotos.p) return;
    cargarVotos.p = fetch("data/votos.json").then((r) => (r.ok ? r.json() : null)).then((v) => {
      if (!v || !v.obras) return;
      E.votos = v;
      rellenarMinis();
      if (rutaActual().ruta.startsWith("/obra/") && !hoja().open) { const y = scrollY; pintar(false); scrollTo(0, y); }
      document.dispatchEvent(new CustomEvent("safoteca:votos"));
    }).catch(() => { /* sin recuentos: la ficha se ve como siempre */ });
  }

  // ---------- Valoraciones con liras ----------
  // config.js → valorar: { minimo }. Cada persona valora de 0,5 a 5 liras (se guarda como 1 a 10 «puntos») en
  // Firestore: entornos/{env}/valoraciones/{obra}_{uid}. La media la calcula cada noche tools/contar_votos.py y llega
  // en data/votos.json → obras[id].v = [media, nº de valoraciones]. Solo se enseña con «minimo» valoraciones o más.
  const VALORAR = !!(CFG.valorar && CUENTA);
  // «La he visto» (config.js → vistas): al valorar se apunta también el día en que la viste (marcado por defecto con
  // el de hoy). Se guarda en la misma valoración (campo «vista»: "AAAA-MM-DD" o null) y sirve para «Vistas en el año»,
  // los propósitos y el resumen del año de «Mi perfil». Solo lo ve cada persona.
  const VISTAS = !!(CFG.vistas && VALORAR);
  // Valoraciones de antes de «La he visto»: cuentan como vistas el día en que se valoraron.
  const vistaDe = (d) => ("vista" in d ? d.vista || "" : (() => { const t = d.actualizado, f = t && (t.toDate ? t.toDate() : t.seconds ? new Date(t.seconds * 1000) : null);
    return f ? new Date(f.getTime() - f.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : ""; })());
  // «Mi perfil» y navegación limpia (PRE): tu foto en la cabecera abre el perfil desde la derecha; la barra de abajo
  // solo con iconos; sin el nombre de la pestaña arriba; el filtro dentro del buscador; la lupa flotante solo al bajar.
  const PERFIL = !!CFG.perfil;
  if (PERFIL) document.documentElement.classList.add("nav-nueva");
  const mediaDe = (id) => {
    const v = E.votos && E.votos.obras && E.votos.obras[id] && E.votos.obras[id].v;
    return v && v[1] >= ((CFG.valorar && CFG.valorar.minimo) || 3) ? { m: v[0], n: v[1] } : null;
  };
  const decimal = (x) => x.toLocaleString("es-ES", { maximumFractionDigits: 1 });
  const lirasHTML = (x) => [1, 2, 3, 4, 5].map((i) => `<span class="lira" style="--p:${x >= i ? 100 : x >= i - 0.5 ? 50 : 0}%"><i></i><b></b></span>`).join("");
  const miniValor = (id) => { const x = mediaDe(id); return x ? `<span class="lira lira--mini" style="--p:100%"><i></i><b></b></span>${decimal(x.m)}` : ""; };
  function rellenarMinis() { $$("[data-val]").forEach((e) => { e.innerHTML = miniValor(Number(e.dataset.val)); e.hidden = !e.innerHTML; }); }
  function bloqueMedia(id) {
    const x = mediaDe(id);
    if (!x) {
      // Sin media todavía: liras grises y el mismo enlace a valorar. Con 1 o 2 valoraciones no se dice cuántas.
      const v = E.votos && E.votos.obras && E.votos.obras[id] && E.votos.obras[id].v;
      const texto = !E.votos ? "" : v && v[1] ? "Sin valoraciones suficientes · " : "Sin valoraciones · ";
      return `<button type="button" class="val-media val-media--vacia" data-accion="ir-valorar" aria-label="${esc(texto.replace(" · ", ""))}${texto ? ". " : ""}Ir a valorar">
        <span class="val-media__fila"><span class="liras" aria-hidden="true">${lirasHTML(0)}</span></span>
        <span class="val-media__n">${texto}<u>Valorar</u></span></button>`;
    }
    return `<button type="button" class="val-media" data-accion="ir-valorar" aria-label="Media: ${decimal(x.m)} liras de 5, con ${x.n} valoraciones. Ir a valorar">
      <span class="val-media__fila"><span class="liras" aria-hidden="true">${lirasHTML(Math.round(x.m * 2) / 2)}</span><b>${decimal(x.m)}</b></span>
      <span class="val-media__n">${x.n} valoraciones · <u>Valorar</u></span></button>`;
  }
  E.misValores = new Map();   // id de obra → puntos (1–10) de esta persona; 0 = sin valorar
  E.misVistas = new Map();    // id de obra → "AAAA-MM-DD" en que la vio, o "" si desmarcó «La he visto»
  // Capacidad: lo leído se reutiliza durante RELEER ms en lugar de leer Firebase en cada ficha. E.valLeido: id → hora
  // de la última lectura de esa obra; E.valTodas: hora en que «Mi cuenta» leyó TODAS tus valoraciones (las que no
  // estén, son 0).
  const RELEER = 10 * 60000;
  E.valLeido = new Map(); E.valTodas = 0;
  const textoValor = (p) => (p ? `${decimal(p / 2)} ${p === 2 ? "lira" : "liras"}` : "Sin valorar");
  function cuerpoValorar(id) {
    const conCuenta = conSesion() && cuenta.fb;
    const p = E.misValores.get(id);
    let pie = "";
    if (!conSesion()) {
      pie = guardar.leer("cuenta", false) ? '<p class="resumen">Cargando tu cuenta…</p>'
        : `<p class="resumen" style="margin-bottom:.75rem">Entra con tu cuenta de Google para valorar.</p><button class="boton" type="button" data-accion="cuenta-entrar">${textoEntrar()}</button>`;
    }
    return `<h2 id="t-val">Tu valoración</h2>
      <div class="val-fila"><span class="liras liras--control" id="val-control" data-obra="${id}" role="slider" tabindex="${conCuenta ? 0 : -1}"
        aria-label="${p ? "Tu valoración. Pulsa Intro para cambiarla" : "Tu valoración"}" aria-valuemin="0" aria-valuemax="5" aria-valuenow="${(p || 0) / 2}" aria-valuetext="${textoValor(p || 0)}" ${conCuenta && p !== undefined ? "" : 'aria-disabled="true"'}>${lirasHTML((p || 0) / 2)}</span>
        ${conCuenta ? `<span class="val-texto" id="val-texto">${p === undefined ? "Cargando…" : textoValor(p)}</span>` : ""}
        ${conCuenta && p ? '<button type="button" class="enlace-suave boton-texto val-cambiar" data-accion="cambiar-valor">Cambiar</button>' : ""}</div>${VISTAS && conCuenta && p ? lineaVista(id) : ""}${pie}`;
  }
  // Una sola línea, discreta (como en Letterboxd): la casilla marcada guarda la fecha; desmarcada, no se guarda nada.
  function lineaVista(id) {
    const v = E.misVistas.get(id) || "";
    return `<div class="val-vista"><label><input type="checkbox" id="val-visto" data-obra="${id}"${v ? " checked" : ""}> ${v ? "Vista el" : "La he visto"}</label>
      ${v ? `<input type="date" id="val-fecha" data-obra="${id}" value="${v}" max="${hoyISO()}" aria-label="Día en que la viste">` : ""}</div>`;
  }
  function repintarValorar() {
    const b = $("#bloque-valorar"); if (!b) return;
    const id = Number(b.dataset.obra);
    const foco = document.activeElement && document.activeElement.id === "val-control";
    b.innerHTML = cuerpoValorar(id);
    if (foco) { const c = $("#val-control"); if (c) c.focus({ preventScroll: true }); }
  }
  // Se vuelve a leer al abrir la ficha (puede haber cambiado en otro dispositivo), salvo que se haya leído hace menos
  // de 10 minutos.
  async function leerMiValor(id) {
    if (!(conSesion() && cuenta.fb)) return;
    const ahora = Date.now();
    if (ahora - (E.valLeido.get(id) || 0) < RELEER || ahora - E.valTodas < RELEER) {
      if (!E.misValores.has(id)) E.misValores.set(id, 0);
      repintarValorar(); return;
    }
    const f = cuenta.fb, turno = (leerMiValor.turno = (leerMiValor.turno || 0) + 1);
    try {
      const d = await f.F.getDoc(f.F.doc(f.db, "entornos", f.entorno, "valoraciones", `${id}_${f.uid()}`));
      if (turno !== leerMiValor.turno || valorando.t) return;
      E.misValores.set(id, d.exists() ? d.data().puntos | 0 : 0);
      if (d.exists()) E.misVistas.set(id, vistaDe(d.data())); else E.misVistas.delete(id);
      E.valLeido.set(id, Date.now());
    } catch (e) { console.warn("[valorar]", e); if (!E.misValores.has(id)) E.misValores.set(id, 0); }
    repintarValorar();
  }
  const valorando = { t: null };
  function valorar(id, puntos, aviso) {
    if (!(conSesion() && cuenta.fb)) { toast("Entra con tu cuenta de Google para valorar."); return; }
    if (!E.misValores.has(id)) return;
    // Primera valoración de una obra: «La he visto» sale marcada con el día de hoy.
    if (VISTAS && puntos && !E.misValores.get(id) && !E.misVistas.has(id)) E.misVistas.set(id, hoyISO());
    if (!puntos) E.misVistas.delete(id);
    E.misValores.set(id, puntos); E.valLeido.set(id, Date.now()); repintarValorar();
    document.dispatchEvent(new CustomEvent("safoteca:valor", { detail: { id, puntos, vista: E.misVistas.get(id) || "" } }));
    clearTimeout(valorando.t);
    valorando.t = setTimeout(async () => {
      valorando.t = null;
      const f = cuenta.fb, ref = f.F.doc(f.db, "entornos", f.entorno, "valoraciones", `${id}_${f.uid()}`);
      try {
        if (!puntos) await f.F.deleteDoc(ref);
        else await f.F.setDoc(ref, { obra: id, uid: f.uid(), puntos, ...(VISTAS ? { vista: E.misVistas.get(id) || null } : {}), actualizado: f.F.serverTimestamp() });
        toast(aviso || (puntos ? "Valoración guardada" : "Valoración quitada"));
      } catch (e) { console.warn("[valorar]", e); toast("No se ha podido guardar tu valoración. Inténtalo de nuevo."); }
    }, 700);
  }
  // Punto de las liras bajo el dedo o el ratón: mitad izquierda = media lira.
  function puntosEn(c, x) {
    const r = c.getBoundingClientRect(), w = r.width / 5, d = Math.max(0, Math.min(r.width - 1, x - r.left)), i = Math.floor(d / w);
    return i * 2 + (d - i * w < w / 2 ? 1 : 2);
  }
  document.addEventListener("click", (e) => {
    const c = e.target.closest("#val-control"); if (!c) return;
    const id = Number(c.dataset.obra), p = puntosEn(c, e.clientX);
    // Con una valoración ya dada, un toque no la cambia: abre la hoja para cambiarla (evita cambios sin querer).
    if (E.misValores.get(id)) { abrirCambiarValor(id); return; }
    // Con «La he visto», la primera valoración también se confirma en la hoja (nota tocada + «Vista el» de hoy).
    if (VISTAS && E.misValores.has(id)) { abrirCambiarValor(id, p); return; }
    valorar(id, p);
  });
  document.addEventListener("pointermove", (e) => {
    const c = e.target.closest && e.target.closest("#val-control");
    if (!c || e.pointerType !== "mouse" || c.getAttribute("aria-disabled") || E.misValores.get(Number(c.dataset.obra))) return;
    const p = puntosEn(c, e.clientX); c.innerHTML = lirasHTML(p / 2);
    const t = $("#val-texto"); if (t) t.textContent = textoValor(p);
  });
  document.addEventListener("pointerout", (e) => {
    if (e.target.closest && e.target.closest("#val-control") && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("#val-control"))) repintarValorar();
  });
  document.addEventListener("keydown", (e) => {
    if (!e.target.closest || !e.target.closest("#val-control")) return;
    const id = Number(e.target.dataset.obra), p = E.misValores.get(id); if (p === undefined) return;
    if (p && ["ArrowRight", "ArrowUp", "ArrowLeft", "ArrowDown", "Home", "End", "Enter", " "].includes(e.key)) { e.preventDefault(); abrirCambiarValor(id); return; }
    const n = { ArrowRight: p + 1, ArrowUp: p + 1, ArrowLeft: p - 1, ArrowDown: p - 1, Home: 0, End: 10 }[e.key];
    if (VISTAS && ["ArrowRight", "ArrowUp", "End", "Enter", " "].includes(e.key)) { e.preventDefault(); abrirCambiarValor(id, n || 1); return; }
    if (n === undefined) return;
    e.preventDefault(); valorar(id, Math.max(0, Math.min(10, n)));
  });
  document.addEventListener("change", (e) => {
    const c = e.target.closest && e.target.closest("#val-visto, #val-fecha"); if (!c) return;
    const id = Number(c.dataset.obra); if (!E.misValores.get(id)) return;
    if (c.id === "val-visto") E.misVistas.set(id, c.checked ? hoyISO() : "");
    else if (c.value) E.misVistas.set(id, c.value > hoyISO() ? hoyISO() : c.value);
    else return;
    valorar(id, E.misValores.get(id), E.misVistas.get(id) ? "Guardado: la has visto" : "Guardado");
    if (c.id === "val-visto") { const n = $(c.checked ? "#val-fecha" : "#val-visto"); if (n) n.focus(); }
  });
  // Hoja «Cambiar tu valoración»: solo guarda al pulsar «Guardar»; «Quitar» pide un segundo toque.
  // Con «La he visto» (VISTAS) sirve también para la primera valoración («Valorar», con la nota tocada) y lleva la
  // casilla «Vista el [fecha]» (marcada con hoy la primera vez; si ya la tenía, con su fecha).
  const CV = { id: 0, nuevo: 0, quitar: false, primera: false, vista: "", vistaAntes: "" };
  function abrirCambiarValor(id, inicial) {
    const o = E.porId.get(id), p = E.misValores.get(id) || 0; if (!o) return;
    const primera = !p; if (primera && !(VISTAS && inicial)) return;
    const v = primera ? hoyISO() : E.misVistas.get(id) || "";
    Object.assign(CV, { id, nuevo: primera ? inicial : p, quitar: false, primera, vista: v, vistaAntes: primera ? "" : v });
    const h = hoja(); h.dataset.modo = "valor";
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">${primera ? "Valorar" : "Cambiar tu valoración"}</h2></div>
      <div class="hoja__cuerpo cv-cuerpo" id="cv-cuerpo"></div>
      <div class="hoja__pie"><button class="boton" type="button" id="cv-guardar" disabled>${primera ? "Guardar valoración" : "Guardar"}</button><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cancelar</button></div>`;
    pintarCambiarValor();
    if (!h.open) h.showModal();
    const c = $("#cv-control"); if (c) c.focus();
  }
  function pintarCambiarValor(foco) {
    const o = E.porId.get(CV.id), p = E.misValores.get(CV.id) || 0, cuerpo = $("#cv-cuerpo"); if (!o || !cuerpo) return;
    cuerpo.innerHTML = `<div class="cv-obra">${poster(o)}<div><b>${esc(o.titulo)}</b><small>${esc([TIPO[o.tipo], anios(o)].filter(Boolean).join(" "))}</small></div></div>
      <p class="cv-antes">${CV.primera ? (VISTAS ? "Elige tu nota. Puedes desmarcar «Vista» si aún no la has visto." : "Elige tu nota.") : `Ahora: <b>${textoValor(p)}</b>. Toca las liras para elegir la nueva nota.`}</p>
      <div class="val-fila cv-fila"><span class="liras liras--control" id="cv-control" role="slider" tabindex="0" aria-label="Nueva valoración"
        aria-valuemin="0.5" aria-valuemax="5" aria-valuenow="${CV.nuevo / 2}" aria-valuetext="${textoValor(CV.nuevo)}">${lirasHTML(CV.nuevo / 2)}</span>
        <span class="val-texto">${textoValor(CV.nuevo)}</span></div>
      ${VISTAS ? `<div class="cv-vista"><label><input type="checkbox" id="cv-visto"${CV.vista ? " checked" : ""}> ${CV.vista ? "Vista el" : "La he visto"}</label>
        ${CV.vista ? `<input type="date" id="cv-fecha" value="${CV.vista}" max="${hoyISO()}" aria-label="Día en que la viste">` : ""}</div>` : ""}
      ${CV.primera ? "" : `<p><button type="button" class="enlace-suave boton-texto cv-quitar" id="cv-quitar">${CV.quitar ? "Toca otra vez para quitarla" : "Quitar mi valoración"}</button></p>`}`;
    const g = $("#cv-guardar"); if (g) g.disabled = !CV.nuevo || (CV.nuevo === p && CV.vista === CV.vistaAntes);
    if (foco) { const c = $(foco); if (c) c.focus(); }
  }
  function cerrarCambiarValor(puntos) {
    const id = CV.id; hoja().close();
    if (puntos === undefined || !E.misValores.has(id)) return;
    if (VISTAS && puntos) E.misVistas.set(id, CV.vista);
    valorar(id, puntos, CV.primera && VISTAS && CV.vista ? "Guardado: la has visto" : undefined);
  }
  document.addEventListener("change", (e) => {
    const h = hoja(); if (!h.open || h.dataset.modo !== "valor") return;
    const c = e.target.closest && e.target.closest("#cv-visto, #cv-fecha"); if (!c) return;
    if (c.id === "cv-visto") CV.vista = c.checked ? (CV.vistaAntes || hoyISO()) : "";
    else if (c.value) CV.vista = c.value > hoyISO() ? hoyISO() : c.value;
    else return;
    pintarCambiarValor(c.id === "cv-visto" ? (CV.vista ? "#cv-fecha" : "#cv-visto") : "#cv-fecha");
  });
  document.addEventListener("click", (e) => {
    const h = hoja(); if (!h.open || h.dataset.modo !== "valor") return;
    const c = e.target.closest("#cv-control");
    if (c) { CV.nuevo = puntosEn(c, e.clientX); CV.quitar = false; pintarCambiarValor("#cv-control"); return; }
    if (e.target.closest("#cv-guardar")) { cerrarCambiarValor(CV.nuevo); return; }
    if (e.target.closest("#cv-quitar")) {
      if (!CV.quitar) { CV.quitar = true; pintarCambiarValor("#cv-quitar"); return; }
      cerrarCambiarValor(0);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (!e.target.closest || !e.target.closest("#cv-control")) return;
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d) return;
    e.preventDefault(); CV.nuevo = Math.max(1, Math.min(10, CV.nuevo + d)); pintarCambiarValor("#cv-control");
  });
  // La hoja de votar y la pantalla de revisión solo se descargan cuando alguien las abre.
  const cargarEtiquetas = () => (window.SafotecaEtiquetas ? Promise.resolve() : (cargarEtiquetas.p ||= new Promise((ok, mal) => {
    const s = document.createElement("script"); s.src = "js/etiquetas.js"; s.onload = ok;
    s.onerror = () => { cargarEtiquetas.p = null; mal(); }; document.head.appendChild(s);
  })));
  const ctxEtiquetas = () => ({
    CFG, E, esc, norm, toast, hoja, guardar, conSesion, cargarCuenta, textoEntrar,
    cuenta: () => cuenta, repintarFicha: () => { if (rutaActual().ruta.startsWith("/obra/")) { const y = scrollY; pintar(false); scrollTo(0, y); } },
  });
  const cargarPerfil = () => (window.SafotecaPerfil ? Promise.resolve() : (cargarPerfil.p ||= new Promise((ok, mal) => {
    const s = document.createElement("script"); s.src = "js/perfil.js"; s.onload = ok;
    s.onerror = () => { cargarPerfil.p = null; mal(); }; document.head.appendChild(s);
  })));
  const ctxPerfil = () => ({
    CFG, E, esc, toast, poster, lirasHTML, decimal, textoValor, TIPO, anios, conSesion, textoEntrar, fotoCuenta, ICONO, VALORAR,
    tarjeta, tieneEvitado, relIds, VISTAS, vistaDe, hoyISO, hoja, calendarioVistas, guardar,
    cuenta: () => cuenta, abrirEvitar: () => abrirHoja("evitar"), cambiarValor: (id) => abrirCambiarValor(id),
  });
  function abrirPerfil() {
    cargarPerfil().then(() => window.SafotecaPerfil.abrirCajon(ctxPerfil()))
      .catch(() => toast("No hemos podido cargarlo. Comprueba tu conexión."));
  }
  function abrirVotar(id, tipo) {
    cargarEtiquetas().then(() => window.SafotecaEtiquetas.abrir(id, ctxEtiquetas(), tipo))
      .catch(() => toast("No hemos podido cargarlo. Comprueba tu conexión."));
  }

  // ---------- Utilidades de datos ----------
  const TIPO = { serie: "Serie", pelicula: "Película", libro: "Libro", comic: "Cómic" };
  const PLATAFORMAS = {
    "netflix.com": "Netflix", "primevideo.com": "Prime Video", "amazon.es": "Amazon", "amazon.com": "Amazon",
    "disneyplus.com": "Disney+", "hbomax.com": "HBO Max", "max.com": "Max", "filmin.es": "Filmin", "filmin.com": "Filmin",
    "rtve.es": "RTVE Play", "youtube.com": "YouTube", "youtu.be": "YouTube", "vimeo.com": "Vimeo",
    "tv.apple.com": "Apple TV+", "movistarplus.es": "Movistar Plus+", "atresplayer.com": "Atresplayer",
    "mitele.es": "Mitele", "crunchyroll.com": "Crunchyroll", "paramountplus.com": "Paramount+", "mubi.com": "MUBI",
  };
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
  const nombreSitio = (u) => {
    const h = host(u);
    const k = Object.keys(PLATAFORMAS).find((d) => h === d || h.endsWith("." + d));
    return k ? PLATAFORMAS[k] : h;
  };
  // Plataformas: el exportador reconoce cada enlace (n = plataforma, p = país de 2 letras o INT, u = enlace).
  const PAIS = { ES: "España", US: "EE. UU.", GB: "Reino Unido", CA: "Canadá", JP: "Japón", MX: "México", PA: "Panamá", FR: "Francia", DE: "Alemania", IT: "Italia", PT: "Portugal", AR: "Argentina", CO: "Colombia", CL: "Chile", AU: "Australia" };
  const delPais = (x) => x.p === "ES" || x.p === "INT";            // plataformas que se muestran siempre
  const clavePlat = (x) => (delPais(x) ? x.n : `${x.n} · ${PAIS[x.p] || x.p}`);
  // En las portadas (tarjetas) solo el año de inicio; dentro de la ficha puede ir el rango.
  const anios = (o) => (o.anio ? (o.anio_fin && o.anio_fin !== o.anio ? `${o.anio}–${o.anio_fin}` : `${o.anio}`) : "");
  const edadNum = (o) => (o.edad == null ? null : o.edad === "TP" ? 0 : parseInt(o.edad, 10));
  const textoEdad = (o) => (o.edad == null ? "" : o.edad === "TP" ? "Todos los públicos" : `+${o.edad}`);
  const az = (a, b) => norm(a.titulo).localeCompare(norm(b.titulo), "es");

  // Evitar un aviso ignora mayúsculas, tildes y puntuación ("Sindrome de la lesbiana muerta." cuenta como
  // "Síndrome de la lesbiana muerta"). Las etiquetas se muestran siempre tal cual están en los datos.
  const claveAviso = (n) => norm(n).replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
  const tieneEvitado = (o) => o.avisos.some((a) => E.evitar.has(claveAviso(a.nombre)));
  const visibles = () => E.obras.filter((o) => !tieneEvitado(o));
  const ocultas = () => E.obras.length - visibles().length;

  // ---------- Filtros (viven en la dirección: se pueden compartir) ----------
  const separar = (v) => (v || "").split("|").filter(Boolean);
  function filtrosDe(p) {
    return {
      q: p.get("q") || "", tipo: p.get("tipo") || "", gen: separar(p.get("gen")), tem: separar(p.get("tem")),
      rel: separar(p.get("rel")), final: p.get("final") === "si" ? "si" : "", plat: separar(p.get("plat")), otros: p.get("otros") === "1",
      act: separar(p.get("act")), dir: separar(p.get("dir")),
      edad: p.get("edad") ?? "", orden: p.get("orden") || "az",
    };
  }
  function paramsDe(f) {
    const p = new URLSearchParams();
    if (f.q) p.set("q", f.q);
    if (f.tipo) p.set("tipo", f.tipo);
    if (f.gen.length) p.set("gen", f.gen.join("|"));
    if (f.tem.length) p.set("tem", f.tem.join("|"));
    if (f.act.length) p.set("act", f.act.join("|"));
    if (f.dir.length) p.set("dir", f.dir.join("|"));
    if (f.rel.length) p.set("rel", f.rel.join("|"));
    if (f.final) p.set("final", f.final);
    if (f.plat.length) p.set("plat", f.plat.join("|"));
    if (f.otros) p.set("otros", "1");
    if (f.edad !== "") p.set("edad", f.edad);
    if (f.orden !== "az") p.set("orden", f.orden);
    return p.toString();
  }
  const activos = (f) => (f.q ? 1 : 0) + (f.tipo ? 1 : 0) + f.gen.length + f.tem.length + f.act.length + f.dir.length + f.rel.length + (f.final ? 1 : 0) + f.plat.length + (f.edad !== "" ? 1 : 0);

  function filtrar(f) {
    const q = norm(f.q).trim();
    const max = f.edad === "" ? null : Number(f.edad);
    const r = visibles().filter((o) => {
      if (f.tipo && o.tipo !== f.tipo) return false;
      if (f.rel.length && !f.rel.includes(o.relevancia)) return false;
      if (f.final && o.final_feliz !== true) return false;
      if (f.gen.length && !f.gen.some((g) => o.generos.includes(g))) return false;
      if (f.tem.length && !f.tem.some((t) => o.tematicas.includes(t))) return false;
      if (f.act.length && !f.act.some((n) => o.actrices.includes(n))) return false;
      if (f.dir.length && !f.dir.some((n) => o.directores.includes(n))) return false;
      if (f.plat.length && !(o.plataformas || []).some((x) => f.plat.includes(clavePlat(x)) && (f.otros || delPais(x)))) return false;
      if (max !== null) { const n = edadNum(o); if (n !== null && n > max) return false; }
      if (q && !o._h.includes(q)) return false;
      return true;
    });
    const orden = {
      az,
      recientes: (a, b) => (b.anio || 0) - (a.anio || 0) || (b.publicada || "").localeCompare(a.publicada || "") || az(a, b),
      // Del estreno más antiguo al más nuevo; las que no tienen año, al final.
      antiguas: (a, b) => (a.anio || 9999) - (b.anio || 9999) || az(a, b),
      relevancia: (a, b) => String(a.relevancia || "Z").localeCompare(String(b.relevancia || "Z")) || az(a, b),
    }[f.orden] || az;
    return r.sort(orden);
  }

  // ---------- Piezas de interfaz ----------
  function poster(o, grande = false) {
    const tono = 250 + ((o.id * 47) % 80);
    if (!o.poster) return `<div class="poster poster--vacio" style="--tono:${tono}"><span>${esc(o.titulo)}</span></div>`;
    const w = grande ? 600 : 300;
    return `<img class="poster" src="img/${esc(o.poster)}_${w}.webp" alt="${grande ? "Póster de " + esc(o.titulo) : ""}" width="${w}" height="${w * 1.5}" ${grande ? "" : 'loading="lazy"'} decoding="async" data-tono="${tono}" data-titulo="${esc(o.titulo)}">`;
  }
  const tejuelo = (n, grande = false) => (n ? `<span class="tejuelo tejuelo--${esc(n)} ${grande ? "tejuelo--grande" : ""}" role="img" aria-label="Nivel de relevancia ${esc(n)}">${esc(n)}</span>` : "");
  const corazon = (o) => {
    const on = E.favs.has(o.id);
    return `<button class="corazon" type="button" data-fav="${o.id}" aria-pressed="${on}" aria-label="Guardar ${esc(o.titulo)} en favoritos">${ICONO.corazon}</button>`;
  };
  const meta = (o) => `<p class="meta"><span>${TIPO[o.tipo] || ""}</span>${o.anio ? `<span>${o.anio}</span>` : ""}${VALORAR ? `<span class="val-mini" data-val="${o.id}" ${miniValor(o.id) ? "" : "hidden"}>${miniValor(o.id)}</span>` : ""}</p>`;
  const tarjeta = (o) => `
    <article class="tarjeta">
      <a class="tarjeta__imagen" href="#/obra/${o.id}" tabindex="-1" aria-hidden="true">${poster(o)}</a>
      ${tejuelo(o.relevancia)}
      ${corazon(o)}
      <h3 class="tarjeta__titulo"><a href="#/obra/${o.id}">${esc(o.titulo)}</a></h3>
      ${meta(o)}
    </article>`;
  const rejilla = (lista) => `<div class="rejilla">${lista.map(tarjeta).join("")}</div>`;
  // «mas»: tarjeta final con un «+» que lleva al catálogo ya filtrado (opcional, en config.js → portada).
  const carrusel = (lista, mas) => `<div class="carrusel">${lista.map(tarjeta).join("")}${mas
    ? `<a class="tarjeta tarjeta--mas" href="${esc(mas)}" aria-label="Ver más en el catálogo"><span class="tarjeta--mas__signo" aria-hidden="true">+</span><span>Ver más</span></a>` : ""}</div>`;

  // ---- Obras relacionadas ----
  // La lista viene calculada en obras.json («rel», de más a menos parecida) con la misma fórmula que las páginas
  // para buscadores (tools/relacionadas.py). Aquí solo se quitan las que la persona evita y se enseñan 10.
  // Fase 4 (config.js → relacionadasColectivas): a la lista por contenido se suma lo que han valorado bien las
  // mismas personas (data/votos.json → obras[id].p = [[otra, nº de personas]], solo pares con 5 o más personas).
  // Puntos: por contenido, 1 − posición/tamaño de la lista; colectivo, peso × n / (n + confianza): con 5 personas
  // suma un tercio, con 10 la mitad y con 30 tres cuartos. Sin pares, la lista es la de siempre.
  function relIds(o) {
    const base = o.rel || [];
    const C = CFG.relacionadasColectivas, v = C && VALORAR && E.votos && E.votos.obras && E.votos.obras[o.id];
    const pares = v && v.p;
    if (!pares || !pares.length) return base;
    const peso = C.peso ?? 1, confianza = C.confianza ?? 10, punt = new Map();
    base.forEach((id, k) => punt.set(id, 1 - k / base.length));
    pares.forEach(([id, n]) => { if (id !== o.id && E.porId.has(id)) punt.set(id, (punt.get(id) || 0) + peso * n / (n + confianza)); });
    return [...punt].sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, Math.max(base.length, 20));
  }
  function relacionadas(o) {
    return relIds(o).map((id) => E.porId.get(id)).filter((c) => c && !tieneEvitado(c)).slice(0, 10);
  }

  function textoNota() {
    const n = ocultas();
    if (!E.evitar.size) return "";
    return `<p class="nota">Estás evitando ${E.evitar.size === 1 ? "1 aviso" : E.evitar.size + " avisos"}: ${n === 1 ? "hay 1 obra oculta" : "hay " + n + " obras ocultas"}. <button class="enlace-suave boton-texto" type="button" data-accion="abrir-evitar">Cambiar</button></p>`;
  }
  const notaOcultas = () => `<div class="nota-ocultas">${textoNota()}</div>`;
  // Pone al día el aviso «Estás evitando…» de la página sin repintarla (también con la hoja de filtros abierta).
  const refrescarNota = () => $$(".nota-ocultas").forEach((d) => { d.innerHTML = textoNota(); });

  // accion (opcional): { texto, hacer } → botón dentro del aviso (p. ej. «Deshacer»), que dura más.
  function toast(texto, ms = 2200, accion) {
    const t = $("#toast");
    t.textContent = texto;
    if (accion) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "aviso-flotante__accion"; b.textContent = accion.texto;
      b.addEventListener("click", () => { t.classList.remove("visible"); accion.hacer(); });
      t.append(" ", b); ms = Math.max(ms, 6000);
    }
    t.classList.toggle("con-accion", !!accion);
    t.classList.add("visible");
    clearTimeout(toast.id);
    toast.id = setTimeout(() => t.classList.remove("visible"), ms);
  }

  // ---------- Campaña para ampliar la base de datos ----------
  const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  function campana() {
    const c = CFG.campana;
    if (!c || !hayAltas()) return null;
    const hoy = hoyISO();
    if (hoy < c.desde || hoy > c.hasta) return null;
    const hechas = E.obras.filter((o) => o.publicada && o.publicada.slice(0, 10) >= c.desde).length;
    return { c, hechas, falta: Math.max(0, c.objetivo - hechas) };
  }
  // ---------- Propósitos del año (config.js → vistas) ----------
  // Temporada (vistas.temporada = { desde: "MM-DD", hasta: "MM-DD" }; en PRO del 28/12 al 31/01): la tarjeta de
  // propósitos del Inicio, el resumen del año (en enero, el del año que acaba de terminar) y, en la parte de
  // diciembre, los propósitos del año que viene. null = siempre (PRE, para probarlo).
  function calendarioVistas() {
    const h = new Date(), a = h.getFullYear(), m = h.getMonth(), t = (CFG.vistas && CFG.vistas.temporada) || null;
    const hoy = hoyISO().slice(5);
    const dentro = !t || (t.desde <= t.hasta ? hoy >= t.desde && hoy <= t.hasta : hoy >= t.desde || hoy <= t.hasta);
    if (!dentro) return { anio: a, dentro, proximo: 0, resumen: 0 };
    const enero = m === 0 && (!t || t.desde > t.hasta);   // la parte de enero de una temporada que cruza el año
    return { anio: a, dentro, proximo: enero ? 0 : a + 1, resumen: enero ? a - 1 : a };
  }
  // Tarjeta del Inicio durante la temporada: invita a ponerse propósitos (sin cuenta, a entrar). Desaparece al
  // ponerlos o con «Ahora no» (hasta la temporada siguiente). Con cuenta lee una vez el documento de propósitos.
  E.propUid = null; E.propAnios = null;   // años en los que esta persona ya tiene propósitos
  const anioPropInicio = () => { const c = calendarioVistas(); return VISTAS && c.dentro ? c.proximo || c.anio : 0; };
  async function leerPropAnios(uid) {
    try {
      const f = cuenta.fb, d = await f.F.getDoc(f.F.doc(f.db, "entornos", f.entorno, "usuarias", uid, "privado", "propositos"));
      if (E.propUid !== uid) return;
      E.propAnios = new Set(Object.keys((d.exists() && d.data().anios) || {}));
    } catch (e) { console.warn("[propositos]", e); return; }
    repintarPropInicio();
  }
  function cuerpoPropInicio() {
    const anio = anioPropInicio();
    if (!anio || guardar.leer("propositosCerrada", "") === String(anio)) return "";
    const con = conSesion() && cuenta && cuenta.fb;
    if (con) {
      const uid = cuenta.fb.uid();
      if (E.propUid !== uid) { E.propUid = uid; E.propAnios = null; leerPropAnios(uid); }
      if (!E.propAnios || E.propAnios.has(String(anio))) return "";
    } else if (!CUENTA || guardar.leer("cuenta", false)) return "";   // sin cuentas, o la sesión aún se está cargando
    const cuando = anio > new Date().getFullYear() ? "el año que viene" : "este año";
    return `<aside class="campana campana--prop" aria-labelledby="prop-inicio-t"><div class="campana__texto">
        <h2 id="prop-inicio-t">Tus propósitos para ${anio}</h2>
        <p>¿Cuántas películas y series quieres ver ${cuando}? ${con ? "Ponte un propósito y sigue cómo vas desde Mi perfil." : "Entra con tu cuenta para ponerte un propósito y seguir cómo vas."}</p>
        <div class="acciones">
          ${con ? `<button class="boton" type="button" data-accion="prop-inicio" data-anio="${anio}">Ponerme propósitos</button>` : `<button class="boton" type="button" data-accion="cuenta-entrar">${textoEntrar()}</button>`}
          <button class="boton boton--claro" type="button" data-accion="cerrar-prop-inicio" data-anio="${anio}">Ahora no</button>
        </div></div></aside>`;
  }
  const tarjetaPropositos = () => (anioPropInicio() ? `<div id="prop-inicio">${cuerpoPropInicio()}</div>` : "");
  function repintarPropInicio() { const el = $("#prop-inicio"); if (el) el.innerHTML = cuerpoPropInicio(); }
  document.addEventListener("safoteca:propositos", (e) => { E.propAnios = new Set(e.detail.anios); repintarPropInicio(); });
  function tarjetaCampana() {
    const k = campana();
    if (!k || E.campanaCerrada === k.c.id) return "";
    const logrado = k.hechas >= k.c.objetivo;
    const plural = (n) => (n === 1 ? "1 obra nueva" : `${n} obras nuevas`);
    return `
      <aside class="campana" aria-labelledby="campana-t">
        <img class="campana__img" src="${logrado ? "marca/buholira.svg" : "img/campana/cubo.webp"}" alt="" width="96" height="84" decoding="async">
        <div class="campana__texto">
          <h2 id="campana-t">${logrado ? "¡Objetivo conseguido!" : "Ayúdanos a descongelar la Safoteca"}</h2>
          <p>${logrado
            ? "Gracias a todas las que habéis aportado: la Safoteca ha crecido. Si conoces más series o películas, sigue proponiéndolas."
            : `Faltan ${plural(k.falta)} para llegar al objetivo. ¿Conoces una serie o película con representación lésbica o bisexual que no esté? Propónla.`}</p>
          <progress class="campana__barra" max="${k.c.objetivo}" value="${Math.min(k.hechas, k.c.objetivo)}" aria-label="Obras nuevas conseguidas"></progress>
          <p class="campana__cuenta">${Math.min(k.hechas, k.c.objetivo)} de ${k.c.objetivo} obras nuevas</p>
          <div class="acciones">
            ${botonAltas("Añadir una obra", "boton")}
            <button class="boton boton--claro" type="button" data-accion="cerrar-campana">Ahora no</button>
          </div>
        </div>
      </aside>`;
  }
  // Si config.js tiene «proponer», las altas van a la pantalla propia #/proponer; si no, al Google Form.
  const hayAltas = () => !!CFG.proponer || !!(CFG.formularioAltas && seguro(CFG.formularioAltas));
  const botonAltas = (texto, clase) => CFG.proponer
    ? `<a class="${clase}" href="#/proponer">${texto}</a>`
    : `<a class="${clase}" href="${esc(CFG.formularioAltas)}" target="_blank" rel="noopener noreferrer">${texto} ${ICONO.fuera}</a>`;
  const enlaceAltas = (texto) => (hayAltas() ? botonAltas(texto, "boton boton--claro") : "");

  // ---------- Vistas ----------
  function vistaInicio() {
    const v = visibles();
    if (!E.obras.length) return `<div class="vacio"><p>Todavía no hay obras publicadas.</p></div>`;
    // Novedades: por la fecha exacta de estreno (TMDB) si la tiene; si no, por el año
    const clave = (o) => o.fecha || `${o.anio_fin || o.anio}-00-00`;
    const nov = [...v].filter((o) => o.anio).sort((a, b) => clave(b).localeCompare(clave(a)) || b.anio - a.anio || (b.publicada || "").localeCompare(a.publicada || "") || az(a, b)).slice(0, 10);
    // «tema»: el grupo solo sale mientras esté activo ese tema de temporada (mismas fechas que config.js → temas)
    const temaActivo = document.documentElement.getAttribute("data-tema");
    const grupos = (Array.isArray(CFG.portada) && CFG.portada.length ? CFG.portada : [{ tipo: "novedades" }])
      .filter((g) => !g.tema || g.tema === temaActivo);
    const seccion = (id, titulo, lista, href, mas) => (lista.length ? `
      <section class="seccion" aria-labelledby="${id}">
        <div class="seccion__cabecera">
          <h2 class="seccion__titulo" id="${id}">${titulo}</h2>
          ${href ? `<a class="enlace-suave" href="${href}">Ver todo</a>` : ""}
        </div>${carrusel(lista, mas)}
      </section>` : "");
    const intro = E.introVista ? "" : PERFIL ? `
      <aside class="aviso-linea" aria-label="Cómo funcionan los avisos">${ICONO.ojoNo}<span><b>Avisos ocultos</b> · <button class="enlace-suave boton-texto" type="button" data-accion="abrir-evitar">Elegir qué evitar</button></span>
        <button class="aviso-linea__cerrar" type="button" data-accion="cerrar-intro" aria-label="Entendido, no volver a mostrar">${ICONO.cerrar}</button></aside>` : `
      <aside class="nota" aria-label="Cómo funcionan los avisos">
        <p><strong>Los avisos de contenido están ocultos</strong> para no destripar nada. Puedes verlos en cada ficha, mostrarlos siempre o elegir qué prefieres evitar: esas obras no aparecerán en ninguna lista.</p>
        <div class="acciones">
          <button class="boton" type="button" data-accion="abrir-evitar">Elegir qué evitar</button>
          <button class="boton boton--claro" type="button" data-accion="cerrar-intro">Entendido</button>
        </div>
      </aside>`;
    const buscador = `<form role="search" id="form-buscar-inicio" class="buscador-inicio"><label class="solo-lectores" for="buscar-inicio">Buscar por título o actriz</label>
      ${campoBuscar({ id: "buscar-inicio", valor: "", formulario: true })}</form>`;
    return `<h1 class="solo-lectores">La Safoteca</h1>${buscador}${intro}${tarjetaCampana()}${tarjetaPropositos()}${notaOcultas()}
      ${grupos.map((g, i) => (g.tipo === "novedades"
        ? seccion("s-novedades", "Novedades", nov, "#/catalogo?orden=recientes")
        : seccion("s-grupo-" + i, esc(g.titulo), (g.ids || []).map((id) => v.find((o) => o.id === id)).filter(Boolean), "", g.mas))).join("")}`;
  }

  // Campo de búsqueda con lupa (Inicio) o con una x para borrar el texto (catálogo).
  function campoBuscar({ id, valor, formulario }) {
    if (PERFIL) {
      const borrar = formulario ? "" : `<button class="campo-buscar__boton" type="button" data-accion="borrar-busqueda" aria-label="Borrar la búsqueda" ${valor ? "" : "hidden"}>${ICONO.cerrar}</button>`;
      return `<div class="campo-buscar campo-buscar--filtro"><input class="campo" id="${id}" type="search" placeholder="Buscar por título o actriz" value="${esc(valor)}" autocomplete="off" enterkeyhint="search">${borrar}${botonFiltro()}</div>`;
    }
    const boton = formulario
      ? `<button class="campo-buscar__boton" type="submit" aria-label="Buscar">${ICONO.lupa}</button>`
      : `<button class="campo-buscar__boton" type="button" data-accion="borrar-busqueda" aria-label="Borrar la búsqueda" ${valor ? "" : "hidden"}>${ICONO.cerrar}</button>`;
    return `<div class="campo-buscar"><input class="campo" id="${id}" type="search" placeholder="Buscar por título o actriz" value="${esc(valor)}" autocomplete="off" enterkeyhint="search">${boton}</div>`;
  }

  // Filtro por actriz o dirección (se llega desde la ficha): una cajita por nombre para quitarlo
  function personasActivas(f) {
    const sin = (clave, n) => { const g = { ...f, [clave]: f[clave].filter((x) => x !== n) }; const qs = paramsDe(g); return "#/catalogo" + (qs ? "?" + qs : ""); };
    const chip = (clave, etiqueta, n) => `<a class="chip" aria-current="true" href="${sin(clave, n)}" aria-label="Quitar el filtro ${etiqueta} ${esc(n)}">${etiqueta}: ${esc(n)}<span aria-hidden="true" style="margin-left:.45rem">✕</span></a>`;
    const todos = [...f.act.map((n) => chip("act", "Con", n)), ...f.dir.map((n) => chip("dir", "Dirección", n))];
    return todos.length ? `<div class="chips" role="group" aria-label="Filtros por persona" style="margin-top:.5rem">${todos.join("")}</div>` : "";
  }

  function vistaCatalogo(f) {
    const tipoChip = (valor, texto) => `<button class="chip" type="button" data-tipo="${valor}" aria-pressed="${f.tipo === valor}">${texto}</button>`;
    return `
      <h1 class="solo-lectores">Series y películas</h1>
      <div class="barra">
        <form role="search" id="form-buscar"><label class="solo-lectores" for="buscar">Buscar por título o actriz</label>
          ${campoBuscar({ id: "buscar", valor: f.q })}</form>
        <div class="barra__fila">
          <div class="chips" role="group" aria-label="Tipo">${tipoChip("", "Todo")}${tipoChip("serie", "Series")}${tipoChip("pelicula", "Películas")}</div>
          <label class="solo-lectores" for="ordenar">Ordenar por</label>
          <select class="campo campo--ordenar" id="ordenar">
            <option value="az">A–Z</option><option value="recientes">Más recientes</option><option value="antiguas">Más antiguas</option><option value="relevancia">Nivel de relevancia</option>
          </select>
        </div>
        <div id="personas">${personasActivas(f)}</div>
        <p class="resumen" id="resumen" aria-live="polite"></p>
      </div>
      ${notaOcultas()}
      <div id="resultados"></div>`;
  }

  // Las portadas se dibujan por tandas según se baja, para que la página abra rápido aunque haya cientos de obras.
  const TANDA = 24;
  function pintarPorTandas(lista) {
    if (E.observador) { E.observador.disconnect(); E.observador = null; }
    const cont = $("#resultados");
    cont.innerHTML = '<div class="rejilla"></div><div id="centinela" aria-hidden="true"></div>';
    const rej = cont.firstElementChild, centinela = $("#centinela");
    let hecho = 0;
    const mas = () => {
      rej.insertAdjacentHTML("beforeend", lista.slice(hecho, hecho + TANDA).map(tarjeta).join(""));
      hecho += TANDA;
      if (hecho >= lista.length) { if (E.observador) { E.observador.disconnect(); E.observador = null; } centinela.remove(); }
    };
    mas();
    if (hecho >= lista.length) return;
    if (!("IntersectionObserver" in window)) { while (hecho < lista.length) mas(); return; }
    E.observador = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting) && hecho < lista.length) mas(); }, { rootMargin: "900px 0px" });
    E.observador.observe(centinela);
  }

  function pintarResultados() {
    const f = E.F;
    const lista = filtrar(f);
    const n = lista.length;
    $("#resumen").textContent = n === 1 ? "1 obra" : `${n} obras`;
    const pers = $("#personas"); if (pers) pers.innerHTML = personasActivas(f);
    if (n) pintarPorTandas(lista); else $("#resultados").innerHTML = `
      <div class="vacio"><p>No hay obras con estos filtros.</p>
        <div class="acciones" style="justify-content:center"><button class="boton" type="button" data-accion="quitar-filtros">${f.q ? "Quitar filtros y búsqueda" : "Quitar filtros"}</button></div>
        ${hayAltas() ? `<p style="margin:1.25rem 0 .5rem">¿No encuentras una serie o película? Propónla y la añadiremos.</p>${enlaceAltas("Añadir una obra")}` : ""}</div>`;
    $$('[data-tipo]').forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tipo === f.tipo)));
    $("#ordenar").value = f.orden;
    ajustarCabecera();
  }

  function sincronizar() {
    const qs = paramsDe(E.F);
    history.replaceState(null, "", "#/catalogo" + (qs ? "?" + qs : ""));
    if (rutaActual().ruta === "/catalogo") pintarResultados();
  }

  // ---------- Listas de la usuaria (guardadas solo en este dispositivo) ----------
  const guardarListas = () => guardar.escribir("listas", E.listas);
  const listaPorId = (id) => E.listas.find((l) => l.id === id);
  const listasDe = (obraId) => E.listas.filter((l) => l.obras.includes(obraId));
  const limpiarNombre = (n) => String(n || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const enlaceLista = (l) => location.href.split("#")[0] + "#/favoritos?" + new URLSearchParams({ nombre: l.nombre, ids: l.obras.join(",") });
  const textoObras = (n) => (n === 1 ? "1 obra" : n + " obras");

  function chipsListas(sel) {
    const chip = (href, activo, texto, n) => `<a class="chip" href="${href}" ${activo ? 'aria-current="true"' : ""}>${esc(texto)} <span class="chip__n">${n}</span></a>`;
    return `<div class="chips chips--listas" role="navigation" aria-label="Mis listas">${chip("#/favoritos", !sel, "Favoritos", E.favs.size)}`
      + E.listas.map((l) => chip("#/favoritos?lista=" + encodeURIComponent(l.id), sel === l.id, l.nombre, l.obras.length)).join("")
      + `<button class="chip" type="button" data-la="nueva">+ Nueva lista</button></div>`;
  }

  function vistaCompartida(p) {
    const ids = (p.get("ids") || "").split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const nombre = limpiarNombre(p.get("nombre")) || "Lista compartida";
    const lista = visibles().filter((o) => ids.includes(o.id)).sort(az);
    return `<h1 class="solo-lectores">Lista compartida</h1>${notaOcultas()}
      <div class="nota"><p><strong>${esc(nombre)}</strong>: lista que te han compartido (${textoObras(ids.length)}).</p>
        <div class="acciones"><button class="boton" type="button" data-la="guardar-compartida" data-nombre="${esc(nombre)}" data-ids="${esc(ids.join(","))}">Guardar como lista mía</button>
        <a class="boton boton--claro" href="#/favoritos">Ir a mis favoritos</a></div></div>
      ${lista.length ? rejilla(lista) : '<div class="vacio"><p>No hemos encontrado ninguna obra de esta lista.</p></div>'}`;
  }

  function vistaFavoritos(p = new URLSearchParams()) {
    if (p.has("ids")) return vistaCompartida(p);
    const sel = p.get("lista") || "";
    const lista = sel ? listaPorId(sel) : null;
    const ids = lista ? lista.obras : [...E.favs];
    const tipo = ["serie", "pelicula"].includes(p.get("tipo")) ? p.get("tipo") : "";
    const guardadas = visibles().filter((o) => ids.includes(o.id)).sort(az);
    const obras = tipo ? guardadas.filter((o) => o.tipo === tipo) : guardadas;
    const chipTipo = (valor, texto) => {
      const q = new URLSearchParams(); if (lista) q.set("lista", lista.id); if (valor) q.set("tipo", valor);
      return `<a class="chip" href="#/favoritos${q.toString() ? "?" + q : ""}" ${tipo === valor ? 'aria-current="true"' : ""}>${texto}</a>`;
    };
    const filtroTipo = guardadas.length ? `<div class="chips" role="navigation" aria-label="Tipo" style="margin:.75rem 0">${chipTipo("", "Todo")}${chipTipo("serie", "Series")}${chipTipo("pelicula", "Películas")}</div>` : "";
    const cab = `<h1 class="solo-lectores">${lista ? esc(lista.nombre) : "Favoritos"}</h1>${chipsListas(lista ? lista.id : "")}`;
    const acciones = lista ? `<div class="acciones acciones--lista">
        <button class="boton boton--claro" type="button" data-la="renombrar" data-id="${esc(lista.id)}">Renombrar</button>
        <button class="boton boton--claro" type="button" data-la="compartir" data-id="${esc(lista.id)}">Compartir</button>
        <button class="boton boton--claro" type="button" data-la="borrar" data-id="${esc(lista.id)}">Borrar lista</button></div>` : "";
    if (guardadas.length && !obras.length) {
      return `${cab}${acciones}${filtroTipo}<div class="vacio"><p>${lista ? "En esta lista" : "Entre tus favoritos"} no hay ${tipo === "serie" ? "series" : "películas"}.</p></div>`;
    }
    if (!obras.length) {
      return `${cab}${acciones}<div class="vacio"><p>${lista ? "Esta lista está vacía. Abre una ficha y pulsa «Añadir a una lista»." : "Aún no has guardado nada. Toca el corazón de una ficha para verla aquí."}</p>
        <a class="boton" href="#/catalogo">Explorar series y películas</a></div>
        ${CUENTA ? avisoCuenta() : '<p class="resumen">Tus favoritos y tus listas se guardan solo en este dispositivo.</p>'}`;
    }
    const tarjetas = lista
      ? obras.map((o) => tarjeta(o).replace("</article>", `<button class="boton-texto enlace-suave tarjeta__quitar" type="button" data-la="quitar-obra" data-id="${esc(lista.id)}" data-obra="${o.id}">Quitar de la lista</button></article>`)).join("")
      : obras.map(tarjeta).join("");
    return `${cab}${acciones}${filtroTipo}${notaOcultas()}
      <p class="resumen" style="margin-bottom:1rem">${textoObras(obras.length)} ${lista ? "en esta lista" : (obras.length === 1 ? "guardada" : "guardadas")} ${conSesion() ? "en tu cuenta" : "en este dispositivo"}.</p><div class="rejilla">${tarjetas}</div>${avisoCuenta()}`;
  }

  function abrirHojaListas(modo, ctx = {}) {
    const h = hoja();
    let titulo = "", cuerpo = "";
    // El botón principal del pie es el que crea (o guarda): no hay un segundo botón dentro del formulario.
    const formulario = (valor) => `<form id="form-lista" data-modo="${modo}" data-id="${esc(ctx.id || "")}" data-obra="${esc(ctx.obra || "")}">
        <label class="solo-lectores" for="nombre-lista">Nombre de la lista</label>
        <input class="campo" id="nombre-lista" type="text" maxlength="40" placeholder="Nombre de la lista" autocomplete="off" value="${esc(valor)}" required enterkeyhint="done"></form>`;
    let pie = '<button class="boton" type="button" data-accion="cerrar-hoja" id="pie-lista">Listo</button>';
    if (modo === "obra") {
      const o = E.porId.get(ctx.obra);
      titulo = "Guardar en…";
      cuerpo = `<section class="grupo"><p>${esc(o ? o.titulo : "")}</p>
        <label class="marca"><input type="checkbox" data-fav-obra="${o ? o.id : 0}" ${E.favs.has(o && o.id) ? "checked" : ""}><span>Favoritos</span><span>${E.favs.size}</span></label>
        ${E.listas.length ? E.listas.map((l) => `<label class="marca"><input type="checkbox" data-lista-obra="${esc(l.id)}" data-obra="${o ? o.id : 0}" ${l.obras.includes(o && o.id) ? "checked" : ""}><span>${esc(l.nombre)}</span><span>${l.obras.length}</span></label>`).join("") : '<p>Todavía no tienes listas. Crea la primera:</p>'}</section>
        <section class="grupo"><h3>Crear una lista nueva</h3>${formulario("")}</section>`;
    } else if (modo === "nueva") { titulo = "Nueva lista"; cuerpo = `<section class="grupo">${formulario("")}</section>`; pie = '<button class="boton" type="submit" form="form-lista">Crear</button>'; }
    else if (modo === "renombrar") { const l = listaPorId(ctx.id); titulo = "Renombrar lista"; cuerpo = `<section class="grupo">${formulario(l ? l.nombre : "")}</section>`; pie = '<button class="boton" type="submit" form="form-lista">Guardar nombre</button>'; }
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">${titulo}</h2><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo">${cuerpo}</div>
      <div class="hoja__pie">${pie}</div>`;
    h.dataset.modo = "listas-" + modo;
    if (!h.open) h.showModal();
    const c = $("#nombre-lista", h); if (c && modo !== "obra") c.focus();
  }

  function eventosListas() {
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-la]");
      if (!b) return;
      const id = b.dataset.id, obra = Number(b.dataset.obra);
      switch (b.dataset.la) {
        case "abrir-obra": abrirHojaListas("obra", { obra }); break;
        case "nueva": abrirHojaListas("nueva"); break;
        case "renombrar": abrirHojaListas("renombrar", { id }); break;
        case "quitar-obra": {
          const l = listaPorId(id); if (!l) break;
          l.obras = l.obras.filter((x) => x !== obra); guardarListas();
          const y = scrollY; pintar(false); scrollTo(0, y); toast("Quitada de la lista"); break;
        }
        case "borrar":
          if (b.dataset.seguro) { E.listas = E.listas.filter((l) => l.id !== id); guardarListas(); location.hash = "#/favoritos"; toast("Lista borrada"); }
          else {
            b.dataset.seguro = "1"; b.textContent = "Pulsa otra vez para borrar";
            setTimeout(() => { if (b.isConnected) { delete b.dataset.seguro; b.textContent = "Borrar lista"; } }, 4000);
          }
          break;
        case "compartir": {
          const l = listaPorId(id); if (!l) break;
          const url = enlaceLista(l);
          if (navigator.share) navigator.share({ title: "Lista «" + l.nombre + "» · La Safoteca", url }).catch(() => {});
          else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast("Enlace copiado"), () => toast(url));
          else toast(url);
          break;
        }
        case "guardar-compartida": {
          const ids = b.dataset.ids.split(",").map(Number).filter((n) => n > 0);
          const l = { id: Date.now().toString(36), nombre: limpiarNombre(b.dataset.nombre) || "Lista compartida", obras: ids };
          E.listas.push(l); guardarListas(); location.hash = "#/favoritos?lista=" + encodeURIComponent(l.id); toast("Lista guardada"); break;
        }
      }
    });
    // En la hoja «Guardar en una lista»: si escribes un nombre, el botón principal pasa de «Listo» a «Crear y guardar».
    document.addEventListener("input", (e) => {
      if (e.target.id !== "nombre-lista" || hoja().dataset.modo !== "listas-obra") return;
      const b = $("#pie-lista"); if (!b) return;
      if (e.target.value.trim()) { b.type = "submit"; b.setAttribute("form", "form-lista"); b.removeAttribute("data-accion"); b.textContent = "Crear y guardar"; }
      else { b.type = "button"; b.removeAttribute("form"); b.dataset.accion = "cerrar-hoja"; b.textContent = "Listo"; }
    });
    document.addEventListener("change", (e) => {
      const fo = e.target.closest("[data-fav-obra]");
      if (fo) {
        const id = Number(fo.dataset.favObra);
        if (fo.checked) E.favs.add(id); else E.favs.delete(id);
        guardar.escribir("favs", [...E.favs]);
        $$(`[data-fav="${id}"]`).forEach((b) => b.setAttribute("aria-pressed", String(fo.checked)));
        E.listasCambiado = true;
        return;
      }
      const c = e.target.closest("[data-lista-obra]");
      if (!c) return;
      const l = listaPorId(c.dataset.listaObra), obra = Number(c.dataset.obra);
      if (!l) return;
      if (c.checked) { if (!l.obras.includes(obra)) l.obras.push(obra); } else l.obras = l.obras.filter((x) => x !== obra);
      guardarListas(); E.listasCambiado = true;
    });
    document.addEventListener("submit", (e) => {
      if (e.target.id !== "form-lista") return;
      e.preventDefault();
      const f = e.target, nombre = limpiarNombre($("#nombre-lista").value);
      if (!nombre) return;
      if (f.dataset.modo === "renombrar") { const l = listaPorId(f.dataset.id); if (l) l.nombre = nombre; guardarListas(); E.listasCambiado = true; hoja().close(); return; }
      const l = { id: Date.now().toString(36), nombre, obras: f.dataset.modo === "obra" ? [Number(f.dataset.obra)] : [] };
      E.listas.push(l); guardarListas();
      if (f.dataset.modo === "obra") { E.listasCambiado = true; toast("Guardada en «" + nombre + "»"); hoja().close(); }
      else { hoja().close(); location.hash = "#/favoritos?lista=" + encodeURIComponent(l.id); }
    });
  }

  const MAX_TEM = 8;   // temáticas visibles en la ficha antes de «Ver las N»
  function vistaObra(id) {
    const o = E.porId.get(id);
    if (!o) return `<h1 class="solo-lectores">Ficha no encontrada</h1><div class="vacio"><p>No hemos encontrado esta ficha.</p><a class="boton" href="#/catalogo">Ver el catálogo</a></div>`;
    const rep = CFG.reporteEnlaces;
    const urlReporte = (x) => {
      const q = new URLSearchParams({ usp: "pp_url" });
      q.set(rep.campos.id, String(o.id)); q.set(rep.campos.obra, o.titulo); q.set(rep.campos.plataforma, x.n); q.set(rep.campos.enlace, x.u);
      if (rep.campos.motivo && rep.motivos) q.set(rep.campos.motivo, rep.motivos.roto);   // formulario con dos caminos
      return `${rep.url}?${q}`;
    };
    const lugares = (o.plataformas || o.donde_ver.map((u) => ({ n: nombreSitio(u), p: "INT", u }))).filter((x) => seguro(x.u)).map((x) => {
      const pais = x.p === "INT" ? "" : PAIS[x.p] || x.p;
      const enlace = `<a class="boton boton--claro" href="${esc(x.u)}" target="_blank" rel="noopener noreferrer">${esc(x.n)}${pais ? ` <span class="boton__pais${x.p === "ES" ? "" : " boton__pais--fuera"}">${esc(pais)}</span>` : ""} ${ICONO.fuera}</a>`;
      if (!(rep && rep.url && rep.campos)) return enlace;
      return `<span class="enlace-item">${enlace}<a class="reportar" href="${esc(urlReporte(x))}" target="_blank" rel="noopener noreferrer" title="Avisar de que este enlace no funciona" aria-label="Avisar de que el enlace de ${esc(x.n)} no funciona">${ICONO.bandera}</a></span>`;
    }).join("");
    const hayFuera = (o.plataformas || []).some((x) => !delPais(x));
    const avisanos = rep && rep.url && rep.campos ? (() => {
      const q = new URLSearchParams({ usp: "pp_url" }); q.set(rep.campos.id, String(o.id)); q.set(rep.campos.obra, o.titulo);
      if (rep.campos.motivo && rep.motivos) q.set(rep.campos.motivo, rep.motivos.visto);  // «La he visto en una plataforma»
      return `${rep.url}?${q}`;
    })() : CFG.contacto || "";
    // Con enlaces: «Dónde ver» como siempre, bajo la sinopsis. Sin enlaces: recuadro arriba (bajo los datos) que lo
    // dice y pide ayuda, para que nadie piense que La Safoteca emite las obras.
    const dondeVer = lugares
      ? `<section class="bloque"><h2>Dónde ver</h2><div class="enlaces">${lugares}</div>${hayFuera ? '<p class="resumen" style="margin-top:.5rem">Los enlaces marcados con otro país pueden no estar disponibles en España.</p>' : ""}${rep && rep.url ? '<p class="resumen" style="margin-top:.5rem">¿Un enlace no funciona? Toca la bandera junto a él para avisarnos.</p>' : ""}</section>`
      : "";
    const sinDonde = lugares ? ""
      : `<section class="dondever dondever--vacio" aria-labelledby="dv-t"><h2 class="dondever__titulo" id="dv-t">Dónde verla</h2>
          <p>Todavía no sabemos dónde verla legalmente en España.</p>
          ${avisanos ? `<a class="enlace-suave dondever__avisa" href="${esc(avisanos)}" target="_blank" rel="noopener noreferrer">¿La has visto en alguna plataforma? Avísanos ›</a>` : ""}</section>`;
    const letterboxd = o.letterboxd && seguro(o.letterboxd)
      ? `<a class="boton boton--claro" href="${esc(o.letterboxd)}" target="_blank" rel="noopener noreferrer">Ver en Letterboxd ${ICONO.fuera}</a>` : "";
    const info = o.info.filter(seguro).map((u) => `<a class="chip" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(host(u))}</a>`).join("");
    const nombres = o.avisos.map((a) => a.nombre);
    const evitados = nombres.filter((n) => E.evitar.has(claveAviso(n)));
    const chipLista = (clave, valores) => valores.map((v) => `<a class="chip" href="#/catalogo?${clave}=${encodeURIComponent(v)}">${esc(v)}</a>`).join("");
    // Temáticas con la señal de los votos (B3): «confirmada» o «en duda»; si no hay bastantes votos, como siempre.
    const chipTematica = (v) => {
      const x = senal(o, "t", v), a = `href="#/catalogo?tem=${encodeURIComponent(v)}"`;
      if (!x) return `<a class="chip" ${a}>${esc(v)}</a>`;
      if (x.duda) return `<span class="chip-par"><a class="chip chip--duda" ${a}>${esc(v)}</a><button class="chip-par__duda" type="button" data-accion="etiqueta-duda" data-nombre="${esc(v)}" aria-label="«${esc(v)}» está en duda: ver por qué">?</button></span>`;
      return `<a class="chip chip--confirmada" ${a} aria-label="${esc(v)}, confirmada por ${x.n} personas">${esc(v)} <span class="chip__votos" aria-hidden="true">${ICONO.personas}${x.n}</span></a>`;
    };
    const itemAviso = (n) => {
      const x = senal(o, "a", n);
      if (!x) return `<li>${esc(n)}</li>`;
      if (x.duda) return `<li class="aviso--duda">${esc(n)} <button class="aviso__duda" type="button" data-accion="etiqueta-duda" data-nombre="${esc(n)}" aria-label="«${esc(n)}» está en duda: ver por qué">?</button></li>`;
      return `<li class="aviso--confirmado" aria-label="${esc(n)}, confirmado por ${x.n} personas">${esc(n)} <span class="chip__votos" aria-hidden="true">${ICONO.personas}${x.n}</span></li>`;
    };

    // Enlaces para votar (justo debajo de las temáticas y de los avisos). data-tipo no: ese atributo ya lo usa el catálogo.
    const votar = (tipo, texto) => (VOTAR ? `<p class="votar-etiquetas"><button class="enlace-suave boton-texto" type="button" data-accion="etiquetas-votar" data-id="${o.id}" data-ev-tipo="${tipo}">${texto}</button></p>` : "");
    const final = o.final_feliz === true ? "Final feliz" : o.final_feliz === false ? "Final no feliz" : "";
    const totalAvisos = nombres.length + (final ? 1 : 0);
    let avisos = `<section class="bloque bloque--avisos" aria-labelledby="t-avisos"><h2 id="t-avisos">Avisos de contenido</h2>`;
    if (!totalAvisos) {
      avisos += `<p>No hay avisos registrados para esta obra.</p>${votar("a", "¿Falta algún aviso?")}`;
    } else {
      if (evitados.length) avisos += `<p class="nota nota--alerta">Incluye ${evitados.length > 1 ? "avisos que has elegido evitar" : "un aviso que has elegido evitar"}: ${evitados.map(esc).join(", ")}.</p>`;
      avisos += `<p id="avisos-resumen" ${E.verAvisos ? "hidden" : ""}>Esta ficha tiene ${totalAvisos === 1 ? "1 aviso" : totalAvisos + " avisos"}. Están ocultos para no destripar la historia.</p>
        <div id="avisos-contenido" ${E.verAvisos ? "" : "hidden"}><ul class="lista-avisos">${final ? `<li class="aviso-final">${final}</li>` : ""}${nombres.map(itemAviso).join("")}</ul>${votar("a", "¿Sobra o falta algún aviso?")}</div>
        <p style="margin-top:.75rem"><button class="boton boton--claro" type="button" data-accion="alternar-avisos" aria-expanded="${E.verAvisos}" aria-controls="avisos-contenido">${E.verAvisos ? "Ocultar los avisos" : "Ver los avisos"}</button></p>`;
    }
    avisos += `</section>`;

    const dato = (k, v) => (v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : "");
    // «Temporada» si es una sola, «Temporadas» si son varias (6 a 8, 7, 8, 3 y 4) y «Aparece en» para episodios sueltos.
    const temporadas = (v) => {
      v = String(v ?? "").trim();
      if (!v) return "";
      const s = v.replace(/^temporadas?\s*/i, "").replace(/^(\d+)\.0$/, "$1").trim();
      // «i» que explica que no son las temporadas de la serie, sino aquellas con un personaje sáfico.
      const conInfo = (k, val, nota) => `<dt>${k}<button class="dato__info" type="button" data-accion="info-temporadas" aria-expanded="false" aria-controls="nota-temporadas" aria-label="Qué significa">i</button></dt><dd>${esc(val)}</dd><dd class="dato__nota" id="nota-temporadas" hidden>${nota}</dd>`;
      if (/^\d+$/.test(s)) return conInfo("Temporada", s, "Nº de temporada en la que aparece un personaje sáfico.");
      if (/^[\d\s,\-–ya]+$/i.test(s) && /\d/.test(s)) return conInfo("Temporadas", s, "Temporadas en las que aparece un personaje sáfico.");
      return dato("Aparece en", v);
    };
    // Actrices y dirección: cajita (con cuántas obras) solo si la persona está en más de una obra; si no, texto
    // Reparto y dirección (en «Explorar»): cajita pulsable con su número si la persona está en más de una obra;
    // si solo está en esta, cajita gris sin borde que no se pulsa. Mismo orden en que vienen.
    const personas = (k, clave, lista, cuenta) => {
      if (!lista.length) return "";
      const chips = lista.map((n) => (cuenta.get(n) || 0) > 1
        ? `<a class="chip" href="#/catalogo?${clave}=${encodeURIComponent(n)}" aria-label="Ver las ${cuenta.get(n)} obras con ${esc(n)}">${esc(n)} <span class="chip__n">${cuenta.get(n)}</span></a>`
        : `<span class="chip chip--fijo">${esc(n)}</span>`).join("");
      return `<h3>${k}</h3><div class="chips">${chips}</div>`;
    };
    const explica = CFG.textoRelevancia && CFG.textoRelevancia[o.relevancia]
      ? `<details class="explica"><summary>¿Qué significa el nivel ${esc(o.relevancia)}?</summary><p>${esc(CFG.textoRelevancia[o.relevancia])}</p></details>` : "";
    const disp = o.disponible_espana === null ? "" : o.disponible_espana ? "Sí" : "No";

    const rels = relacionadas(o);
    return `
      <article class="ficha">
        <div class="ficha__portada">${poster(o, true)}${corazon(o)}</div>
        <div class="ficha__resto">
          <header>
            <div class="ficha__titular"><h1 class="ficha__titulo">${esc(o.titulo)}</h1>
              <button class="ficha__compartir" type="button" data-accion="compartir-obra" data-id="${o.id}" aria-label="Compartir ${esc(o.titulo)}">${ICONO.compartir}</button></div>
            ${o.titulo_original && o.titulo_original !== o.titulo ? `<p class="ficha__original">${esc(o.titulo_original)}</p>` : ""}
            <div class="ficha__datos">
              ${tejuelo(o.relevancia, true)}
              <span>${TIPO[o.tipo] || ""}${o.anio ? " " + anios(o) : ""}</span>
              ${o.edad != null ? `<span class="edad" title="Edad recomendada">${esc(textoEdad(o))}</span>` : ""}
            </div>
            ${sinDonde}
            ${VALORAR ? bloqueMedia(o.id) : ""}
            <p class="ficha__listas"><button class="boton boton--claro" type="button" data-la="abrir-obra" data-obra="${o.id}">${listasDe(o.id).length ? "En " + (listasDe(o.id).length === 1 ? "1 lista" : listasDe(o.id).length + " listas") + " · cambiar" : "Añadir a una lista"}</button></p>
            ${explica}
          </header>
          ${avisos}
          ${o.sinopsis ? `<section class="bloque"><h2>Sinopsis</h2><p class="sinopsis plegada" id="sinopsis">${esc(o.sinopsis)}</p>
            <p class="mas-menos" hidden><button class="enlace-suave boton-texto" type="button" data-accion="sinopsis" aria-expanded="false" aria-controls="sinopsis">Leer más</button></p></section>` : ""}
          ${dondeVer}
          ${VALORAR ? `<section class="bloque val-tuya" id="bloque-valorar" data-obra="${o.id}" aria-labelledby="t-val">${cuerpoValorar(o.id)}</section>` : ""}
          ${o.generos.length || o.tematicas.length || o.actrices.length || o.directores.length || VOTAR ? `<section class="bloque"><h2>Explorar</h2>
            ${o.generos.length ? `<h3>Géneros</h3><div class="chips">${chipLista("gen", o.generos)}</div>` : ""}
            ${o.tematicas.length ? `<h3>Temáticas</h3><div class="chips ${o.tematicas.length > MAX_TEM ? "plegada" : ""}" id="tematicas">${o.tematicas.map(chipTematica).join("")}</div>${o.tematicas.length > MAX_TEM
              ? `<p class="mas-menos"><button class="enlace-suave boton-texto" type="button" data-accion="tematicas" data-n="${o.tematicas.length}" aria-expanded="false" aria-controls="tematicas">Ver las ${o.tematicas.length}</button></p>` : ""}${votar("t", "¿Sobra o falta alguna temática?")}`
              : VOTAR ? `<h3>Temáticas</h3>${votar("t", "¿Falta alguna temática?")}` : ""}
            ${personas("Reparto", "act", o.actrices, E.nAct)}${personas("Dirección", "dir", o.directores, E.nDir)}</section>` : ""}
          ${o.pais || o.temporadas || disp ? `<section class="bloque"><h2>Datos</h2><dl class="dato">
            ${temporadas(o.temporadas)}${dato("País", o.pais)}${dato("En España", disp)}
          </dl></section>` : ""}
          ${info || letterboxd ? `<section class="bloque"><h2>Más información</h2>${letterboxd ? `<div class="enlaces">${letterboxd}</div>` : ""}${info ? `<div class="chips">${info}</div>` : ""}</section>` : ""}
        </div>
      </article>
      ${rels.length ? `<section class="relacionadas" aria-labelledby="rel-t"><h2 class="seccion__titulo" id="rel-t">Obras relacionadas</h2>${carrusel(rels)}</section>` : ""}`;
  }

  // Navegación limpia (config.js → perfil): Ajustes en 4 bloques (5 para el equipo). Avisos de contenido (interruptor
  // y qué evitar juntos) · Ayúdanos a crecer · Tu cuenta y tus datos (una sola explicación y los botones juntos) ·
  // Equipo · Sobre La Safoteca con «Créditos y privacidad» en letra pequeña (GoatCounter, reCAPTCHA y TMDB).
  function vistaAjustesLimpia() {
    const n = E.evitar.size;
    const fecha = E.meta.generado ? new Date(E.meta.generado).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" }) : "";
    const legal = [
      CFG.estadisticas ? `<p>Contamos las visitas de forma anónima, sin cookies ni datos personales (con <a class="enlace-suave" href="https://www.goatcounter.com/" target="_blank" rel="noopener">GoatCounter</a>).</p>` : "",
      CUENTA && CUENTA.recaptcha ? `<p>El inicio de sesión está protegido por reCAPTCHA de Google: se aplican su <a class="enlace-suave" href="https://policies.google.com/privacy?hl=es" target="_blank" rel="noopener">política de privacidad</a> y sus <a class="enlace-suave" href="https://policies.google.com/terms?hl=es" target="_blank" rel="noopener">condiciones</a>.</p>` : "",
      CFG.proponer ? `<p>«Proponer una obra» rellena datos con la API de <a class="enlace-suave" href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a>. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>` : "",
    ].join("");
    return `
      <h1 class="solo-lectores">Ajustes</h1>
      <div class="ajustes">
        <section class="bloque" aria-labelledby="a1"><h2 id="a1">Avisos de contenido</h2>
          <label class="interruptor"><input type="checkbox" id="sw-avisos" role="switch" ${E.verAvisos ? "checked" : ""}>
            <span class="interruptor__pista" aria-hidden="true"></span>
            <span>Mostrar los avisos en las fichas<small>Si lo dejas apagado, cada ficha te pregunta antes de enseñarlos.</small></span></label>
          <div class="ajustes__separa" role="presentation"></div>
          <p style="margin-bottom:.5rem"><b>Qué prefiero evitar.</b> Las obras con esos avisos desaparecen de todas las listas, sin decirte cuáles son.</p>
          <p class="resumen" style="margin-bottom:.75rem">${n ? (n === 1 ? "Estás evitando 1 aviso." : `Estás evitando ${n} avisos.`) : "Ahora mismo no evitas ningún aviso."}</p>
          <button class="boton" type="button" data-accion="abrir-evitar">Elegir avisos a evitar</button>
        </section>
        ${hayAltas() ? `<section class="bloque" aria-labelledby="a5"><h2 id="a5">Ayúdanos a crecer</h2>
          <p style="margin-bottom:.75rem">¿Falta alguna serie o película con representación lésbica o bisexual? Propónla y la revisaremos.</p>
          ${enlaceAltas("Añadir una obra")}</section>` : ""}
        ${bloqueCuentaDatos()}
        ${VOTAR && guardar.leer("equipo", false) ? `<section class="bloque"><h2>Equipo</h2><a class="boton boton--claro" href="#/revision">Revisión: temáticas, avisos y valoraciones</a></section>` : ""}
        <section class="bloque" aria-labelledby="a4"><h2 id="a4">Sobre ${esc(CFG.nombre || "La Safoteca")}</h2>
          <p>${esc(CFG.lema || "")}</p>
          ${E.meta.total ? `<p class="resumen" style="margin-top:.5rem">${E.meta.total} obras${fecha ? ", datos del " + fecha : ""}.</p>` : ""}
          ${CFG.contacto ? `<p style="margin-top:.75rem"><a class="enlace-suave" href="${esc(CFG.contacto)}">Enviar una sugerencia</a></p>` : ""}
          ${legal ? `<div class="ajustes__legal"><h3>Créditos y privacidad</h3>${legal}</div>` : ""}
        </section>
      </div>`;
  }
  function bloqueCuentaDatos() {
    const st = cuenta && cuenta.estado, u = st && st.usuaria;
    const borrarAqui = '<button class="boton boton--claro" type="button" data-accion="borrar-datos">Borrar los datos de este dispositivo</button>';
    let cuerpo;
    if (CUENTA && u) {
      const hace = (iso) => { if (!iso) return ""; const m = Math.round((Date.now() - new Date(iso)) / 60000);
        return m < 1 ? "ahora mismo" : m < 60 ? `hace ${m} min` : new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
      cuerpo = `<p style="margin-bottom:.35rem">Has entrado${u.nombre ? " como <b>" + esc(u.nombre) + "</b>" : ""}. Tus favoritos, tus listas${VALORAR ? " y tus valoraciones" : ""} se guardan en tu cuenta y aparecen en cualquier dispositivo en el que entres. Solo usamos un identificador anónimo: nunca tu correo.</p>
        <p class="resumen" id="cuenta-estado" style="margin-bottom:.85rem">${st.sincronizando ? "Sincronizando…" : st.error ? esc(st.error) : st.ultima ? "Sincronizado " + hace(st.ultima) + "." : ""}</p>
        <div class="ajustes__botones">
          <button class="boton boton--claro" type="button" data-accion="cuenta-salir">Cerrar sesión</button>
          ${borrarAqui}
          <button class="boton boton--claro boton--peligro" type="button" data-accion="cuenta-borrar">Borrar mi cuenta y mis datos</button></div>
        <p style="margin-top:.85rem"><a class="enlace-suave ajustes__ir" href="#/perfil">Ver Mi perfil ›</a></p>`;
    } else if (CUENTA) {
      cuerpo = `<p style="margin-bottom:.85rem">Tus favoritos y preferencias se guardan en este dispositivo. Si entras con Google, también se guardan en tu cuenta y los tendrás en todos tus dispositivos (solo con un identificador anónimo, nunca tu correo).</p>
        <div class="ajustes__botones">
          <button class="boton" type="button" data-accion="cuenta-entrar" ${cuenta === "cargando" ? "disabled" : ""}>${textoEntrar()}</button>
          ${borrarAqui}</div>`;
    } else {
      cuerpo = `<p style="margin-bottom:.85rem">Tus favoritos y preferencias se guardan solo en este dispositivo. No tenemos cuentas ni servidores que los reciban.</p>
        <div class="ajustes__botones">${borrarAqui}</div>`;
    }
    return `<section class="bloque" id="bloque-cuenta" aria-labelledby="a7"><h2 id="a7">Tu cuenta y tus datos</h2>${cuerpo}</section>`;
  }
  function vistaAjustes() {
    if (PERFIL) return vistaAjustesLimpia();
    const n = E.evitar.size;
    const fecha = E.meta.generado ? new Date(E.meta.generado).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" }) : "";
    return `
      <h1 class="solo-lectores">Ajustes</h1>
      <div class="ajustes">
        <section class="bloque" aria-labelledby="a1"><h2 id="a1">Avisos de contenido</h2>
          <label class="interruptor"><input type="checkbox" id="sw-avisos" role="switch" ${E.verAvisos ? "checked" : ""}>
            <span class="interruptor__pista" aria-hidden="true"></span>
            <span>Mostrar los avisos en las fichas<small>Si lo dejas apagado, cada ficha te pregunta antes de enseñarlos.</small></span></label>
        </section>
        <section class="bloque" aria-labelledby="a2"><h2 id="a2">Qué prefiero evitar</h2>
          <p style="margin-bottom:.75rem">Elige los avisos que no quieres encontrarte. Las obras que los tienen desaparecen de todas las listas, sin decirte cuáles son.</p>
          <p class="resumen" style="margin-bottom:.75rem">${n ? (n === 1 ? "Estás evitando 1 aviso." : `Estás evitando ${n} avisos.`) : "Ahora mismo no evitas ningún aviso."}</p>
          <button class="boton" type="button" data-accion="abrir-evitar">Elegir avisos a evitar</button>
        </section>
        ${hayAltas() ? `<section class="bloque" aria-labelledby="a5"><h2 id="a5">Ayúdanos a crecer</h2>
          <p style="margin-bottom:.75rem">¿Falta alguna serie o película con representación lésbica o bisexual? Propónla con un formulario y la revisaremos.</p>
          ${enlaceAltas("Añadir una obra")}</section>` : ""}
        ${CFG.proponer ? `<section class="bloque" aria-labelledby="a6"><h2 id="a6">Créditos</h2>
          <p>La pantalla «Proponer una obra» rellena datos con la API de <a class="enlace-suave" href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a>. This product uses the TMDB API but is not endorsed or certified by TMDB.</p></section>` : ""}
        ${CUENTA ? bloqueCuenta() : ""}
        ${VOTAR && guardar.leer("equipo", false) ? `<section class="bloque"><h2>Equipo</h2><a class="boton boton--claro" href="#/revision">Revisión: temáticas, avisos y valoraciones</a></section>` : ""}
        <section class="bloque" aria-labelledby="a3"><h2 id="a3">Tus datos</h2>
          <p style="margin-bottom:.75rem">${CUENTA
            ? "Favoritos y preferencias se guardan en este dispositivo. Si entras con Google, tus favoritos y listas se guardan también en tu cuenta; este botón solo los borra de aquí."
            : "Favoritos y preferencias se guardan solo en este dispositivo. No tenemos cuentas ni servidores que los reciban."}</p>
          <button class="boton boton--claro" type="button" data-accion="borrar-datos">Borrar favoritos y preferencias</button>
        </section>
        <section class="bloque" aria-labelledby="a4"><h2 id="a4">Sobre ${esc(CFG.nombre || "La Safoteca")}</h2>
          <p>${esc(CFG.lema || "")}</p>
          ${E.meta.total ? `<p class="resumen" style="margin-top:.5rem">${E.meta.total} obras${fecha ? ", datos del " + fecha : ""}.</p>` : ""}
          ${CFG.contacto ? `<p style="margin-top:.75rem"><a class="enlace-suave" href="${esc(CFG.contacto)}">Enviar una sugerencia</a></p>` : ""}
          ${CFG.estadisticas ? `<p class="resumen" style="margin-top:.75rem">Contamos las visitas de forma anónima, sin cookies ni datos personales, para saber qué se consulta más (con <a class="enlace-suave" href="https://www.goatcounter.com/" target="_blank" rel="noopener">GoatCounter</a>).</p>` : ""}
        </section>
      </div>`;
  }

  // ---------- Compartir una ficha ----------
  // Enlace /c/ID/ (vista previa con póster en los chats; lleva a la ficha de la app, #/obra/ID). En el móvil se abre el menú de compartir del propio teléfono
  // (WhatsApp, Instagram, Telegram, Copiar…); en el ordenador, nuestra hoja con WhatsApp, Telegram, Correo y Copiar enlace.
  function compartirObra(id) {
    const o = E.porId.get(id); if (!o) return;
    // /c/<id>/: página mínima con título y póster para la vista previa de WhatsApp, que lleva al momento a la ficha
    // ?ref=compartir: para saber (en las estadísticas) cuánta gente llega por enlaces compartidos
    const url = location.origin + location.pathname.replace(/[^/]*$/, "") + "c/" + id + "/?ref=compartir";
    const que = o.tipo === "serie" ? "esta serie" : o.tipo === "pelicula" ? "esta película" : "esta obra";
    const texto = `¡Ey! Descubre ${que} en La Safoteca: ${o.titulo}`;
    const movil = window.matchMedia && matchMedia("(pointer: coarse)").matches;
    if (navigator.share && movil) { navigator.share({ title: o.titulo + " · La Safoteca", text: texto, url }).catch(() => {}); return; }
    const enc = encodeURIComponent;
    const opcion = (href, icono, nombre) => `<a class="compartir__opcion" href="${esc(href)}" target="_blank" rel="noopener">${icono}<span>${nombre}</span></a>`;
    const h = hoja();
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">Compartir</h2><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo">
        <p class="compartir__mensaje">${esc(texto)}<br><span>${esc(url)}</span></p>
        <div class="compartir">
          ${opcion("https://wa.me/?text=" + enc(texto + " " + url), svg('<path d="M4 20l1.300-3.900A8 8 0 1 1 8 19z"/>'), "WhatsApp")}
          ${opcion("https://t.me/share/url?url=" + enc(url) + "&text=" + enc(texto), svg('<path d="M21 4L3 11l6 2.500L11.500 20 15 15l5 4z"/>'), "Telegram")}
          ${opcion("mailto:?subject=" + enc(o.titulo + " · La Safoteca") + "&body=" + enc(texto + "\n" + url), svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'), "Correo")}
          <button class="compartir__opcion" type="button" data-accion="copiar-enlace" data-url="${esc(url)}">${svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>')}<span>Copiar enlace</span></button>
        </div>
      </div>`;
    h.dataset.modo = "compartir";
    if (!h.open) h.showModal();
  }

  // ---------- Cuenta: bloque de Ajustes ----------
  function bloqueCuenta() {
    const st = cuenta && cuenta.estado;
    const u = st && st.usuaria;
    const hace = (iso) => { if (!iso) return ""; const m = Math.round((Date.now() - new Date(iso)) / 60000);
      return m < 1 ? "ahora mismo" : m < 60 ? `hace ${m} min` : new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
    const recaptcha = CUENTA.recaptcha ? `<p class="resumen" style="margin-top:.75rem;font-size:.8rem">Protegido por reCAPTCHA de Google: se aplican su <a class="enlace-suave" href="https://policies.google.com/privacy?hl=es" target="_blank" rel="noopener">política de privacidad</a> y sus <a class="enlace-suave" href="https://policies.google.com/terms?hl=es" target="_blank" rel="noopener">condiciones</a>.</p>` : "";
    let cuerpo;
    if (u) {
      cuerpo = `<p style="margin-bottom:.5rem">Has entrado${u.nombre ? " como <b>" + esc(u.nombre) + "</b>" : ""}. Tus favoritos y listas se guardan en tu cuenta y aparecen en cualquier dispositivo en el que entres.</p>
        <p class="resumen" id="cuenta-estado" style="margin-bottom:.75rem">${st.sincronizando ? "Sincronizando…" : st.error ? esc(st.error) : st.ultima ? "Sincronizado " + hace(st.ultima) + "." : ""}</p>
        <div class="botones-fila" style="display:flex;flex-wrap:wrap;gap:.5rem">
          <button class="boton boton--claro" type="button" data-accion="cuenta-salir">Cerrar sesión</button>
          <button class="boton boton--claro" type="button" data-accion="cuenta-borrar">Borrar mi cuenta y mis datos</button></div>`;
    } else {
      cuerpo = `<p style="margin-bottom:.75rem">Entra con tu cuenta de Google para tener tus favoritos y tus listas en todos tus dispositivos. Es opcional: sin entrar, todo sigue guardándose en este dispositivo.</p>
        <p class="resumen" style="margin-bottom:.75rem">Solo guardamos tus favoritos y tus listas, con un identificador anónimo. No guardamos tu correo ni tu nombre, y puedes borrarlo todo cuando quieras.</p>
        <button class="boton" type="button" data-accion="cuenta-entrar" ${cuenta === "cargando" ? "disabled" : ""}>${textoEntrar()}</button>`;
    }
    return `<section class="bloque" id="bloque-cuenta" aria-labelledby="a7"><h2 id="a7">Tu cuenta</h2>${cuerpo}${recaptcha}</section>`;
  }
  // Favoritos: abajo del todo, para que la parte de arriba (favoritos y listas) siga igual.
  //  - sin sesión: aviso «para no perder tus favoritos, entra con Google» y el botón;
  //  - con sesión: tarjeta con la foto y el nombre de Google y el estado de la sincronización.
  const conSesion = () => !!(cuenta && cuenta.estado && cuenta.estado.usuaria);
  function avisoCuenta() {
    if (!CUENTA) return "";
    const st = cuenta && cuenta.estado;
    const u = st && st.usuaria;
    let html;
    if (u) {
      const estado = st.sincronizando ? "Sincronizando…" : st.error ? "No se ha podido sincronizar" : "Guardados en tu cuenta";
      html = `<div class="cuenta-tarjeta">${fotoCuenta(u)}<div class="cuenta-tarjeta__texto"><b>${esc(u.nombre || "Tu cuenta")}</b><span>${estado}</span></div>
        <button class="boton-texto enlace-suave cuenta-tarjeta__enlace" type="button" data-accion="cuenta-hoja">Gestionar</button></div>`;
    } else if (guardar.leer("cuenta", false) && !(cuenta && cuenta.entrar)) {
      html = `<div class="cuenta-tarjeta"><div class="cuenta-tarjeta__texto"><span>Cargando tu cuenta…</span></div></div>`;
    } else {
      html = `<div class="cuenta-aviso"><p><b>¿No quieres perder tus favoritos?</b> Ahora solo están en este dispositivo: si borras los datos del navegador o cambias de móvil, se pierden. Entra con Google y los tendrás en todos tus dispositivos.</p>
        <button class="boton" type="button" data-accion="cuenta-entrar" ${cuenta === "cargando" ? "disabled" : ""}>${textoEntrar()}</button>
        <p class="resumen">Solo guardamos tus favoritos y tus listas, sin tu correo ni tu nombre.</p></div>`;
    }
    return `<div id="aviso-cuenta">${html}</div>`;
  }
  function fotoCuenta(u, tam = 44) {
    const inicial = esc((u.nombre || "?").trim().charAt(0).toUpperCase());
    return u.foto && /^https:\/\//.test(u.foto)
      ? `<img class="cuenta-tarjeta__foto" src="${esc(u.foto)}" alt="" referrerpolicy="no-referrer" width="${tam}" height="${tam}" style="width:${tam}px;height:${tam}px">`
      : `<span class="cuenta-tarjeta__foto cuenta-tarjeta__foto--letra" aria-hidden="true" style="width:${tam}px;height:${tam}px">${inicial}</span>`;
  }
  // Hoja «Tu cuenta» (sube desde abajo, como «Guardar en…»): estado y botones de la cuenta.
  // FUTURO (W16): cuando haya estrellas o comentarios, añadir aquí una fila «Ver mi actividad» que lleve a una
  // pantalla propia (#/cuenta) con el alias, las estrellas y los comentarios de la persona.
  function cuerpoHojaCuenta() {
    const st = cuenta && cuenta.estado, u = st && st.usuaria;
    if (!u) return "";
    const hace = (iso) => { if (!iso) return ""; const m = Math.round((Date.now() - new Date(iso)) / 60000);
      return m < 1 ? "ahora mismo" : m < 60 ? `hace ${m} min` : new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
    const estado = st.sincronizando ? "Sincronizando…" : st.error ? esc(st.error) : st.ultima ? "Sincronizado " + hace(st.ultima) + "." : "";
    return `<div class="cuenta-tarjeta cuenta-tarjeta--hoja">${fotoCuenta(u, 52)}<div class="cuenta-tarjeta__texto"><b>${esc(u.nombre || "Tu cuenta")}</b><span>${estado}</span></div></div>
      <p class="resumen" style="margin:.75rem 0 1rem">Tus favoritos y tus listas se guardan en tu cuenta y aparecen en cualquier dispositivo en el que entres. Solo guardamos eso, sin tu correo ni tu nombre.</p>
      <div class="cuenta-botones">
        <button class="boton boton--claro" type="button" data-accion="cuenta-sincronizar">Sincronizar ahora</button>
        <button class="boton boton--claro" type="button" data-accion="cuenta-salir">Cerrar sesión</button>
        <button class="boton boton--claro cuenta-botones__borrar" type="button" data-accion="cuenta-borrar">Borrar mi cuenta y mis datos</button>
      </div>`;
  }
  function abrirHojaCuenta() {
    const h = hoja();
    h.innerHTML = `<div class="hoja__cabecera"><h2 id="hoja-titulo">Tu cuenta</h2><button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo" id="hoja-cuenta">${cuerpoHojaCuenta()}</div>
      <div class="hoja__pie"><button class="boton" type="button" data-accion="cerrar-hoja">Listo</button></div>`;
    h.dataset.modo = "cuenta";
    if (!h.open) h.showModal();
  }
  const repintarCuenta = () => {
    if (!CUENTA) return;
    const b = $("#bloque-cuenta"); if (b) b.outerHTML = PERFIL ? bloqueCuentaDatos() : bloqueCuenta();
    const a = $("#aviso-cuenta"); if (a) a.outerHTML = avisoCuenta();
    const h = hoja();
    if (h && h.open && h.dataset.modo === "cuenta") {
      if (conSesion()) { const c = $("#hoja-cuenta"); if (c && !c.querySelector("[data-seguro]")) c.innerHTML = cuerpoHojaCuenta(); }
      else h.close();   // ha cerrado sesión o borrado la cuenta
    }
    if (window.SafotecaEtiquetas) window.SafotecaEtiquetas.cuentaCambiada(ctxEtiquetas());
    pintarAvatar();
    if (window.SafotecaPerfil) window.SafotecaPerfil.cuentaCambiada(ctxPerfil());
    if (VISTAS) repintarPropInicio();
    if (VALORAR) {
      const uid = conSesion() && cuenta.fb ? cuenta.fb.uid() : null;
      if (uid !== E.valorUid) { E.valorUid = uid; E.misValores.clear(); E.valLeido.clear(); E.valTodas = 0; const b = $("#bloque-valorar"); if (b && uid) leerMiValor(Number(b.dataset.obra)); }
      repintarValorar();
    }
  };

  function errorEntrar(e) {
    const c = (e && e.code) || "";
    const m = {
      "auth/popup-blocked": "Tu navegador ha bloqueado la ventana de Google. Permite las ventanas emergentes para lasafoteca.com y vuelve a pulsar.",
      "auth/unauthorized-domain": "Este dominio no está autorizado para entrar con Google (falta en Firebase → Authentication → Dominios autorizados).",
      "auth/network-request-failed": "No hay conexión. Inténtalo de nuevo cuando tengas internet.",
      "auth/operation-not-supported-in-this-environment": "Este navegador no permite entrar con Google. Prueba a abrir la web en Safari o Chrome.",
      "auth/web-storage-unsupported": "Este navegador bloquea el almacenamiento que necesita Google. Prueba a abrir la web en Safari o Chrome, fuera del modo privado.",
    }[c];
    toast(m || `No hemos podido entrar con Google${c ? " (" + c + ")" : ""}. Inténtalo de nuevo.`);
    console.warn("[cuenta]", e);
  }
  const textoEntrar = () => (cuenta === "cargando" ? "Preparando…" : cuenta && cuenta.entrar ? "Continuar con Google" : "Entrar con Google");

  // Descarga js/cuenta.js (y Firebase) solo cuando hace falta.
  function cargarCuenta() {
    if (!CUENTA) return Promise.reject(new Error("sin cuentas"));
    if (cargarCuenta.p) return cargarCuenta.p;
    const previo = cuenta; cuenta = "cargando"; repintarCuenta();
    cargarCuenta.p = import(new URL("js/cuenta.js", document.baseURI).href).then((m) => m.crear(CUENTA, {
      leer: guardar.leer, escribir: guardar.escribir,
      favs: () => E.favs, listas: () => E.listas, descartadas: () => E.descartadas,
      aplicar({ favs, listas, descartadas }) {
        aplicandoCuenta = true;
        try {
          E.favs = favs; E.listas = listas; guardar.escribir("favs", [...favs]); guardarListas();
          if (descartadas) { E.descartadas = descartadas; guardar.escribir("descartadas", [...descartadas]); }
        }
        finally { aplicandoCuenta = false; }
        $$("[data-fav]").forEach((b) => b.setAttribute("aria-pressed", String(E.favs.has(Number(b.dataset.fav)))));
        if (rutaActual().ruta === "/favoritos") { const y = scrollY; pintar(false); scrollTo(0, y); }
      },
      aviso: toast,
      cambio: repintarCuenta,
    })).then((c) => { cuenta = c; repintarCuenta(); return c; })
      .catch((e) => { cuenta = previo; cargarCuenta.p = null; repintarCuenta(); throw e; });
    return cargarCuenta.p;
  }

  // ---------- Hoja de filtros y avisos a evitar ----------
  const hoja = () => $("#hoja");
  // Bienvenida (solo la primera visita en este dispositivo): qué es La Safoteca y qué no es (no emite series ni
  // películas; lleva a las plataformas oficiales). Quien ya usaba la web (favoritos, listas o el aviso cerrado) no
  // la ve.
  function bienvenida() {
    if (guardar.leer("bienvenida", false)) return;
    if (E.introVista || E.favs.size || E.listas.length) { guardar.escribir("bienvenida", true); return; }
    const h = hoja(); if (h.open) return;
    const n = E.obras.length >= 20 ? `Más de ${Math.floor(E.obras.length / 10) * 10} obras` : "Series y películas";
    // El mismo logotipo horizontal de la cabecera (con gorro en Navidad), como mucho al doble de alto.
    const nav = document.documentElement.getAttribute("data-tema") === "navidad";
    h.dataset.modo = "bienvenida";
    h.innerHTML = `<div class="hoja__cuerpo bienvenida">
        <picture class="bienvenida__logo"><source srcset="${nav ? "img/tema/logo-navidad-oscuro.webp" : "marca/logo-horizontal-oscuro.svg"}" media="(prefers-color-scheme: dark)"><img src="${nav ? "img/tema/logo-navidad.webp" : "marca/logo-horizontal.svg"}" alt="La Safoteca"></picture>
        <p class="bienvenida__lead" id="hoja-titulo">Te damos la bienvenida a La Safoteca, somos un <b>archivo</b> de series y películas con representación lésbica y bisexual.</p>
        <ul class="bienvenida__pasos">
          <li><span aria-hidden="true">🔎</span><div><b>Busca y descubre</b><small>${n}, con la relevancia del personaje sáfico (A, B, C) y avisos de contenido.</small></div></li>
          <li><span aria-hidden="true">📺</span><div><b>Te llevamos a la plataforma</b><small>Netflix, Filmin, Prime Video… te decimos dónde verlas, siempre en plataformas legales.</small></div></li>
          <li><span aria-hidden="true">💜</span><div><b>Guarda y valora</b><small>${VALORAR ? "Crea listas, guarda tus favoritos y dales tu puntuación en liras." : "Crea listas y guarda tus favoritos."}</small></div></li>
        </ul></div>
      <div class="hoja__pie"><button class="boton bienvenida__ir" type="button" data-accion="cerrar-hoja">Empezar a explorar</button></div>`;
    h.addEventListener("close", () => guardar.escribir("bienvenida", true), { once: true });
    h.showModal();
  }

  function gruposAvisos() {
    const g = new Map(); // clave -> { etiquetas: Map(nombre -> nº de obras), obras: Set(id) }
    E.obras.forEach((o) => o.avisos.forEach((a) => {
      const k = claveAviso(a.nombre);
      if (!g.has(k)) g.set(k, { etiquetas: new Map(), obras: new Set() });
      const x = g.get(k);
      x.etiquetas.set(a.nombre, (x.etiquetas.get(a.nombre) || 0) + 1);
      x.obras.add(o.id);
    }));
    return [...g].map(([k, x]) => ({
      clave: k, obras: x.obras.size,
      etiqueta: [...x.etiquetas].sort((p, q) => q[1] - p[1] || q[0].length - p[0].length)[0][0],
    })).sort((p, q) => norm(p.etiqueta).localeCompare(norm(q.etiqueta), "es"));
  }
  function listaAvisos(consulta) {
    const q = norm(consulta).trim();
    const todos = gruposAvisos();
    const fila = (g) => `<label class="marca"><input type="checkbox" data-evitar="${esc(g.clave)}" ${E.evitar.has(g.clave) ? "checked" : ""}><span>${esc(g.etiqueta)}</span><span>${g.obras}</span></label>`;
    const marcados = todos.filter((g) => E.evitar.has(g.clave));
    let resto = todos.filter((g) => !E.evitar.has(g.clave) && (!q || norm(g.etiqueta).includes(q)));
    resto.sort((p, r) => r.obras - p.obras || norm(p.etiqueta).localeCompare(norm(r.etiqueta), "es"));
    const total = resto.length;
    if (!q) resto = resto.slice(0, 12);
    let html = "";
    if (marcados.length) {
      html += `<div class="lista-marcas__titulo"><span>Estás evitando (${marcados.length})</span><button class="boton-texto enlace-suave" type="button" data-accion="quitar-evitar">Quitar todos</button></div>${marcados.map(fila).join("")}`;
    }
    if (resto.length) html += `<p class="lista-marcas__titulo">${q ? "Resultados" : "Los más habituales"}</p>${resto.map(fila).join("")}`;
    else if (!marcados.length) html += `<p class="resumen">No hay avisos con ese nombre.</p>`;
    else if (q) html += `<p class="resumen">No hay más avisos con ese nombre.</p>`;
    if (!q && total > resto.length) html += `<p class="resumen">Escribe para buscar entre los ${todos.length} avisos.</p>`;
    return html;
  }
  function chipsTematica(consulta) {
    const q = norm(consulta).trim();
    const sel = E.F.tem;
    const frecuencia = new Map();
    E.obras.forEach((o) => o.tematicas.forEach((t) => frecuencia.set(t, (frecuencia.get(t) || 0) + 1)));
    let lista = E.cat.tematicas.filter((t) => !sel.includes(t) && (!q || norm(t).includes(q)));
    lista.sort((a, b) => (frecuencia.get(b) || 0) - (frecuencia.get(a) || 0) || norm(a).localeCompare(norm(b), "es"));
    const total = lista.length;
    lista = lista.slice(0, q ? 40 : 16);
    return [...sel, ...lista].map((t) => `<button class="chip" type="button" data-tem="${esc(t)}" aria-pressed="${sel.includes(t)}">${esc(t)}</button>`).join("")
      + (total > lista.length ? `<p class="resumen" style="flex-basis:100%">Escribe para buscar entre ${E.cat.tematicas.length} temáticas.</p>` : "");
  }

  function chipsPlataforma() {
    const f = E.F;
    const cuenta = new Map();
    // El recuento sigue el resto de filtros activos (todos menos la propia plataforma), igual que «Ver N obras».
    filtrar({ ...f, plat: [] }).forEach((o) => {
      const claves = new Set((o.plataformas || []).filter((x) => f.otros || delPais(x)).map(clavePlat));
      claves.forEach((k) => cuenta.set(k, (cuenta.get(k) || 0) + 1));
    });
    f.plat.forEach((k) => { if (!cuenta.has(k)) cuenta.set(k, 0); });
    const lista = [...cuenta].sort((a, b) => (a[0] === "Otras") - (b[0] === "Otras") || b[1] - a[1] || a[0].localeCompare(b[0], "es"));
    return lista.map(([k, n]) => `<button class="chip" type="button" data-plat="${esc(k)}" aria-pressed="${f.plat.includes(k)}">${esc(k)} <span class="chip__n">${n}</span></button>`).join("");
  }

  function abrirHoja(modo) {
    const h = hoja();
    const soloEvitar = modo === "evitar";
    const f = E.F || filtrosDe(new URLSearchParams());
    const grupoEvitar = `
      <section class="grupo" id="grupo-evitar" aria-labelledby="${soloEvitar ? "hoja-titulo" : "g-evitar"}">
        ${soloEvitar ? "" : '<h3 id="g-evitar">Qué prefiero evitar</h3>'}
        <p>Las obras con estos avisos no aparecerán en ninguna lista. No se muestra cuáles son.</p>
        <label class="solo-lectores" for="buscar-aviso">Buscar un aviso</label>
        <input class="campo" id="buscar-aviso" type="search" placeholder="Buscar un aviso" autocomplete="off">
        <div class="lista-marcas" id="lista-avisos">${listaAvisos("")}</div>
      </section>`;
    const tipoHoja = (valor, texto) => `<button class="chip" type="button" data-tipo="${valor}" aria-pressed="${f.tipo === valor}">${texto}</button>`;
    const grupoFiltros = soloEvitar ? "" : `
      <section class="grupo" aria-labelledby="g-tipo"><h3 id="g-tipo">Tipo</h3>
        <div class="chips" role="group" aria-labelledby="g-tipo">${tipoHoja("", "Todo")}${tipoHoja("serie", "Series")}${tipoHoja("pelicula", "Películas")}</div></section>
      <section class="grupo" aria-labelledby="g-rel"><h3 id="g-rel">Nivel de relevancia</h3>
        <div class="chips">${["A", "B", "C"].map((n) => `<button class="chip chip--tejuelo" type="button" data-rel="${n}" aria-pressed="${f.rel.includes(n)}" aria-label="Nivel ${n}">${n}</button>`).join("")}</div></section>
      <section class="grupo" aria-labelledby="g-final"><h3 id="g-final">Final de la historia</h3>
        <label class="interruptor"><input type="checkbox" id="sw-final" role="switch" ${f.final ? "checked" : ""}>
          <span class="interruptor__pista" aria-hidden="true"></span>
          <span>Solo con final feliz<small>Salen solo las obras con final feliz confirmado.</small></span></label></section>
      <section class="grupo" aria-labelledby="g-gen"><h3 id="g-gen">Género</h3>
        <div class="chips">${E.cat.generos.map((g) => `<button class="chip" type="button" data-gen="${esc(g)}" aria-pressed="${f.gen.includes(g)}">${esc(g)}</button>`).join("")}</div></section>
      <section class="grupo" aria-labelledby="g-tem"><h3 id="g-tem">Temática</h3>
        <label class="solo-lectores" for="buscar-tem">Buscar una temática</label>
        <input class="campo" id="buscar-tem" type="search" placeholder="Buscar una temática" autocomplete="off" style="margin-bottom:.6rem">
        <div class="chips" id="chips-tem">${chipsTematica("")}</div></section>
      <section class="grupo" aria-labelledby="g-plat"><h3 id="g-plat">Plataforma</h3>
        <div class="chips" id="chips-plat">${chipsPlataforma()}</div>
        <label class="marca" style="margin-top:.6rem"><input type="checkbox" data-otros ${f.otros ? "checked" : ""}><span>Incluir plataformas de otros países</span></label>
        <p class="resumen" style="margin-top:.4rem">Por defecto solo salen las de España y las que no dependen de un país. «Otras» agrupa webs no oficiales.</p></section>
      <section class="grupo" aria-labelledby="g-edad"><h3 id="g-edad">Edad recomendada</h3>
        <label class="solo-lectores" for="sel-edad">Edad máxima</label>
        <select class="campo" id="sel-edad">
          <option value="">Cualquiera</option><option value="0">Todos los públicos</option><option value="7">Hasta 7 años</option>
          <option value="12">Hasta 12 años</option><option value="14">Hasta 14 años</option><option value="16">Hasta 16 años</option>
        </select>
        <p class="resumen" style="margin-top:.5rem">Las obras sin edad indicada se muestran siempre.</p></section>`;
    h.innerHTML = `
      <div class="hoja__cabecera"><h2 id="hoja-titulo">${soloEvitar ? "Qué prefiero evitar" : "Filtros"}</h2>
        <button class="boton boton--claro" type="button" data-accion="cerrar-hoja">Cerrar</button></div>
      <div class="hoja__cuerpo">${grupoFiltros}${grupoEvitar}</div>
      <div class="hoja__pie">
        <button class="boton" type="button" data-accion="cerrar-hoja" id="hoja-ver">${soloEvitar ? "Listo" : ""}</button>
        ${soloEvitar ? "" : '<button class="boton boton--claro" type="button" data-accion="quitar-filtros">Quitar filtros</button>'}
      </div>`;
    if (!soloEvitar) $("#sel-edad", h).value = f.edad;
    h.dataset.modo = modo;
    actualizarPieHoja();
    if (!h.open) h.showModal();
    if (modo === "evitar") { const g = $("#buscar-aviso", h); g && g.focus({ preventScroll: true }); }
  }

  function actualizarPieHoja() {
    const h = hoja();
    if (h.dataset.modo === "evitar") return;
    const n = filtrar(E.F).length;
    const chipsPlat = $("#chips-plat", h);
    if (chipsPlat) chipsPlat.innerHTML = chipsPlataforma();
    $("#hoja-ver", h).textContent = n === 1 ? "Ver 1 obra" : `Ver ${n} obras`;
  }

  function alternar(arr, v) {
    const i = arr.indexOf(v);
    if (i >= 0) arr.splice(i, 1); else arr.push(v);
    return i < 0;
  }

  // ---------- Enrutado ----------
  function rutaActual() {
    const h = location.hash.slice(1) || "/";
    const [ruta, qs = ""] = h.split("?");
    return { ruta, p: new URLSearchParams(qs) };
  }

  const numFiltros = () => (rutaActual().ruta === "/catalogo" && E.F ? activos(E.F) : 0) + (E.evitar.size ? 1 : 0);
  function botonFiltro() {
    const n = numFiltros();
    return `<button class="campo-buscar__filtro" type="button" data-accion="abrir-filtros" aria-label="${n ? `Filtros y avisos a evitar, ${n} activos` : "Filtros y avisos a evitar"}">${ICONO.filtro}${n ? `<span class="insignia" aria-hidden="true">${n}</span>` : ""}</button>`;
  }
  // Tu foto (o tu inicial, o un icono de persona sin sesión) arriba a la derecha: abre el perfil desde la derecha.
  function pintarAvatar() {
    if (!PERFIL) return;
    let b = $("#btn-perfil");
    if (!b) {
      b = document.createElement("button");
      b.id = "btn-perfil"; b.type = "button"; b.className = "cabecera__boton cabecera__perfil"; b.dataset.accion = "abrir-perfil";
      $("#cabecera").appendChild(b);
    }
    const st = cuenta && cuenta.estado, u = st && st.usuaria;
    // La foto está en todas las pantallas y abre el panel. En Mi perfil solo aparece al bajar (arriba ya está la tuya
    // en grande) y sirve para subir.
    const ruta = rutaActual().ruta;
    b.hidden = ruta === "/perfil" && !E.perfilAbajo;
    b.dataset.accion = ruta === "/perfil" ? "subir" : "abrir-perfil";
    b.setAttribute("aria-label", ruta === "/perfil" ? "Subir arriba" : u ? "Mi perfil" : "Mi perfil (sin cuenta)");
    const nueva = u ? fotoCuenta(u, 34) : `<span class="cabecera__perfil-vacio">${ICONO.persona}</span>`;
    if (b.dataset.pintado !== nueva) { b.innerHTML = nueva; b.dataset.pintado = nueva; }
  }
  function ajustarCabecera() {
    const { ruta } = rutaActual();
    const izq = $("#btn-izq");
    const filtros = $("#btn-filtros");
    const raiz = ["/", "/catalogo", "/favoritos"].includes(ruta);
    const secciones = $("#secciones"); if (secciones) secciones.hidden = !raiz;   // «Catálogo · Fragmentos» (F1), si la página la tiene
    $("#cabecera").dataset.vista = ruta === "/" ? "inicio" : ruta.split("/")[1] || "inicio";   // para los temas (calabazas solo en el inicio)
    izq.innerHTML = raiz ? ICONO.menu : ICONO.atras;
    izq.setAttribute("aria-label", raiz ? "Ajustes" : "Volver");
    const hayFiltros = !PERFIL && (ruta === "/" || ruta === "/catalogo");
    filtros.hidden = !hayFiltros;
    pintarAvatar();
    $$(".campo-buscar__filtro").forEach((b) => { b.outerHTML = botonFiltro(); });
    if (hayFiltros) {
      const n = (ruta === "/catalogo" && E.F ? activos(E.F) : 0) + (E.evitar.size ? 1 : 0);
      filtros.innerHTML = ICONO.filtro + (n ? `<span class="insignia" aria-hidden="true">${n}</span>` : "");
      filtros.setAttribute("aria-label", n ? `Filtros y avisos a evitar, ${n} activos` : "Filtros y avisos a evitar");
    }
  }

  function pintarTabs(ruta) {
    const t = (href, activa, icono, texto) => `<a class="tabs__enlace" href="${href}" ${activa ? 'aria-current="page"' : ""}><span class="tabs__icono">${icono}</span><span class="tabs__texto">${texto}</span></a>`;
    $("#tabs").innerHTML = t("#/", ruta === "/", ICONO.inicio, "Inicio")
      + t("#/catalogo", ruta === "/catalogo", ICONO.claqueta, "Series y películas")
      + t("#/favoritos", ruta === "/favoritos", ICONO.corazon.replace("<svg ", '<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" '), "Favoritos");
  }

  // La pantalla «Proponer una obra» solo se descarga cuando alguien la abre.
  const cargarProponer = () => (window.SafotecaProponer ? Promise.resolve() : (cargarProponer.p ||= new Promise((ok, mal) => {
    const s = document.createElement("script"); s.src = "js/proponer.js"; s.onload = ok;
    s.onerror = () => { cargarProponer.p = null; mal(); }; document.head.appendChild(s);
  })));

  // ---------- Estadísticas de visitas (GoatCounter: anónimas, sin cookies) ----------
  // Solo en la web oficial: PRE (/uat/) y las pruebas en local no cuentan. Cada pantalla de la app cuenta como una
  // página (/obra/229, /catalogo, /favoritos…). GoatCounter lee solo el ?ref= de la dirección (instagram, compartir…).
  const CONTAR = !!CFG.estadisticas && /(^|\.)lasafoteca\.com$/.test(location.hostname) && !location.pathname.startsWith("/uat/");
  let ultimaContada = "";
  function contarVisita(ruta, p) {
    if (!CONTAR) return;
    const path = ruta === "/favoritos" && p.has("ids") ? "/favoritos/compartida" : ruta;   // sin filtros ni ids
    if (path === ultimaContada) return;
    ultimaContada = path;
    const enviar = () => window.goatcounter && window.goatcounter.count && window.goatcounter.count({ path, title: document.title });
    if (window.goatcounter && window.goatcounter.count) { enviar(); return; }
    if (contarVisita.cargando) { contarVisita.pendiente = enviar; return; }
    contarVisita.cargando = true; contarVisita.pendiente = enviar;
    window.goatcounter = { no_onload: true };
    const s = document.createElement("script");
    s.async = true; s.src = "https://gc.zgo.at/count.js"; s.dataset.goatcounter = CFG.estadisticas;
    s.onload = () => contarVisita.pendiente && contarVisita.pendiente();
    document.head.appendChild(s);
  }

  // «Leer más» solo si la sinopsis no cabe en 5 líneas.
  function ajustarSinopsis() {
    const p = $("#sinopsis"); if (!p) return;
    if (p.scrollHeight > p.clientHeight + 4) p.nextElementSibling.hidden = false; else p.classList.remove("plegada");
  }
  function pintar(arriba = true) {
    const { ruta, p } = rutaActual();
    const vista = $("#vista");
    let titulo = CFG.nombre || "La Safoteca";
    let doc = titulo;
    if (ruta === "/catalogo") {
      E.F = filtrosDe(p);
      vista.innerHTML = vistaCatalogo(E.F);
      titulo = "Series y películas"; doc = titulo + " · " + doc;
      pintarResultados();
      if (E.abrirAlCargar) { const m = E.abrirAlCargar; E.abrirAlCargar = null; abrirHoja(m); }
    } else if (ruta === "/favoritos") {
      vista.innerHTML = vistaFavoritos(p); titulo = "Favoritos"; doc = titulo + " · " + doc;
    } else if (ruta === "/perfil" && PERFIL) {
      titulo = "Mi perfil"; doc = titulo + " · " + doc;
      cargarVotos();   // «Para ti» usa también las relacionadas colectivas
      vista.innerHTML = '<p class="cargando">Cargando…</p>';
      cargarPerfil().then(() => window.SafotecaPerfil.vista(vista, ctxPerfil()))
        .catch(() => { vista.innerHTML = '<div class="vacio"><p>No hemos podido cargar tu cuenta. Comprueba tu conexión.</p></div>'; });
    } else if (ruta === "/ajustes") {
      vista.innerHTML = vistaAjustes(); titulo = "Ajustes"; doc = titulo + " · " + doc;
    } else if (ruta === "/proponer" && CFG.proponer) {
      titulo = "Proponer una obra"; doc = titulo + " · " + doc;
      vista.innerHTML = '<p class="cargando">Cargando el formulario…</p>';
      cargarProponer().then(() => window.SafotecaProponer.pintar(vista, { CFG, OBRAS: E.obras }))
        .catch(() => { vista.innerHTML = '<div class="vacio"><p>No hemos podido cargar el formulario. Comprueba tu conexión.</p></div>'; });
    } else if (ruta === "/revision" && VOTAR) {
      titulo = "Revisión"; doc = titulo + " · " + doc;
      vista.innerHTML = '<p class="cargando">Cargando…</p>';
      cargarEtiquetas().then(() => window.SafotecaEtiquetas.revision(vista, ctxEtiquetas()))
        .catch(() => { vista.innerHTML = '<div class="vacio"><p>No hemos podido cargar la revisión. Comprueba tu conexión.</p></div>'; });
    } else if (ruta.startsWith("/obra/")) {
      cargarVotos();
      const id = parseInt(ruta.split("/")[2], 10);
      vista.innerHTML = vistaObra(id);
      ajustarSinopsis();
      if (VALORAR) leerMiValor(id);
      const o = E.porId.get(id);
      titulo = o ? o.titulo : "Ficha"; doc = titulo + " · " + doc;
    } else {
      vista.innerHTML = vistaInicio();
    }
    const tit = $("#titulo-vista");
    const pag = $("#titulo-pagina");
    const conLogo = ["/", "/catalogo", "/favoritos"].includes(ruta) || ruta.startsWith("/obra/");
    if (conLogo) {
      // En las pestañas principales se muestra siempre el logotipo (claro u oscuro según el tema);
      // en el inicio el h1 accesible ya existe en la vista, y en las otras dos el nombre de la pestaña
      // va a la derecha, antes del icono de filtros.
      // Con el tema de Navidad el logotipo lleva gorro de Papá Noel (img/tema/); el resto del año, el normal.
      const navidad = document.documentElement.getAttribute("data-tema") === "navidad";
      // El logotipo lleva al Inicio (si ya estás en él, sube arriba del todo).
      tit.innerHTML = `<a class="cabecera__inicio" href="#/" aria-label="La Safoteca, ir al inicio">`
        + `<img class="cabecera__logo cabecera__logo--claro" src="${navidad ? "img/tema/logo-navidad.webp" : "marca/logo-horizontal.svg"}" alt="">`
        + `<img class="cabecera__logo cabecera__logo--oscuro" src="${navidad ? "img/tema/logo-navidad-oscuro.webp" : "marca/logo-horizontal-oscuro.svg"}" alt=""></a>`;
      tit.firstChild.addEventListener("click", (ev) => {
        if (rutaActual().ruta === "/") { ev.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }
      });
      const sinNombre = PERFIL || ruta === "/" || ruta.startsWith("/obra/");   // en la ficha: flecha + logo, sin nombre de pestaña
      pag.hidden = sinNombre;
      pag.textContent = sinNombre ? "" : titulo;
    } else if (ruta === "/perfil") {
      // En Mi perfil, tocar el título sube arriba del todo (igual que tu foto y el botón «Subir» al bajar).
      tit.innerHTML = `<button class="cabecera__subir" type="button" data-accion="subir">${titulo}</button>`;
      pag.hidden = true; pag.textContent = "";
    } else {
      tit.textContent = titulo;
      pag.hidden = true; pag.textContent = "";
    }
    document.title = doc;
    contarVisita(ruta, p);
    pintarTabs(ruta);
    ajustarCabecera();
    pintarFlotante();
    if (arriba) { window.scrollTo(0, 0); vista.focus({ preventScroll: true }); }
    subirSegunScroll();
  }

  // ---------- Eventos ----------
  document.addEventListener("click", (e) => {
    const fav = e.target.closest("[data-fav]");
    if (fav) {
      const id = Number(fav.dataset.fav);
      // Con listas creadas, el corazón guarda en Favoritos (si aún no estaba) y abre la hoja para elegir listas.
      if (E.listas.length && E.favs.has(id)) { abrirHojaListas("obra", { obra: id }); return; }
      const on = !E.favs.has(id);
      if (on) E.favs.add(id); else E.favs.delete(id);
      guardar.escribir("favs", [...E.favs]);
      $$(`[data-fav="${id}"]`).forEach((b) => b.setAttribute("aria-pressed", String(on)));
      if (on && E.listas.length) { abrirHojaListas("obra", { obra: id }); return; }
      toast(on ? "Guardado en favoritos" : "Quitado de favoritos");
      if (rutaActual().ruta === "/favoritos" && !on) { const y = scrollY; pintar(false); scrollTo(0, y); }
      return;
    }
    const tipo = e.target.closest("[data-tipo]");
    if (tipo && E.F) { E.F.tipo = tipo.dataset.tipo; sincronizar(); if (hoja().open) actualizarPieHoja(); return; }

    const rel = e.target.closest("[data-rel]");
    if (rel) { alternar(E.F.rel, rel.dataset.rel); rel.setAttribute("aria-pressed", String(E.F.rel.includes(rel.dataset.rel))); sincronizar(); actualizarPieHoja(); return; }
    const gen = e.target.closest("[data-gen]");
    if (gen) { alternar(E.F.gen, gen.dataset.gen); gen.setAttribute("aria-pressed", String(E.F.gen.includes(gen.dataset.gen))); sincronizar(); actualizarPieHoja(); return; }
    const otros = e.target.closest("[data-otros]");
    if (otros) {
      E.F.otros = otros.checked;
      if (!otros.checked) E.F.plat = E.F.plat.filter((k) => !k.includes(" · "));
      sincronizar(); $("#chips-plat").innerHTML = chipsPlataforma(); actualizarPieHoja(); return;
    }
    const plat = e.target.closest("[data-plat]");
    if (plat) { alternar(E.F.plat, plat.dataset.plat); sincronizar(); $("#chips-plat").innerHTML = chipsPlataforma(); actualizarPieHoja(); return; }
    const tem = e.target.closest("[data-tem]");
    if (tem) { alternar(E.F.tem, tem.dataset.tem); sincronizar(); $("#chips-tem").innerHTML = chipsTematica($("#buscar-tem").value); actualizarPieHoja(); return; }

    const acc = e.target.closest("[data-accion]");
    if (acc) {
      switch (acc.dataset.accion) {
        case "borrar-busqueda": {
          clearTimeout(espera); E.F.q = ""; limpiarCampoBusqueda(); sincronizar();
          const b = $("#buscar"); b && b.focus({ preventScroll: true });
          break;
        }
        case "quitar-evitar": {
          E.evitar.clear(); guardar.escribir("evitar", []); E.evitarCambiado = true; refrescarNota(); ajustarCabecera();
          if (E.F && rutaActual().ruta === "/catalogo") pintarResultados();
          const campo = $("#buscar-aviso"); $("#lista-avisos").innerHTML = listaAvisos(campo ? campo.value : "");
          break;
        }
        case "abrir-evitar": abrirHoja("evitar"); break;
        case "cerrar-hoja": hoja().close(); break;
        case "prop-inicio": { const a = Number(acc.dataset.anio); cargarPerfil().then(() => window.SafotecaPerfil.propositos(a, ctxPerfil())).catch(() => toast("No se ha podido abrir. Comprueba tu conexión.")); break; }
        case "cerrar-prop-inicio": guardar.escribir("propositosCerrada", acc.dataset.anio); repintarPropInicio(); break;
        case "cerrar-campana": { const k = campana(); if (k) { E.campanaCerrada = k.c.id; guardar.escribir("campana", k.c.id); } pintar(false); break; }
        case "cerrar-intro": E.introVista = true; guardar.escribir("intro", true); pintar(false); break;
        case "quitar-filtros":
          clearTimeout(espera);
          E.F = filtrosDe(new URLSearchParams());
          if (E.evitar.size) { E.evitar.clear(); guardar.escribir("evitar", []); }
          sincronizar();
          limpiarCampoBusqueda();
          refrescarNota(); ajustarCabecera();
          if (hoja().open) abrirHoja("filtros");
          break;
        case "alternar-avisos": {
          const caja = $("#avisos-contenido"); const resumen = $("#avisos-resumen");
          const mostrar = caja.hidden;
          caja.hidden = !mostrar; resumen.hidden = mostrar;
          acc.setAttribute("aria-expanded", String(mostrar));
          acc.textContent = mostrar ? "Ocultar los avisos" : "Ver los avisos";
          break;
        }
        case "cuenta-entrar":
          // Con Firebase ya descargado, Google se abre en este mismo toque (si no, el móvil bloquea la ventana).
          if (cuenta && cuenta.entrar) { cuenta.entrar().catch(errorEntrar); break; }
          cargarCuenta().then(() => toast("Listo: pulsa «Continuar con Google»"))
            .catch(() => toast("No hemos podido conectar con Google. Comprueba tu conexión e inténtalo de nuevo."));
          break;
        case "compartir-obra": compartirObra(Number(acc.dataset.id)); break;
        case "abrir-perfil": abrirPerfil(); break;
        case "subir": window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); break;
        case "abrir-filtros":
          if (rutaActual().ruta === "/catalogo") abrirHoja("filtros");
          else { E.abrirAlCargar = "filtros"; location.hash = "#/catalogo"; }
          break;
        case "cambiar-valor": { const b = $("#bloque-valorar"); if (b) abrirCambiarValor(Number(b.dataset.obra)); break; }
        case "ir-valorar": {
          const b = $("#bloque-valorar"); if (!b) break;
          b.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
          setTimeout(() => { const c = $("#val-control"); if (c && c.tabIndex === 0) c.focus({ preventScroll: true }); }, 450);
          break;
        }
        case "sinopsis": case "tematicas": {
          const caja = $("#" + (acc.dataset.accion === "sinopsis" ? "sinopsis" : "tematicas"));
          const abierta = !caja.classList.toggle("plegada");
          acc.setAttribute("aria-expanded", String(abierta));
          acc.textContent = acc.dataset.accion === "sinopsis" ? (abierta ? "Leer menos" : "Leer más") : (abierta ? "Ver menos" : `Ver las ${acc.dataset.n}`);
          break;
        }
        case "info-temporadas": {
          const nota = $("#nota-temporadas");
          nota.hidden = !nota.hidden;
          acc.setAttribute("aria-expanded", String(!nota.hidden));
          break;
        }
        case "etiquetas-votar": abrirVotar(Number(acc.dataset.id), acc.dataset.evTipo === "a" ? "a" : "t"); break;
        case "etiqueta-duda": toast(`Varias personas creen que «${acc.dataset.nombre}» no encaja en esta obra. Lo estamos revisando.`, 4500); break;
        case "copiar-enlace": {
          const url = acc.dataset.url;
          const hecho = () => { toast("Enlace copiado"); if (hoja().open) hoja().close(); };
          if (navigator.clipboard) navigator.clipboard.writeText(url).then(hecho, () => toast(url)); else toast(url);
          break;
        }
        case "cuenta-hoja":
          if (conSesion()) abrirHojaCuenta(); else location.hash = "#/ajustes";
          break;
        case "cuenta-sincronizar":
          if (cuenta && cuenta.sincronizar) cuenta.sincronizar();
          break;
        case "cuenta-salir":
          if (cuenta && cuenta.salir) cuenta.salir().catch(() => toast("No hemos podido cerrar la sesión."));
          break;
        case "cuenta-borrar":
          if (acc.dataset.seguro) {
            acc.disabled = true; acc.textContent = "Borrando…";
            cuenta.borrarCuenta().catch(() => { toast("No hemos podido borrar la cuenta. Inténtalo de nuevo."); repintarCuenta(); });
          } else {
            acc.dataset.seguro = "1"; acc.textContent = "Pulsa otra vez: se borra todo lo guardado en tu cuenta";
            setTimeout(() => { if (acc.isConnected) { delete acc.dataset.seguro; acc.textContent = "Borrar mi cuenta y mis datos"; } }, 5000);
          }
          break;
        case "borrar-datos":
          if (acc.dataset.seguro) {
            guardar.borrar(); E.favs.clear(); E.evitar.clear(); E.listas = []; E.verAvisos = false; E.introVista = false;
            pintar(false); toast("Datos borrados de este dispositivo");
          } else {
            const antes = acc.textContent;
            acc.dataset.seguro = "1"; acc.textContent = "Pulsa otra vez para borrar";
            setTimeout(() => { if (acc.isConnected) { delete acc.dataset.seguro; acc.textContent = antes; } }, 4000);
          }
          break;
      }
      return;
    }
    if (e.target === hoja()) hoja().close(); // clic fuera de la hoja
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.matches("[data-evitar]")) {
      if (t.checked) E.evitar.add(t.dataset.evitar); else E.evitar.delete(t.dataset.evitar);
      guardar.escribir("evitar", [...E.evitar]);
      E.evitarCambiado = true; refrescarNota();
      if (E.F && rutaActual().ruta === "/catalogo") pintarResultados();
      actualizarPieHoja(); ajustarCabecera();
    } else if (t.id === "sel-edad") { E.F.edad = t.value; sincronizar(); actualizarPieHoja(); }
    else if (t.id === "ordenar") { E.F.orden = t.value; sincronizar(); }
    else if (t.id === "sw-final" && E.F) { E.F.final = t.checked ? "si" : ""; sincronizar(); actualizarPieHoja(); }
    else if (t.id === "sw-avisos") { E.verAvisos = t.checked; guardar.escribir("verAvisos", t.checked); }
  });

  let espera;
  const mostrarBorrar = (campo) => { const b = campo.parentElement.querySelector('[data-accion="borrar-busqueda"]'); if (b) b.hidden = !campo.value; };
  function limpiarCampoBusqueda() { const c = $("#buscar"); if (c) { c.value = ""; mostrarBorrar(c); } }
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "buscar") { mostrarBorrar(t); clearTimeout(espera); espera = setTimeout(() => { E.F.q = t.value.trim(); sincronizar(); }, 150); }
    else if (t.id === "buscar-aviso") $("#lista-avisos").innerHTML = listaAvisos(t.value);
    else if (t.id === "buscar-tem") $("#chips-tem").innerHTML = chipsTematica(t.value);
  });
  document.addEventListener("submit", (e) => {
    if (e.target.id === "form-buscar") { e.preventDefault(); document.activeElement.blur(); }
    else if (e.target.id === "form-buscar-inicio") {
      e.preventDefault();
      const q = $("#buscar-inicio").value.trim();
      document.activeElement.blur();
      location.hash = "#/catalogo" + (q ? "?q=" + encodeURIComponent(q) : "");
    }
  });

  // Si una imagen no carga, se muestra el hueco con el título.
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (img.tagName === "IMG" && img.classList.contains("poster")) {
      const d = document.createElement("div");
      d.className = "poster poster--vacio";
      d.style.setProperty("--tono", img.dataset.tono || "270");
      d.innerHTML = `<span>${esc(img.dataset.titulo || "")}</span>`;
      img.replaceWith(d);
    }
  }, true);

  $("#btn-izq").addEventListener("click", () => {
    const { ruta } = rutaActual();
    if (["/", "/catalogo", "/favoritos"].includes(ruta)) location.hash = "#/ajustes";
    else if (E.navegado) history.back();
    else location.hash = "#/catalogo";
  });
  $("#btn-filtros").addEventListener("click", () => {
    if (rutaActual().ruta === "/catalogo") abrirHoja("filtros");
    else { E.abrirAlCargar = "filtros"; location.hash = "#/catalogo"; }
  });
  hoja().addEventListener("close", () => {
    if (E.evitarCambiado || E.listasCambiado) { E.evitarCambiado = false; E.listasCambiado = false; const y = scrollY; pintar(false); scrollTo(0, y); }
    else ajustarCabecera();
  });
  window.addEventListener("hashchange", () => {
    if (!E.cargado) return; E.navegado = true; if (hoja().open) hoja().close();
    const c = $("#cajon"); if (c && c.open) c.close();
    pintar(true);
  });


  // ---------- Buscador flotante (ya está también en PRO) ----------
  const RAIZ_TABS = ["/", "/catalogo", "/favoritos"];
  function pintarFlotante() {
    const { ruta, p } = rutaActual();
    let f = $("#flotante");
    if (!RAIZ_TABS.includes(ruta)) { if (f) f.hidden = true; return; }
    if (!f) {
      f = document.createElement("div");
      f.id = "flotante"; f.className = "flotante";
      f.innerHTML = `<form role="search" id="form-flotante" class="flotante__panel" hidden>
          <label class="solo-lectores" for="buscar-flotante">Buscar por título o actriz</label>
          <input class="campo" id="buscar-flotante" type="search" placeholder="Buscar por título o actriz" autocomplete="off" enterkeyhint="search">
        </form>
        <button class="flotante__boton" id="btn-flotante" type="button" aria-label="Buscar" aria-expanded="false">${ICONO.lupa}</button>`;
      document.body.appendChild(f);
    }
    f.hidden = false; f.classList.remove("flotante--oculto");
    if (PERFIL) lupaSegunScroll();
    const campo = $("#buscar-flotante");
    campo.value = ruta === "/catalogo" ? (p.get("q") || "") : "";
  }
  function abrirFlotante(abrir) {
    const panel = $("#form-flotante"), btn = $("#btn-flotante");
    panel.hidden = !abrir; btn.setAttribute("aria-expanded", String(abrir));
    btn.innerHTML = abrir ? ICONO.cerrar : ICONO.lupa;
    btn.setAttribute("aria-label", abrir ? "Cerrar búsqueda" : "Buscar");
    if (abrir) $("#buscar-flotante").focus();
  }
  document.addEventListener("click", (e) => {
    if (e.target.closest("#btn-flotante")) abrirFlotante($("#form-flotante").hidden);
  });
  document.addEventListener("input", (e) => {
    if (e.target.id !== "buscar-flotante" || rutaActual().ruta !== "/catalogo") return;
    const c = $("#buscar");
    if (c) { c.value = e.target.value; c.dispatchEvent(new Event("input", { bubbles: true })); }
  });
  document.addEventListener("submit", (e) => {
    if (e.target.id !== "form-flotante") return;
    e.preventDefault();
    const q = $("#buscar-flotante").value.trim();
    document.activeElement.blur();
    abrirFlotante(false);
    if (rutaActual().ruta !== "/catalogo") { location.hash = "#/catalogo" + (q ? "?q=" + encodeURIComponent(q) : ""); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#form-flotante") && !$("#form-flotante").hidden) { abrirFlotante(false); $("#btn-flotante").focus(); } });
  // Navegación limpia: la lupa flotante solo aparece cuando el buscador de arriba ya no se ve
  // (en Favoritos, que no tiene buscador, al bajar un poco).
  function lupaSegunScroll() {
    const f = $("#flotante"); if (!f || f.hidden || !$("#form-flotante").hidden) return;
    const campo = $("#buscar-inicio") || $("#buscar"), cab = $("#cabecera");
    const tope = cab ? cab.getBoundingClientRect().bottom : 0;
    const arriba = campo ? campo.getBoundingClientRect().bottom > tope : scrollY < 200;
    f.classList.toggle("flotante--oculto", arriba);
  }
  // Mi perfil: al bajar más de media pantalla aparecen tu foto arriba a la derecha y el botón «Subir»; los dos suben.
  E.perfilAbajo = false;
  function subirSegunScroll() {
    const enPerfil = rutaActual().ruta === "/perfil", abajo = enPerfil && scrollY > innerHeight * 0.6;
    let s = $("#btn-subir");
    if (enPerfil && !s) {
      s = document.createElement("button");
      s.id = "btn-subir"; s.type = "button"; s.className = "subir"; s.dataset.accion = "subir"; s.hidden = true;
      s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>Subir`;
      s.setAttribute("aria-label", "Subir arriba");
      document.body.appendChild(s);
    }
    if (s) s.hidden = !abajo;
    if (abajo !== E.perfilAbajo) { E.perfilAbajo = abajo; pintarAvatar(); }
  }
  let yPrev = 0;
  window.addEventListener("scroll", () => {
    subirSegunScroll();
    if (PERFIL) { lupaSegunScroll(); return; }
    const f = $("#flotante"); if (!f || f.hidden || !$("#form-flotante").hidden) return;
    const y = scrollY;
    if (y > yPrev + 8 && y > 120) f.classList.add("flotante--oculto");
    else if (y < yPrev - 8) f.classList.remove("flotante--oculto");
    yPrev = y;
  }, { passive: true });

  // ---------- Arranque ----------
  async function cargar() {
    try {
      const [a, b] = await Promise.all([fetch("data/obras.json"), fetch("data/catalogos.json")]);
      if (!a.ok || !b.ok) throw new Error("respuesta no válida");
      const datos = await a.json();
      E.cat = await b.json();
      E.meta = datos.meta || {};
      E.obras = datos.obras.map((o) => ({
        ...o,
        _h: norm([o.titulo, o.titulo_original, o.titulo_latam, ...o.actrices, ...o.directores].filter(Boolean).join(" ")),
      }));
      E.porId = new Map(E.obras.map((o) => [o.id, o]));
      const contar = (campo) => { const m = new Map(); E.obras.forEach((o) => new Set(o[campo]).forEach((n) => m.set(n, (m.get(n) || 0) + 1))); return m; };
      E.nAct = contar("actrices"); E.nDir = contar("directores");
      E.cargado = true;
      pintar(false);
      bienvenida();
      if (VALORAR) cargarVotos();   // medias de las tarjetas
      // quien ya entró con su cuenta en este dispositivo: se recupera la sesión sin frenar la primera pintura
      if (CUENTA && guardar.leer("cuenta", false)) setTimeout(() => cargarCuenta().catch(() => {}), 1200);
    } catch {
      $("#vista").innerHTML = `<div class="vacio"><p>No hemos podido cargar el catálogo. Comprueba tu conexión e inténtalo de nuevo.</p>
        <button class="boton" type="button" id="reintentar">Reintentar</button></div>`;
      $("#reintentar").addEventListener("click", () => { $("#vista").innerHTML = '<p class="cargando">Cargando el catálogo…</p>'; cargar(); });
    }
  }

  eventosListas();
  pintarTabs(rutaActual().ruta);
  ajustarCabecera();
  cargar();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => { /* sin modo sin conexión */ }));
  }
})();
