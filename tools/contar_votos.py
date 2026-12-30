#!/usr/bin/env python3
"""Cuenta los votos de temáticas y avisos (opción B3) y escribe data/votos.json para las fichas.

Lo lanza cada noche la acción «Publicar web» (pages.yml) para PRO y para PRE. Lee de Firestore:
    entornos/{pro|pre}/sugerencias/{obra}_{uid}   votos de cada persona (encaja, sobra, nuevas)
    entornos/{pro|pre}/revision/{obra}            decisiones del equipo (quitar, mantener, añadir, descartar)
y escribe SOLO recuentos (nunca quién ha votado):
    {"generado": "...", "obras": {"229": {
        "t":  {"Época": [encaja, sobra]},      temáticas que la ficha ya tiene
        "a":  {"Violencia": [encaja, sobra]},  avisos que la ficha ya tiene
        "st": {"Fotografía": 3},               temáticas que la gente echa en falta
        "sa": {...},                           avisos que la gente echa en falta
        "q":  ["t:Época"]                      el equipo decidió que se quedan: ya no salen «en duda»
        "v":  [4.5, 23]                        valoración con liras: media (0,5 a 5, un decimal) y nº de valoraciones
        "p":  [[92, 12], [36, 7]]              «a quien le gustó esta, también le gustó…»: obras que han valorado
                                               bien (3,5 liras o más) las mismas personas, y cuántas son
    }}}
También lee entornos/{pro|pre}/valoraciones/{obra}_{uid} (puntos de 1 a 10 = media lira a 5 liras).
Los pares «p» solo se publican con al menos 5 personas en común (MIN_PERSONAS_PAR): así nadie puede deducir qué ha
valorado una persona concreta. La web los mezcla con las obras relacionadas por contenido (config.js →
relacionadasColectivas); con pocas valoraciones no sale ningún par y todo se ve como siempre.
Una sugerencia que NO está en la lista de temáticas o avisos solo se publica si la han escrito al menos
2 personas distintas (así nadie puede colar un texto suyo en la web); el equipo las ve todas en #/revision.
Los umbrales de «confirmada» y «en duda» no se aplican aquí: están en config.js (votarEtiquetas).

Límites contra abusos (reglas de Firestore + web, config.js → votarEtiquetas):
  - publico/catalogo {claves: ["t:Nombre", "a:Nombre", ...]}: temáticas y avisos de las listas aceptadas. Cualquiera
    puede sugerir uno de estos para una obra.
  - confianza/{uid} {propuso, valoraciones, nuevas, obras}: quién puede sugerir temáticas o avisos que NO están en las listas
    (texto propio): haber enviado al menos una obra con «Proponer» y haber valorado al menos 5 obras. Lo de proponer
    sale del Apps Script de «Proponer» (?accion=proponentes, con el secreto PROPONENTES_CLAVE): huellas SHA-256 del
    identificador de la cuenta de Google, que se cruzan con las cuentas de Firebase Auth. Sin ese secreto, nadie
    tiene permiso (se puede seguir eligiendo de las listas).
    «obras» = {"2027": n}: cuántas obras propuestas por esa persona (lista «propuestas» del mismo Apps Script, con
    huella, TMDB y fecha) ya están en el catálogo, por año de la propuesta. Lo usa el propósito «Colaboradora del año».

Credenciales: variable de entorno FIREBASE_VOTOS con el JSON de una cuenta de servicio de Firebase
(secreto del repositorio). Sin ella, el programa no hace nada y la web se ve como siempre.

Uso:
  python tools/contar_votos.py --entorno pre --web web/uat
  python tools/contar_votos.py --entorno pro --web web
  python tools/contar_votos.py --prueba votos_prueba.json --web web     (sin Firestore: para probar la cuenta)
"""
import argparse, json, os, re, sys, unicodedata
from datetime import datetime, timezone
from pathlib import Path

MIN_PERSONAS_NUEVA = 2
# Igual que js/etiquetas.js: empieza por letra o número; luego letras, números, espacios y signos básicos; máx. 40.
# Lo que no cumple esto (por ejemplo, algo escrito saltándose la web) se ignora.
VALIDO = re.compile(r"^[^\W_](?:[^\W_]|[ '’.,:;()¡!¿?/&+\-]){0,39}$")


def clave_valida(k):
    return isinstance(k, str) and len(k) > 2 and k[0] in "ta" and k[1] == ":" and bool(VALIDO.match(k[2:]))


def sin(s):
    s = unicodedata.normalize("NFD", str(s or "")).lower()
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^\w]+", " ", s).replace("_", " ").strip()


def nk(k):
    return k[:2] + sin(k[2:])


def contar(sugerencias, revisiones, obras, catalogos):
    """sugerencias: lista de dicts {obra, encaja, sobra, nuevas}; revisiones: {obra_id: {decisiones, nombres}};
    obras: lista de obras de obras.json; catalogos: catalogos.json. Devuelve el dict de votos.json["obras"]."""
    por_id = {o["id"]: o for o in obras}
    nombre = lambda x: x if isinstance(x, str) else (x or {}).get("nombre", "")   # los avisos vienen como {nombre, categoria}
    cat = {"t": {sin(nombre(n)) for n in catalogos.get("tematicas", [])}, "a": {sin(nombre(n)) for n in catalogos.get("avisos", [])}}
    grupos = {}
    for d in sugerencias:
        o = por_id.get(d.get("obra"))
        if not o:
            continue
        tags = {"t": {sin(n): n for n in o.get("tematicas", [])}, "a": {sin(a["nombre"]): a["nombre"] for a in o.get("avisos", [])}}
        g = grupos.setdefault(o["id"], {"tags": tags, "items": {}, "personas": {}})

        def item(k):
            # vale si cumple el formato o si es una etiqueta de las listas aceptadas («"Cosas de chicas"»)
            if not (clave_valida(k) or (isinstance(k, str) and k[1:2] == ":" and k[:1] in "ta" and sin(k[2:]) in cat[k[0]])):
                return None
            clave = nk(k)
            if clave not in g["items"]:
                actual = tags[k[0]].get(sin(k[2:]))
                g["items"][clave] = {"tipo": k[0], "en": bool(actual), "nombre": actual or k[2:], "si": 0, "no": 0,
                                     "pide": 0, "formas": {}}
            return g["items"][clave]

        for k in d.get("encaja") or []:
            x = item(k)
            if x and x["en"]:
                x["si"] += 1
        for k in d.get("sobra") or []:
            x = item(k)
            if x and x["en"]:
                x["no"] += 1
        for k in d.get("nuevas") or []:
            x = item(k)
            if not x:
                continue
            if x["en"]:
                x["si"] += 1                      # ya está en la ficha: cuenta como que encaja
            else:
                x["pide"] += 1
                x["formas"][k[2:]] = x["formas"].get(k[2:], 0) + 1

    salida = {}
    for oid, g in grupos.items():
        rev = (revisiones.get(oid) or {}).get("decisiones") or {}
        r = {}
        for clave, x in g["items"].items():
            dec = rev.get(clave, "")
            if x["en"]:
                if x["si"] or x["no"]:
                    r.setdefault(x["tipo"], {})[x["nombre"]] = [x["si"], x["no"]]
                if dec == "mantener":
                    r.setdefault("q", []).append(f'{x["tipo"]}:{x["nombre"]}')
            elif x["pide"] and dec not in ("descartar", "quitar"):
                en_lista = sin(x["nombre"]) in cat[x["tipo"]]
                if en_lista or x["pide"] >= MIN_PERSONAS_NUEVA:
                    nombre = sorted(x["formas"].items(), key=lambda f: (-f[1], not f[0][:1].isupper(), f[0]))[0][0]
                    r.setdefault("s" + x["tipo"], {})[nombre] = x["pide"]
        if r:
            salida[str(oid)] = r
    return salida


def contar_valoraciones(valoraciones, obras):
    """{obra_id: [media en liras con un decimal, nº de valoraciones]} solo de obras que existen y puntos 1–10."""
    ids = {o["id"] for o in obras}
    suma = {}
    for d in valoraciones:
        o, p = d.get("obra"), d.get("puntos")
        if o in ids and isinstance(p, int) and 1 <= p <= 10:
            s = suma.setdefault(o, [0, 0]); s[0] += p; s[1] += 1
    return {o: [round(s / n / 2, 1), n] for o, (s, n) in suma.items()}


MIN_PERSONAS_PAR = 5     # privacidad: nunca menos de 5 personas detrás de un par publicado
MAX_PARES = 30           # como mucho 30 obras por ficha (las que más personas comparten)
GUSTA = 7                # «le gustó»: 3,5 liras o más (7 puntos de 10)


def contar_pares(valoraciones, obras, minimo=MIN_PERSONAS_PAR):
    """{obra_id: [[otra_obra, nº de personas a las que les gustaron las dos], ...]} con al menos «minimo» personas."""
    ids = {o["id"] for o in obras}
    gustos = {}
    for d in valoraciones:
        o, p, u = d.get("obra"), d.get("puntos"), d.get("uid")
        if u and o in ids and isinstance(p, int) and p >= GUSTA:
            gustos.setdefault(u, set()).add(o)
    juntas = {}
    for obras_u in gustos.values():
        lista = sorted(obras_u)
        for i, a in enumerate(lista):
            for b in lista[i + 1:]:
                juntas[(a, b)] = juntas.get((a, b), 0) + 1
    res = {}
    for (a, b), n in juntas.items():
        if n >= max(minimo, MIN_PERSONAS_PAR):
            res.setdefault(a, []).append([b, n]); res.setdefault(b, []).append([a, n])
    return {o: sorted(l, key=lambda x: (-x[1], x[0]))[:MAX_PARES] for o, l in res.items()}


def leer_firestore(entorno):
    import firebase_admin
    from firebase_admin import credentials, firestore
    datos = json.loads(os.environ["FIREBASE_VOTOS"])
    # Seguro: la clave de PRE no puede escribir en PRO ni al revés (cada entorno tiene su proyecto de Firebase).
    proyecto = datos.get("project_id", "")
    if (entorno == "pre") != proyecto.endswith("-pre"):
        raise SystemExit(f"La clave es del proyecto «{proyecto}», que no es el de {entorno.upper()}: no se cuenta nada.")
    print(f"Firebase: proyecto {proyecto} (entorno {entorno})")
    cred = credentials.Certificate(datos)
    app = firebase_admin.initialize_app(cred, name=f"votos-{entorno}")
    db = firestore.client(app)
    base = db.collection("entornos").document(entorno)
    sug = [d.to_dict() for d in base.collection("sugerencias").stream()]
    rev = {}
    for d in base.collection("revision").stream():
        if d.id.isdigit():
            rev[int(d.id)] = d.to_dict()
    val = [d.to_dict() for d in base.collection("valoraciones").stream()]
    return sug, rev, base, val, app


def publicar_ids(base, obras):
    """Lista de obras que existen: las reglas de Firestore solo dejan votar obras de esta lista."""
    base.collection("publico").document("obras").set({"ids": sorted(o["id"] for o in obras)})


def claves_catalogo(catalogos):
    """«t:Nombre» y «a:Nombre» de las listas aceptadas, tal como las escribe la web."""
    nombre = lambda x: x if isinstance(x, str) else (x or {}).get("nombre", "")
    return sorted({f"t:{nombre(n)}" for n in catalogos.get("tematicas", [])} | {f"a:{nombre(n)}" for n in catalogos.get("avisos", [])})


VALORACIONES_PARA_NUEVAS = 5


def calcular_confianza(val, propusieron, obras=None):
    """{uid: {propuso, valoraciones, nuevas, obras}} para quien ha valorado algo o ha propuesto una obra.
    obras: {uid: {"2027": n}} (obras propuestas que ya están en el catálogo)."""
    obras = obras or {}
    n = {}
    for d in val:
        u = d.get("uid")
        if u and isinstance(d.get("puntos"), int) and d["puntos"] >= 1:
            n[u] = n.get(u, 0) + 1
    res = {}
    for u in set(n) | set(propusieron):
        p, v = u in propusieron, n.get(u, 0)
        res[u] = {"propuso": p, "valoraciones": v, "nuevas": p and v >= VALORACIONES_PARA_NUEVAS, "obras": obras.get(u, {})}
    return res


def obras_aceptadas(propuestas, uid_de, en_catalogo):
    """{uid: {"AAAA": n}}: obras distintas propuestas por cada cuenta que ya están en el catálogo.
    propuestas: [{"h": huella, "tmdb": "tv/123" | "movie/456", "fecha": "AAAA-MM-DD..."}]; uid_de: {huella: uid};
    en_catalogo: conjunto de "tv/123"/"movie/456". Si una obra se propuso varias veces, cuenta en el primer año."""
    primero = {}
    for p in propuestas or []:
        u, t, f = uid_de.get(p.get("h")), str(p.get("tmdb") or ""), str(p.get("fecha") or "")
        if not u or t not in en_catalogo or not re.match(r"^\d{4}", f):
            continue
        clave = (u, t)
        if clave not in primero or f < primero[clave]:
            primero[clave] = f
    res = {}
    for (u, _), f in primero.items():
        res.setdefault(u, {})
        res[u][f[:4]] = res[u].get(f[:4], 0) + 1
    return res


def tmdb_del_catalogo(web):
    """Conjunto de "tv/123"/"movie/456" de las obras publicadas (campo «tmdb» de data/obras.json)."""
    try:
        obras = json.loads((web / "data" / "obras.json").read_text(encoding="utf-8")).get("obras", [])
    except Exception:  # noqa: BLE001
        return set()
    return {o["tmdb"] for o in obras if o.get("tmdb")}


def leer_proponentes(web):
    """Huellas de quien ha enviado obras con «Proponer» (Apps Script). None si no hay clave o falla."""
    clave = os.environ.get("PROPONENTES_CLAVE")
    if not clave:
        return None
    m = re.search(r'proponer:\s*\{[^}]*servicio:\s*"([^"]+)"', (web / "config.js").read_text(encoding="utf-8"))
    if not m:
        return None
    import urllib.parse, urllib.request
    url = m.group(1) + "?" + urllib.parse.urlencode({"accion": "proponentes", "clave": clave})
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            d = json.loads(r.read().decode("utf-8"))
    except Exception as e:  # noqa: BLE001 — si falla, se deja la confianza como estaba
        print(f"::warning::No se ha podido leer la lista de proponentes: {e}")
        return None
    if "huellas" not in d:
        return None
    return {"huellas": set(d.get("huellas") or []), "propuestas": d.get("propuestas") or []}


def uids_que_propusieron(app, huellas):
    """{huella: uid} de las cuentas de Firebase cuya cuenta de Google (google.com) tiene una huella de la lista."""
    import hashlib
    from firebase_admin import auth
    res = {}
    for u in auth.list_users(app=app).iterate_all():
        for p in u.provider_data or []:
            h = hashlib.sha256(p.uid.encode("utf-8")).hexdigest() if p.provider_id == "google.com" else None
            if h and h in huellas:
                res[h] = u.uid
    return res


def publicar_limites(base, app, catalogos, val, web):
    base.collection("publico").document("catalogo").set({"claves": claves_catalogo(catalogos)})
    lista = leer_proponentes(web)
    if lista is None:
        print("Confianza: sin la lista de proponentes (falta PROPONENTES_CLAVE o no responde); no se cambia.")
        return
    uid_de = uids_que_propusieron(app, lista["huellas"])
    obras = obras_aceptadas(lista["propuestas"], uid_de, tmdb_del_catalogo(web))
    conf = calcular_confianza(val, set(uid_de.values()), obras)
    col = base.collection("confianza")
    antes = {d.id: d.to_dict() for d in col.stream()}
    escritas = 0
    for uid, c in conf.items():
        viejo = antes.get(uid) or {}
        if any(viejo.get(k) != c[k] for k in c):
            col.document(uid).set(c); escritas += 1
    for uid in set(antes) - set(conf):   # ya no tiene valoraciones ni propuestas (p. ej. borró su cuenta)
        col.document(uid).delete(); escritas += 1
    print(f"Confianza: {sum(1 for c in conf.values() if c['nuevas'])} personas pueden sugerir etiquetas nuevas · {escritas} cambios")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--entorno", choices=["pro", "pre"], default="pro")
    ap.add_argument("--web", default="web", help="carpeta de la web (web o web/uat)")
    ap.add_argument("--prueba", help="JSON con {sugerencias: [...], revision: {id: {...}}} en vez de Firestore")
    a = ap.parse_args()
    web = Path(a.web)
    if a.prueba:
        p = json.load(open(a.prueba, encoding="utf-8"))
        sug, rev = p.get("sugerencias", []), {int(k): v for k, v in p.get("revision", {}).items()}
        val = p.get("valoraciones", [])
    elif not os.environ.get("FIREBASE_VOTOS"):
        print("Sin la clave FIREBASE_VOTOS: no se cuentan votos (las fichas se ven como siempre).")
        return
    else:
        sug, rev, base, val, app = leer_firestore(a.entorno)
    obras = json.load(open(web / "data" / "obras.json", encoding="utf-8"))["obras"]
    if not a.prueba:
        publicar_ids(base, obras)
    catalogos = json.load(open(web / "data" / "catalogos.json", encoding="utf-8"))
    if not a.prueba:
        try:
            publicar_limites(base, app, catalogos, val, web)
        except Exception as e:  # noqa: BLE001 — los límites no deben impedir el recuento
            print(f"::warning::No se han podido publicar los límites: {e}")
    res = contar(sug, rev, obras, catalogos)
    for oid, v in contar_valoraciones(val, obras).items():
        res.setdefault(str(oid), {})["v"] = v
    pares = contar_pares(val, obras)
    for oid, l in pares.items():
        res.setdefault(str(oid), {})["p"] = l
    out = {"generado": datetime.now(timezone.utc).isoformat(timespec="seconds"), "obras": res}
    (web / "data" / "votos.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    personas = len({d.get("uid") for d in sug})
    print(f"Votos {a.entorno.upper()}: {len(sug)} fichas votadas por {personas} personas → {len(res)} obras en "
          f"{web / 'data' / 'votos.json'} ({(web / 'data' / 'votos.json').stat().st_size / 1024:.1f} KB) · "
          f"{len(val)} valoraciones con liras · {sum(len(l) for l in pares.values()) // 2} pares con {MIN_PERSONAS_PAR}+ personas")


if __name__ == "__main__":
    sys.exit(main())
