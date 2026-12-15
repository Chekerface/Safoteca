#!/usr/bin/env python3
"""Cambia obras que YA existen en la base de datos a partir de un Excel sencillo (acción «Editar obras» de
Safoteca-datos). Pensado para hacerlo sin Claude: enlaces, títulos, año, etiquetas, actrices, publicar…

El Excel (ver ediciones/plantilla_editar_obras.xlsx en Safoteca-datos) tiene una fila por cambio. También vale un
.csv con las mismas columnas (por ejemplo, el que descarga la pantalla #/revision de temáticas y avisos votados):
    ID | Obra | Qué cambiar | Valor nuevo
  - ID: el número de la obra (sale en la dirección de su ficha: lasafoteca.com/#/obra/ID). Si se deja vacío,
    se busca la obra por el título escrito en «Obra» (tiene que coincidir con una sola).
  - Obra: el título, para que la revisora sepa qué es; si hay ID, solo se usa para comprobar que no hay errores.
  - Qué cambiar: una de las opciones de QUE (abajo), tal cual o sin tildes/mayúsculas.
  - Valor nuevo: lo que corresponda (un enlace, un título, «Sí», el nombre de una temática…).
«Añadir temática nueva» y «Añadir aviso nuevo» son el okay del equipo para una etiqueta que todavía no está en las
listas aceptadas (data/mapeos/): se añade a la lista y a la obra (solo la primera letra en mayúscula).

Columnas opcionales (las añade tools/enlaces_formulario.py):
  - ¿Aplicar?: si existe, SOLO se aplican las filas con «Sí»; las demás se saltan (se dice cuántas).
  - Enlace anterior: para «Sustituir enlace (dónde ver)»: se quita ese enlace y se pone el de «Valor nuevo».
    Si la obra ya no tiene el anterior, solo se añade el nuevo.

Todo o nada: si alguna fila tiene un error, no se cambia NADA y se explica qué arreglar. Con --simular solo informa.
Antes de guardar se hace una copia de la base de datos en Safoteca-datos/copias/.

Uso: python tools/editar_obras.py EXCEL [--simular] [--db RUTA] [--web RUTA]
"""
import argparse, re, shutil, sqlite3, sys, unicodedata
from datetime import datetime, timezone
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rutas import DB_DEFECTO, COPIAS, RAIZ  # noqa: E402
from limpiar_enlaces import limpiar  # noqa: E402
from comprobar_enlaces import PIRATAS  # noqa: E402
from importar_plantilla import leer_aceptadas, guardar_aceptadas  # noqa: E402


def sin(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


# Qué se puede cambiar → (tipo de cambio, detalle)
QUE = {
    "Título en España": ("campo", "titulo_es"),
    "Título original": ("campo", "titulo_original"),
    "Año": ("campo", "anio"),
    "Año de fin": ("campo", "anio_fin"),
    "País": ("campo", "pais"),
    "Sinopsis": ("campo", "sinopsis"),
    "Nivel de relevancia": ("campo", "nivel_relevancia"),
    "Final feliz": ("campo", "final_feliz"),
    "Edad recomendada": ("campo", "edad_recomendada"),
    "Disponible en España": ("campo", "disponible_espana"),
    "Fecha de estreno": ("campo", "fecha_estreno"),
    "Estado": ("campo", "estado"),
    "Póster (enlace de la imagen)": ("poster", None),
    "Añadir enlace (dónde ver)": ("enlace+", "donde_ver"),
    "Quitar enlace (dónde ver)": ("enlace-", "donde_ver"),
    "Cambiar enlace (dónde ver)": ("enlace=", "donde_ver"),
    "Sustituir enlace (dónde ver)": ("enlace~", "donde_ver"),   # el de «Enlace anterior» por el de «Valor nuevo»
    "Añadir enlace (más información)": ("enlace+", "info"),
    "Quitar enlace (más información)": ("enlace-", "info"),
    "Añadir género": ("etiqueta+", "genero"),
    "Quitar género": ("etiqueta-", "genero"),
    "Añadir temática": ("etiqueta+", "tematica"),
    "Añadir temática nueva": ("etiqueta+nueva", "tematica"),
    "Quitar temática": ("etiqueta-", "tematica"),
    "Añadir aviso": ("etiqueta+", "aviso"),
    "Añadir aviso nuevo": ("etiqueta+nueva", "aviso"),
    "Quitar aviso": ("etiqueta-", "aviso"),
    "Añadir actriz": ("persona+", "actriz"),
    "Quitar actriz": ("persona-", "actriz"),
    "Añadir dirección": ("persona+", "director"),
    "Quitar dirección": ("persona-", "director"),
    "Borrar obra": ("borrar", None),
}
QUE_SIN = {sin(k): k for k in QUE}
# Nombre de una etiqueta nueva (igual que js/etiquetas.js y tools/contar_votos.py): nada de «=», «<», «@»…
NOMBRE_VALIDO = re.compile(r"^[^\W_](?:[^\W_]|[ '’.,:;()¡!¿?/&+\-]){0,39}$")
SI = {"si": 1, "s": 1, "1": 1, "true": 1, "no": 0, "n": 0, "0": 0, "false": 0}


class Error(Exception):
    pass


def valor_campo(campo, v):
    v = "" if v is None else str(v).strip()
    if campo in ("titulo_es", "pais", "sinopsis"):
        return v or None
    if campo == "titulo_original":
        if not v:
            raise Error("el título original no puede quedar vacío")
        return v
    if campo in ("anio", "anio_fin"):
        if not v:
            return None
        m = re.fullmatch(r"(\d{4})(\.0)?", v)
        if not m or not 1890 <= int(m.group(1)) <= 2100:
            raise Error(f"«{v}» no es un año (escribe cuatro cifras, p. ej. 2024)")
        return int(m.group(1))
    if campo == "nivel_relevancia":
        if v.upper() not in ("A", "B", "C"):
            raise Error("el nivel de relevancia tiene que ser A, B o C")
        return v.upper()
    if campo in ("final_feliz", "disponible_espana"):
        if not v:
            return None
        if sin(v) not in SI:
            raise Error("escribe Sí o No (o déjalo vacío si no se sabe)")
        return SI[sin(v)]
    if campo == "edad_recomendada":
        if not v:
            return None
        v = re.sub(r"\.0$", "", v).upper()
        if v != "TP" and not (v.isdigit() and 0 <= int(v) <= 18):
            raise Error("la edad recomendada es TP o un número de 0 a 18")
        return v
    if campo == "fecha_estreno":
        if not v:
            return None
        v = v[:10]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
            raise Error("la fecha va como AAAA-MM-DD (p. ej. 2024-12-13)")
        return v
    if campo == "estado":
        e = {"publicada": "publicada", "publicar": "publicada", "borrador": "borrador"}.get(sin(v))
        if not e:
            raise Error("el estado es «publicada» o «borrador»")
        return e
    return v


def url(v):
    v = str(v or "").strip()
    if not re.match(r"https?://\S+$", v):
        raise Error(f"«{v}» no es un enlace (tiene que empezar por https://)")
    if any(p in (re.sub(r"^https?://", "", v).split("/")[0].lower()) for p in PIRATAS):
        raise Error(f"«{v}» es una web pirata: en La Safoteca solo enlazamos plataformas legales")
    v = re.sub(r"^http://", "https://", limpiar(v))
    return re.sub(r"^https://(filmin\.es|netflix\.com|movistarplus\.es|primevideo\.com|atresplayer\.com|rtve\.es)/", r"https://www.\1/", v)


SALTADAS, LEIDAS = [], []   # filas sin «Sí» en «¿Aplicar?» (si la columna existe) y filas leídas


def leer(ruta):
    if str(ruta).lower().endswith(".csv"):
        import csv
        with open(ruta, encoding="utf-8-sig", newline="") as fh:
            muestra = fh.read(4096); fh.seek(0)
            sep = ";" if muestra.count(";") > muestra.count(",") else ","
            filas = [tuple(c if c != "" else None for c in r) for r in csv.reader(fh, delimiter=sep)]
    else:
        ws = openpyxl.load_workbook(ruta, data_only=True).worksheets[0]
        filas = list(ws.iter_rows(values_only=True))
    cab = next((i for i, r in enumerate(filas) if r and any(sin(c) == "que cambiar" for c in r if c)), None)
    if cab is None:
        raise SystemExit("El Excel no tiene la columna «Qué cambiar». Usa la plantilla ediciones/plantilla_editar_obras.xlsx")
    col = {sin(c): i for i, c in enumerate(filas[cab]) if c}
    def g(r, nombre):
        i = col.get(nombre)
        return r[i] if i is not None and i < len(r) else None
    con_aplicar = "aplicar" in col
    for n, r in enumerate(filas[cab + 1:], start=cab + 2):
        if not r or not any(c not in (None, "") for c in r):
            continue
        if str(g(r, "id") or "").strip().startswith("#"):     # fila de ejemplo
            continue
        if con_aplicar and sin(g(r, "aplicar")) not in ("si", "s"):
            SALTADAS.append(n)
            continue
        LEIDAS.append(n)
        yield n, g(r, "id"), g(r, "obra"), g(r, "que cambiar"), g(r, "valor nuevo"), g(r, "enlace anterior")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("excel")
    ap.add_argument("--simular", action="store_true")
    ap.add_argument("--db", default=str(DB_DEFECTO))
    ap.add_argument("--web", default=str(RAIZ / "web"))
    a = ap.parse_args()

    copia = None
    if not a.simular:                          # copia de la base de datos tal como está ANTES de cambiar nada
        COPIAS.mkdir(parents=True, exist_ok=True)
        copia = COPIAS / f"safoteca_{datetime.now():%Y%m%d_%H%M%S}.db"
        shutil.copy2(a.db, copia)
    db = sqlite3.connect(a.db)
    db.execute("PRAGMA foreign_keys = ON")
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    aceptadas = {t: {sin(x): x for x in leer_aceptadas(t)} for t in ("genero", "tematica", "aviso")}
    titulos = {}
    for oid, es, orig in db.execute("SELECT id, titulo_es, titulo_original FROM obra"):
        for t in {sin(es), sin(orig)} - {""}:
            titulos.setdefault(t, set()).add(oid)

    hechos, errores, borrar_img = [], [], set()
    nuevas_aceptadas = {"genero": set(), "tematica": set(), "aviso": set()}
    for n, id_, obra, que, valor, anterior in leer(a.excel):
        etiqueta = f"Fila {n}"
        try:
            # 1) qué obra
            oid = None
            if id_ not in (None, ""):
                m = re.fullmatch(r"\s*(\d+)(\.0)?\s*", str(id_))
                if not m:
                    raise Error(f"el ID «{id_}» no es un número")
                oid = int(m.group(1))
            elif obra:
                ids = titulos.get(sin(obra), set())
                if len(ids) != 1:
                    raise Error(f"no encuentro una única obra que se llame «{obra}»; pon su ID" if not ids else
                                f"hay varias obras que se llaman «{obra}» (ids {', '.join(map(str, sorted(ids)))}); pon el ID")
                oid = ids.pop()
            else:
                raise Error("falta el ID de la obra")
            fila = db.execute("SELECT coalesce(titulo_es, titulo_original), titulo_es, titulo_original FROM obra WHERE id = ?",
                              (oid,)).fetchone()
            if not fila:
                raise Error(f"no existe ninguna obra con el ID {oid}")
            tit = fila[0]
            etiqueta = f"Fila {n} · **{tit}** (id {oid})"
            if obra and sin(obra) not in {sin(fila[1]), sin(fila[2])} and id_ not in (None, ""):
                raise Error(f"el ID {oid} es «{tit}», no «{obra}». Revisa el ID o el título")
            # 2) qué cambiar
            clave = QUE_SIN.get(sin(que))
            if not clave:
                raise Error(f"«{que}» no es una opción de «Qué cambiar» (mira la hoja «Opciones» de la plantilla)")
            tipo, det = QUE[clave]
            v = "" if valor is None else str(valor).strip()

            if tipo == "campo":
                nuevo = valor_campo(det, valor)
                antes = db.execute(f"SELECT {det} FROM obra WHERE id = ?", (oid,)).fetchone()[0]
                db.execute(f"UPDATE obra SET {det} = ?, actualizada_el = ? WHERE id = ?", (nuevo, ahora, oid))
                ver = lambda x: "—" if x is None else ({1: "Sí", 0: "No"}[x] if det in ("final_feliz", "disponible_espana") else x)
                hechos.append(f"{etiqueta}: {clave} «{ver(antes)}» → «{ver(nuevo)}»")
            elif tipo == "poster":
                u = url(v)
                db.execute("UPDATE obra SET poster_origen = ?, actualizada_el = ? WHERE id = ?", (u, ahora, oid))
                borrar_img.add(oid)
                hechos.append(f"{etiqueta}: póster nuevo ({u})")
            elif tipo == "enlace+":
                u = url(v)
                if db.execute("SELECT 1 FROM obra_enlace WHERE obra_id = ? AND tipo = ? AND url = ?", (oid, det, u)).fetchone():
                    raise Error("ese enlace ya lo tiene")
                db.execute("INSERT INTO obra_enlace (obra_id, tipo, url) VALUES (?, ?, ?)", (oid, det, u))
                hechos.append(f"{etiqueta}: {clave} {u}")
            elif tipo == "enlace-":
                if sin(v) == "todos":
                    k = db.execute("DELETE FROM obra_enlace WHERE obra_id = ? AND tipo = ?", (oid, det)).rowcount
                else:
                    u = url(v)
                    k = db.execute("DELETE FROM obra_enlace WHERE obra_id = ? AND tipo = ? AND (url = ? OR url = ?)",
                                   (oid, det, u, v)).rowcount
                if not k:
                    raise Error("no tiene ese enlace (copia el enlace exacto, o escribe «todos»)")
                hechos.append(f"{etiqueta}: {clave} ({k} quitado{'s' if k > 1 else ''})")
            elif tipo == "enlace=":
                u = url(v)
                viejos = [r[0] for r in db.execute("SELECT url FROM obra_enlace WHERE obra_id = ? AND tipo = ?", (oid, det))]
                db.execute("DELETE FROM obra_enlace WHERE obra_id = ? AND tipo = ?", (oid, det))
                db.execute("INSERT INTO obra_enlace (obra_id, tipo, url) VALUES (?, ?, ?)", (oid, det, u))
                hechos.append(f"{etiqueta}: dónde ver «{', '.join(viejos) or '—'}» → «{u}»")
            elif tipo == "enlace~":
                u = url(v)
                if not anterior:
                    raise Error("falta el enlace que se sustituye (columna «Enlace anterior»)")
                va = str(anterior).strip()
                k = db.execute("DELETE FROM obra_enlace WHERE obra_id = ? AND tipo = ? AND (url = ? OR url = ?)",
                               (oid, det, url(va), va)).rowcount
                if db.execute("SELECT 1 FROM obra_enlace WHERE obra_id = ? AND tipo = ? AND url = ?", (oid, det, u)).fetchone():
                    if not k:
                        raise Error("ese enlace ya lo tiene")
                else:
                    db.execute("INSERT INTO obra_enlace (obra_id, tipo, url) VALUES (?, ?, ?)", (oid, det, u))
                hechos.append(f"{etiqueta}: dónde ver «{va}» → «{u}»" if k else
                              f"{etiqueta}: ya no tenía «{va}»; añadido {u}")
            elif tipo in ("etiqueta+", "etiqueta-", "etiqueta+nueva"):
                if tipo == "etiqueta+nueva":           # okay del equipo: entra en la lista aceptada
                    limpio = re.sub(r"\s+", " ", v).strip().rstrip(".;,")
                    if not limpio or not NOMBRE_VALIDO.match(limpio):
                        raise Error(f"«{limpio}» no vale como nombre: solo letras, números, espacios y signos básicos, "
                                    "empezando por letra o número (máximo 40)")
                    if sin(limpio) not in aceptadas[det]:
                        aceptadas[det][sin(limpio)] = limpio[:1].upper() + limpio[1:].lower()
                        nuevas_aceptadas[det].add(aceptadas[det][sin(limpio)])
                    tipo = "etiqueta+"
                nombre = aceptadas[det].get(sin(v))
                if not nombre:
                    raise Error(f"«{v}» no está en la lista de {det}s aceptados (data/mapeos/{det}s_aceptad*.csv)")
                tid = db.execute(f"SELECT id FROM {det} WHERE nombre = ?", (nombre,)).fetchone()
                if tipo == "etiqueta+":
                    tid = tid[0] if tid else db.execute(f"INSERT INTO {det} (nombre) VALUES (?)", (nombre,)).lastrowid
                    if db.execute(f"SELECT 1 FROM obra_{det} WHERE obra_id = ? AND {det}_id = ?", (oid, tid)).fetchone():
                        raise Error(f"ya tiene «{nombre}»")
                    db.execute(f"INSERT INTO obra_{det} (obra_id, {det}_id) VALUES (?, ?)", (oid, tid))
                else:
                    if not tid or not db.execute(f"DELETE FROM obra_{det} WHERE obra_id = ? AND {det}_id = ?", (oid, tid[0])).rowcount:
                        raise Error(f"no tiene «{nombre}»")
                db.execute("UPDATE obra SET actualizada_el = ? WHERE id = ?", (ahora, oid))
                hechos.append(f"{etiqueta}: {clave} «{nombre}»")
            elif tipo in ("persona+", "persona-"):
                nombre = re.sub(r"\s+", " ", v)
                if not nombre:
                    raise Error("falta el nombre")
                pid = db.execute("SELECT id FROM persona WHERE nombre = ?", (nombre,)).fetchone()
                if tipo == "persona+":
                    parecidas = [p for (p,) in db.execute("SELECT nombre FROM persona") if sin(p) == sin(nombre) and p != nombre]
                    if parecidas:
                        raise Error(f"ya existe «{parecidas[0]}»: escríbelo igual para no duplicar a la persona")
                    pid = pid[0] if pid else db.execute("INSERT INTO persona (nombre) VALUES (?)", (nombre,)).lastrowid
                    if db.execute("SELECT 1 FROM obra_persona WHERE obra_id = ? AND persona_id = ? AND rol = ?", (oid, pid, det)).fetchone():
                        raise Error(f"«{nombre}» ya está")
                    db.execute("INSERT INTO obra_persona (obra_id, persona_id, rol) VALUES (?, ?, ?)", (oid, pid, det))
                else:
                    if not pid or not db.execute("DELETE FROM obra_persona WHERE obra_id = ? AND persona_id = ? AND rol = ?",
                                                 (oid, pid[0], det)).rowcount:
                        raise Error(f"«{nombre}» no aparece en esta obra con ese papel")
                    if not db.execute("SELECT 1 FROM obra_persona WHERE persona_id = ?", (pid[0],)).fetchone():
                        db.execute("DELETE FROM persona WHERE id = ?", (pid[0],))
                db.execute("UPDATE obra SET actualizada_el = ? WHERE id = ?", (ahora, oid))
                hechos.append(f"{etiqueta}: {clave} «{nombre}»")
            elif tipo == "borrar":
                if v != "BORRAR":
                    raise Error("para borrar una obra escribe BORRAR (en mayúsculas) en «Valor nuevo»")
                pers = [p for (p,) in db.execute("SELECT persona_id FROM obra_persona WHERE obra_id = ?", (oid,))]
                for t in ("obra_genero", "obra_tematica", "obra_aviso", "obra_persona", "obra_enlace"):
                    db.execute(f"DELETE FROM {t} WHERE obra_id = ?", (oid,))
                db.execute("DELETE FROM obra WHERE id = ?", (oid,))
                for p in pers:
                    if not db.execute("SELECT 1 FROM obra_persona WHERE persona_id = ?", (p,)).fetchone():
                        db.execute("DELETE FROM persona WHERE id = ?", (p,))
                borrar_img.add(oid)
                hechos.append(f"{etiqueta}: ⚠️ OBRA BORRADA")
        except Error as e:
            errores.append(f"{etiqueta}: {e}")
        except sqlite3.Error as e:
            errores.append(f"{etiqueta}: la base de datos no lo acepta ({e})")

    print(f"### Editar obras · {'simulación' if a.simular else 'cambios'} · {Path(a.excel).name}")
    if errores:
        print(f"\n**{len(errores)} fila(s) con errores — no se ha cambiado nada.** Corrígelas en el Excel y vuelve a lanzarlo:")
        print("\n".join("- " + e for e in errores))
    if hechos:
        print(f"\n{'Estas filas están bien' if errores else 'Se cambiaría' if a.simular else 'Cambiado'} ({len(hechos)}):")
        print("\n".join("- " + h for h in hechos))
    if SALTADAS:
        print(f"\n{len(SALTADAS)} fila(s) sin «Sí» en «¿Aplicar?»: no se tocan (filas {', '.join(map(str, SALTADAS))}).")
    if not hechos and not errores:
        print("\nEl Excel no tiene ningún cambio." + (" Escribe «Sí» en «¿Aplicar?» en las filas que quieras aplicar." if SALTADAS else ""))
    if a.simular or errores or not hechos:
        db.rollback()
        if copia:
            copia.unlink()                     # no ha cambiado nada: la copia sobra
        sys.exit(1 if errores else 0)

    db.commit()
    db.close()
    for t, nombres in nuevas_aceptadas.items():
        if nombres:
            guardar_aceptadas(t, nombres)
            print(f"\nNuevas en la lista de {t}s aceptad{'a' if t == 'tematica' else 'o'}s: {', '.join(sorted(nombres))}")
    for oid in borrar_img:                      # el póster se vuelve a descargar (o desaparece si la obra se borró)
        for f in Path(a.web, "img").glob(f"{oid}_*.webp"):
            f.unlink()
    print(f"\nGuardado. Copia de antes de los cambios: copias/{copia.name}")


if __name__ == "__main__":
    main()
