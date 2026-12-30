/**
 * La Safoteca · servicio de «Proponer una obra» (la pantalla #/proponer de la web)
 *
 * Hace dos cosas, sin coste:
 *   1. Busca en TMDB (The Movie Database) para rellenar solos los datos de una serie o película.
 *      La clave de TMDB se guarda aquí, no en la web, así nadie puede copiarla del código público.
 *   2. Recibe las propuestas, comprueba que vienen de una cuenta de Google y las añade como una fila
 *      más de la hoja de respuestas del formulario (mismas columnas), así que el importador no cambia.
 *
 * Instalación (una sola vez):
 *   - Se pega en la hoja de RESPUESTAS del formulario: Extensiones → Apps Script.
 *   - Propiedades del script (Configuración del proyecto): TMDB_TOKEN, CLIENT_ID y PROPONENTES_CLAVE.
 *
 * Quién ha propuesto (para dejar proponer temáticas y avisos nuevos en la web): al recibir una propuesta se apunta en
 * la pestaña «Proponentes» una huella (SHA-256) del identificador de la cuenta de Google, nunca el correo. El recuento
 * de cada noche (tools/contar_votos.py) pide esa lista con ?accion=proponentes&clave=PROPONENTES_CLAVE (la misma clave
 * está en el secreto PROPONENTES_CLAVE de GitHub) y da permiso a quien además ha valorado 5 obras.
 * Además, la pestaña oculta «Propuestas» guarda huella, obra de TMDB y fecha de cada propuesta (tampoco correos): así el
 * recuento cuenta cuántas obras propuestas por cada cuenta ya están en el catálogo (propósito «Colaboradora del año»).
 * Al cambiar este código: Implementar → Gestionar implementaciones → editar → Versión: «Nueva versión» (así no cambia
 * la dirección que usa la web).
 *   - Implementar → Nueva implementación → Aplicación web · Ejecutar como: Yo · Acceso: Cualquier usuario.
 */
const MAX_POR_DIA = 15;            // propuestas por cuenta y día (protección contra abusos)
const CACHE_SEG = 6 * 60 * 60;     // las respuestas de TMDB se guardan 6 horas

/* ===================== GET: búsquedas en TMDB ===================== */
function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.accion === "buscar") return json(buscar(p.q || ""));
    if (p.accion === "enlace") return json(porEnlace(p.url || ""));
    if (p.accion === "detalle") return json(detalle(p.tipo, p.id));
    if (p.accion === "proponentes") return json(proponentes(p.clave || ""));
    return json({ ok: true, servicio: "La Safoteca · proponer obra" });
  } catch (err) {
    return json({ error: String((err && err.message) || err) });
  }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function tmdb(ruta, params) {
  const clave = PropertiesService.getScriptProperties().getProperty("TMDB_TOKEN");
  if (!clave) throw new Error("Falta la propiedad TMDB_TOKEN");
  const todos = Object.assign({ language: "es-ES" }, params || {});
  const cabeceras = { accept: "application/json" };
  if (clave.length > 60) cabeceras.Authorization = "Bearer " + clave;   // token de lectura (v4)
  else todos.api_key = clave;                                           // clave corta (v3)
  const qs = Object.keys(todos).map(k => k + "=" + encodeURIComponent(todos[k])).join("&");
  const url = "https://api.themoviedb.org/3" + ruta + "?" + qs;
  const cache = CacheService.getScriptCache();
  const k = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, ruta + "?" + qs.replace(/api_key=[^&]*/, "")));
  const guardado = cache.get(k);
  if (guardado) return JSON.parse(guardado);
  const r = UrlFetchApp.fetch(url, { headers: cabeceras, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error("TMDB respondió " + r.getResponseCode());
  const txt = r.getContentText();
  if (txt.length < 95000) cache.put(k, txt, CACHE_SEG);
  return JSON.parse(txt);
}

const anioDe = f => (f && /^\d{4}/.test(f)) ? parseInt(f.slice(0, 4), 10) : null;
const posterDe = (ruta, ancho) => ruta ? "https://image.tmdb.org/t/p/" + (ancho || "w342") + ruta : "";

function buscar(q) {
  q = String(q).trim().slice(0, 120);
  if (q.length < 2) return { resultados: [] };
  const d = tmdb("/search/multi", { query: q, include_adult: "false" });
  const resultados = (d.results || [])
    .filter(x => x.media_type === "movie" || x.media_type === "tv")
    .slice(0, 10)
    .map(x => ({
      tipo: x.media_type === "tv" ? "serie" : "pelicula",
      id: x.id,
      titulo: x.title || x.name || "",
      original: x.original_title || x.original_name || "",
      anio: anioDe(x.release_date || x.first_air_date),
      poster: posterDe(x.poster_path, "w154"),
    }));
  return { resultados };
}

function porEnlace(url) {
  url = String(url).trim();
  let m = url.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i);
  if (m) return detalle(m[1] === "tv" ? "serie" : "pelicula", m[2]);
  m = url.match(/\b(tt\d{5,10})\b/i);
  if (m) {
    const d = tmdb("/find/" + m[1].toLowerCase(), { external_source: "imdb_id" });
    if (d.movie_results && d.movie_results.length) return detalle("pelicula", d.movie_results[0].id);
    if (d.tv_results && d.tv_results.length) return detalle("serie", d.tv_results[0].id);
    return { error: "No encuentro esa obra en TMDB a partir del enlace de IMDb. Prueba a buscarla por el título." };
  }
  if (/letterboxd\.com/i.test(url)) return { error: "letterboxd" };
  return { error: "Ese enlace no es de IMDb ni de TMDB. Prueba a buscar por el título." };
}

/* ---------- Alfabeto latino ----------
   La Safoteca guarda nombres y títulos en letras latinas (es lo que la gente busca). Si TMDB los da en
   otra escritura (tailandés, coreano, japonés…), buscamos su versión latina entre los nombres alternativos. */
function noLatino(s) {
  const letras = String(s || "").match(/\p{L}/gu) || [];
  return letras.some(ch => !/\p{Script=Latin}/u.test(ch));
}
const primeraLatina = lista => (lista || []).map(x => String(x || "").trim()).filter(x => x && !noLatino(x))[0] || "";

function nombrePersona(p) {
  if (!noLatino(p.name)) return p.name;
  try {
    const d = tmdb("/person/" + p.id, { language: "en-US", append_to_response: "translations" });
    const trad = ((d.translations && d.translations.translations) || [])
      .filter(t => t.iso_639_1 === "en" || t.iso_639_1 === "es").map(t => t.data && t.data.name);
    return primeraLatina([d.name].concat(trad, d.also_known_as || [])) || p.name;
  } catch (e) {
    return p.name;
  }
}

function traduccion(d, idioma, pais) {
  const ts = (d.translations && d.translations.translations) || [];
  const t = ts.filter(x => x.iso_639_1 === idioma && (!pais || x.iso_3166_1 === pais))[0];
  return t ? { titulo: (t.data.title || t.data.name || "").trim(), sinopsis: (t.data.overview || "").trim() } : { titulo: "", sinopsis: "" };
}

function detalle(tipo, id) {
  id = String(id).replace(/\D/g, "");
  if (!id) throw new Error("Falta el identificador");
  const serie = tipo === "serie";
  const d = tmdb((serie ? "/tv/" : "/movie/") + id, { append_to_response: "credits,external_ids,watch/providers,translations,alternative_titles" });

  // Títulos: el original en letras latinas (romanización → inglés → otro latino → el que haya)
  const original = d.original_title || d.original_name || "";
  const alt = ((d.alternative_titles && (d.alternative_titles.titles || d.alternative_titles.results)) || []);
  const es = traduccion(d, "es", "ES"), esLat = traduccion(d, "es", ""), en = traduccion(d, "en", "US"), enAlg = traduccion(d, "en", "");
  let tituloOriginal = original;
  if (noLatino(original)) {
    tituloOriginal = primeraLatina(alt.filter(a => /roman|romaji|latin/i.test(a.type || "")).map(a => a.title))
      || primeraLatina([en.titulo, enAlg.titulo])
      || primeraLatina(alt.filter(a => a.iso_3166_1 === "US" || a.iso_3166_1 === "GB").map(a => a.title))
      || primeraLatina(alt.map(a => a.title))
      || original;
  }
  // Título en España: español → inglés (si es igual al original, se deja vacío)
  let tituloEs = primeraLatina([es.titulo, esLat.titulo]) || primeraLatina([en.titulo, enAlg.titulo]);
  if (tituloEs === tituloOriginal) tituloEs = "";
  // Sinopsis: español de España → otro español → inglés (avisando)
  let sinopsis = es.sinopsis || (d.overview || "").trim() || esLat.sinopsis, sinopsisIdioma = "es";
  if (!sinopsis) { sinopsis = en.sinopsis || enAlg.sinopsis; sinopsisIdioma = sinopsis ? "en" : ""; }

  const reparto = ((d.credits && d.credits.cast) || []);
  const actrices = reparto.filter(p => p.gender === 1).slice(0, 6).map(nombrePersona);
  const equipo = ((d.credits && d.credits.crew) || []);
  let direccion = serie ? (d.created_by || []) : [];
  if (!direccion.length) direccion = equipo.filter(p => p.job === "Director");
  direccion = direccion.slice(0, 4).map(nombrePersona);
  const paises = serie ? (d.origin_country || []) : (d.production_countries || []).map(c => c.iso_3166_1);
  const prov = (d["watch/providers"] && d["watch/providers"].results && d["watch/providers"].results.ES) || {};
  const plataformas = [];
  ["flatrate", "free", "ads"].forEach(k => (prov[k] || []).forEach(p => { if (plataformas.indexOf(p.provider_name) < 0) plataformas.push(p.provider_name); }));
  const imdb = d.external_ids && d.external_ids.imdb_id;
  const terminada = serie && /Ended|Canceled/i.test(d.status || "");
  return {
    tipo: serie ? "serie" : "pelicula",
    tmdb: id,
    titulo: tituloEs,
    original: tituloOriginal,
    original_escritura: tituloOriginal !== original ? original : "",
    anio: anioDe(d.release_date || d.first_air_date),
    anio_fin: terminada ? anioDe(d.last_air_date) : null,
    temporadas: serie ? (d.number_of_seasons || null) : null,
    paises: paises.slice(0, 3),
    sinopsis: sinopsis,
    sinopsis_idioma: sinopsisIdioma,
    generos: (d.genres || []).map(g => g.name),
    direccion: direccion,
    actrices: actrices,
    plataformas_es: plataformas,
    poster: posterDe(d.poster_path, "w780"),
    info: imdb ? "https://www.imdb.com/title/" + imdb + "/" : "https://www.themoviedb.org/" + (serie ? "tv/" : "movie/") + id,
    letterboxd: serie ? "" : "https://letterboxd.com/tmdb/" + id + "/",
  };
}

/* ===================== POST: recibir una propuesta ===================== */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const cuerpo = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (cuerpo.web) return json({ ok: true });                   // casilla trampa rellena: es un robot
    const cuenta = cuentaGoogle(cuerpo.credencial);
    const email = cuenta && cuenta.email;
    if (!email) return json({ error: "No se ha podido comprobar tu cuenta de Google. Vuelve a entrar." });
    const d = cuerpo.datos || {};
    if (!limpio(d["Título original"]) || !limpio(d["Tipo"])) return json({ error: "Faltan el tipo o el título original." });

    lock.waitLock(20000);
    const props = PropertiesService.getScriptProperties();
    const hoy = Utilities.formatDate(new Date(), "Europe/Madrid", "yyyyMMdd");
    const kCuenta = "envios_" + hoy + "_" + Utilities.base64EncodeWebSafe(email);
    const n = parseInt(props.getProperty(kCuenta) || "0", 10);
    if (n >= MAX_POR_DIA) return json({ error: "Has enviado muchas propuestas hoy. Vuelve a intentarlo mañana." });

    const hoja = hojaRespuestas();
    const extra = ["Otras temáticas (separadas por comas)", "Otros avisos (separados por comas)", "Origen", "TMDB"];
    let cab = hoja.getRange(1, 1, 1, hoja.getLastColumn()).getValues()[0].map(String);
    extra.forEach(c => { if (cab.map(norm).indexOf(norm(c)) < 0) { hoja.getRange(1, cab.length + 1).setValue(c); cab.push(c); } });

    const valores = Object.assign({}, d, {
      "Origen": "web",
      "TMDB": limpio(cuerpo.tmdb),
    });
    const usadas = {};
    const fila = cab.map(h => {
      const k = norm(h);
      if (k === "timestamp" || k === "marca temporal") return new Date();
      if (k === "email address" || k === "direccion de correo electronico") return email;
      for (const prefijo of ["tematica", "aviso", "genero"]) {
        if (k.indexOf(prefijo) === 0) {                     // la primera columna del grupo lleva todo
          if (usadas[prefijo]) return "";
          usadas[prefijo] = true;
          return limpio(valores[{ tematica: "Temática", aviso: "Aviso", genero: "Género" }[prefijo]]);
        }
      }
      const clave = Object.keys(valores).filter(x => norm(x) === k)[0];
      return clave ? limpio(valores[clave]) : "";
    });
    hoja.appendRow(fila);
    props.setProperty(kCuenta, String(n + 1));
    try { apuntarProponente(cuenta.sub, limpio(cuerpo.tmdb)); } catch (_) { /* no impide guardar la propuesta */ }
    return json({ ok: true });
  } catch (err) {
    return json({ error: "No se ha podido guardar: " + String((err && err.message) || err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Comprueba con Google que la credencial (ID token) es buena, es para esta web y tiene el correo verificado. */
function cuentaGoogle(credencial) {
  if (!credencial) return null;
  const cliente = PropertiesService.getScriptProperties().getProperty("CLIENT_ID");
  const r = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credencial), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return null;
  const t = JSON.parse(r.getContentText());
  const emisor = t.iss === "accounts.google.com" || t.iss === "https://accounts.google.com";
  if (!emisor || t.aud !== cliente || String(t.email_verified) !== "true") return null;
  if (parseInt(t.exp, 10) * 1000 < Date.now()) return null;
  return { email: t.email, sub: String(t.sub || "") };
}

/* ===================== Proponentes (huellas, sin correos) ===================== */
function huella(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8)
    .map(b => ("0" + ((b + 256) % 256).toString(16)).slice(-2)).join("");
}
function hojaProponentes() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  let h = libro.getSheetByName("Proponentes");
  if (!h) { h = libro.insertSheet("Proponentes"); h.appendRow(["huella"]); h.hideSheet(); }
  return h;
}
/* Pestaña oculta «Propuestas»: huella, obra de TMDB («tv/123» o «movie/456») y fecha de cada propuesta, sin correos.
   Con ella el recuento de cada noche sabe cuántas obras propuestas por cada cuenta ya están en el catálogo (propósito
   «Colaboradora del año»). */
function hojaPropuestas() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  let h = libro.getSheetByName("Propuestas");
  if (!h) { h = libro.insertSheet("Propuestas"); h.appendRow(["huella", "tmdb", "fecha"]); h.hideSheet(); }
  return h;
}
function apuntarProponente(sub, tmdb) {
  if (!sub) return;
  const h = hojaProponentes(), x = huella(sub);
  const ya = h.getRange(1, 1, Math.max(1, h.getLastRow()), 1).getValues().some(f => f[0] === x);
  if (!ya) h.appendRow([x]);
  if (/^(tv|movie)\/\d+$/.test(tmdb || "")) hojaPropuestas().appendRow([x, tmdb, Utilities.formatDate(new Date(), "Europe/Madrid", "yyyy-MM-dd")]);
}
/* Lista de huellas para el recuento nocturno; solo con la clave. */
function proponentes(clave) {
  const buena = PropertiesService.getScriptProperties().getProperty("PROPONENTES_CLAVE");
  if (!buena || clave !== buena) return { error: "No autorizado" };
  const h = hojaProponentes();
  const filas = h.getLastRow() > 1 ? h.getRange(2, 1, h.getLastRow() - 1, 1).getValues() : [];
  const hp = hojaPropuestas();
  const props = hp.getLastRow() > 1 ? hp.getRange(2, 1, hp.getLastRow() - 1, 3).getValues() : [];
  return {
    huellas: filas.map(f => String(f[0])).filter(x => /^[0-9a-f]{64}$/.test(x)),
    propuestas: props.map(f => ({ h: String(f[0]), tmdb: String(f[1]), fecha: f[2] instanceof Date ? Utilities.formatDate(f[2], "Europe/Madrid", "yyyy-MM-dd") : String(f[2]) }))
      .filter(p => /^[0-9a-f]{64}$/.test(p.h) && /^(tv|movie)\/\d+$/.test(p.tmdb)),
  };
}

/* La pestaña de respuestas: la que tiene las columnas «Tipo» y «Título original». */
function hojaRespuestas() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  for (const h of libro.getSheets()) {
    if (h.getLastColumn() < 2) continue;
    const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0].map(norm);
    if (cab.indexOf("tipo") >= 0 && cab.indexOf("titulo original") >= 0) return h;
  }
  throw new Error("No encuentro la pestaña de respuestas (con las columnas Tipo y Título original)");
}

function norm(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
function limpio(v) {
  return String(v == null ? "" : v).trim().slice(0, 5000);
}

/* Para probar desde el editor: Ejecutar → probarTMDB (mira el registro). */
function probarTMDB() {
  console.log(JSON.stringify(buscar("Gap the series")).slice(0, 500));
  console.log(JSON.stringify(detalle("serie", 155513)).slice(0, 900));
  console.log(JSON.stringify(porEnlace("https://www.imdb.com/title/tt0115736/")).slice(0, 800));
}
