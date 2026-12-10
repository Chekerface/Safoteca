#!/usr/bin/env python3
"""Prepara los enlaces que llegan por el formulario «Dónde ver una obra» para meterlos en la base de datos.

El formulario tiene dos caminos y de los dos pueden salir enlaces buenos:
  * «La he visto en una plataforma»: «Enlace a la obra en la plataforma» → se AÑADE a la obra.
  * «Un enlace no funciona» con «¿Conoces el enlace correcto?» → SUSTITUYE al enlace roto.
    (De los avisos antiguos, de antes de esa pregunta, se aprovecha el enlace si lo escribieron en el comentario.)

Nada entra solo: este programa crea un Excel para revisar, con una columna «¿Aplicar?». Pasos:
  1. Descarga las respuestas: hoja «La Safoteca · Enlaces reportados» → Archivo → Descargar → .xlsx
  2. python tools/enlaces_formulario.py respuestas.xlsx
     → crea enlaces_formulario_AAAAMMDD.xlsx (con --salida eliges otro nombre o carpeta)
  3. Abre el Excel, comprueba cada enlace (que abra, que sea la obra y que sea una plataforma LEGAL) y escribe
     «Sí» en «¿Aplicar?» en los que estén bien. Lo que no tenga «Sí» no se toca.
  4. Súbelo a ediciones/ en Safoteca-datos y lanza la acción «Editar obras» (primero «simular», luego «aplicar»).
     También vale en local: python tools/editar_obras.py enlaces_formulario_AAAAMMDD.xlsx
     (hace la copia en copias/; después hay que subir safoteca.db a Safoteca-datos).

No se repiten los enlaces que la obra ya tiene, así que se puede pasar siempre la hoja entera.
Columna «Comprobar»: avisos para mirar con calma (web no reconocida, posible web pirata, otro país…).
"""
import argparse, re, sqlite3, sys
from collections import OrderedDict
from datetime import datetime
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rutas import DB_DEFECTO  # noqa: E402
from importar_plantilla import abrir_hoja, leer_filas  # noqa: E402
from editar_obras import url as normalizar, Error  # noqa: E402
from plataformas import reconocer, OTRAS  # noqa: E402
from comprobar_enlaces import PIRATAS  # noqa: E402

VISTO, ROTO = "la he visto en una plataforma", "un enlace no funciona"
URL_EN_TEXTO = re.compile(r"https?://[^\s<>\"')]+")


def txt(v):
    return "" if v is None else str(v).strip()


def campo(f, *nombres):
    """Primer valor no vacío de varias cabeceras posibles (las cabeceras ya vienen en minúsculas y sin tildes)."""
    for n in nombres:
        if txt(f.get(n)):
            return txt(f.get(n))
    return ""


def propuestas(filas):
    """Saca de cada respuesta (oid, obra, nuevo, anterior, lo que escribieron, fecha, de dónde sale)."""
    for n, f in filas:
        motivo = campo(f, "¿que quieres contarnos?").lower()
        oid = re.sub(r"\.0$", "", campo(f, "id de la obra"))
        obra = campo(f, "obra")
        fecha = campo(f, "marca temporal")[:16]
        nuevo = campo(f, "enlace a la obra en la plataforma")
        if nuevo and motivo != ROTO:
            dijo = " · ".join(x for x in (campo(f, "¿en que plataforma?"), campo(f, "¿en que pais la has visto?"),
                                          campo(f, "¿algo mas? (opcional)")) if x)
            yield n, oid, obra, nuevo, "", dijo, fecha, "visto"
            continue
        roto = campo(f, "enlace que no funciona", "enlace")
        correcto = campo(f, "¿conoces el enlace correcto? (opcional)")
        coment = campo(f, "comentario (opcional)")
        origen = "correcto"
        if not correcto:                                   # avisos antiguos: el enlace bueno iba en el comentario
            m = [u for u in URL_EN_TEXTO.findall(coment) if u.rstrip(".,;") != roto]
            correcto, origen = (m[0].rstrip(".,;"), "comentario") if m else ("", "")
        if correcto:
            dijo = " · ".join(x for x in (campo(f, "¿que pasa con el enlace?"), coment) if x)
            yield n, oid, obra, correcto, roto, dijo, fecha, origen


def cargar_obras(db_ruta):
    if not Path(db_ruta).exists():
        sys.exit(f"No encuentro la base de datos ({db_ruta}). Clona Safoteca-datos al lado de este repositorio.")
    db = sqlite3.connect(f"file:{db_ruta}?mode=ro", uri=True)
    obras = {oid: {"titulo": t, "enlaces": set()} for oid, t in
             db.execute("SELECT id, coalesce(titulo_es, titulo_original) FROM obra")}
    for oid, u in db.execute("SELECT obra_id, url FROM obra_enlace WHERE tipo = 'donde_ver'"):
        if oid in obras:
            obras[oid]["enlaces"].add(u)
    db.close()
    return obras


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("respuestas", help=".xlsx o .csv descargado de la hoja de respuestas del formulario")
    ap.add_argument("--salida", default=f"enlaces_formulario_{datetime.now():%Y%m%d}.xlsx")
    ap.add_argument("--db", default=str(DB_DEFECTO))
    a = ap.parse_args()

    obras = cargar_obras(a.db)
    grupos, ya, descartes = OrderedDict(), 0, []
    for n, oid, titulo, nuevo, anterior, dijo, fecha, origen in propuestas(leer_filas(abrir_hoja(a.respuestas, False))):
        if not oid.isdigit() or int(oid) not in obras:
            descartes.append(f"fila {n}: la obra «{titulo}» (id {oid or '—'}) no existe")
            continue
        oid = int(oid)
        try:
            u = normalizar(nuevo)
        except Error as e:                                 # no es un enlace, o es una web pirata
            descartes.append(f"fila {n} ({titulo}): {e}")
            continue
        o = obras[oid]
        if u in o["enlaces"] and (not anterior or anterior not in o["enlaces"]):
            ya += 1                                       # ya está puesto (o ya se sustituyó): nada que hacer
            continue
        sustituir = bool(anterior) and anterior in o["enlaces"]
        g = grupos.setdefault((oid, u, anterior if sustituir else ""), {
            "oid": oid, "obra": o["titulo"], "u": u, "anterior": anterior if sustituir else "", "n": 0,
            "dijo": [], "fechas": [], "origen": set(), "roto_quitado": bool(anterior) and not sustituir})
        g["n"] += 1
        g["origen"].add(origen)
        if dijo and dijo not in g["dijo"]:
            g["dijo"].append(dijo)
        if fecha:
            g["fechas"].append(fecha)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Cambios"
    cab = ["ID", "Obra", "Qué cambiar", "Valor nuevo", "Enlace anterior", "¿Aplicar?", "Comprobar",
           "Plataforma (detectada)", "País (detectado)", "Avisos", "Lo que nos escribieron", "Fechas"]
    ws.append(cab)
    rojo = PatternFill("solid", fgColor="F7E6EC")
    for g in sorted(grupos.values(), key=lambda g: (-g["n"], g["obra"])):
        plat, pais = reconocer(g["u"])
        host = re.sub(r"^https?://(www\.)?", "", g["u"]).split("/")[0].lower()
        ojo = []
        if any(p in host for p in PIRATAS):
            ojo.append("WEB PIRATA: no la pongas")
        elif plat == OTRAS:
            ojo.append("Web no reconocida: comprueba que es una plataforma legal (si lo es, añádela a data/plataformas.csv)")
        if pais not in ("ES", "INT"):
            ojo.append(f"Es de otro país ({pais})")
        if "comentario" in g["origen"]:
            ojo.append("Sacado del comentario de un aviso antiguo")
        if g["roto_quitado"]:
            ojo.append("El enlace roto ya no está: solo se añade este")
        fechas = sorted(g["fechas"])
        ws.append([g["oid"], g["obra"], "Sustituir enlace (dónde ver)" if g["anterior"] else "Añadir enlace (dónde ver)",
                   g["u"], g["anterior"], "", " · ".join(ojo), plat, pais, g["n"], " | ".join(g["dijo"]),
                   f"{fechas[0]} – {fechas[-1]}" if len(fechas) > 1 else (fechas[0] if fechas else "")])
        if ojo:
            ws.cell(ws.max_row, 7).fill = rojo

    fuente = Font(name="Arial", size=10)
    for fila in ws.iter_rows():
        for c in fila:
            c.font = fuente
            c.alignment = Alignment(vertical="top", wrap_text=c.column in (2, 4, 5, 7, 11))
    for c in ws[1]:
        c.font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="5D4A8A")
    for c, w in zip("ABCDEFGHIJKL", (6, 28, 26, 48, 40, 11, 40, 18, 10, 8, 40, 26)):
        ws.column_dimensions[c].width = w
    amarillo = PatternFill("solid", fgColor="FFFF00")
    for r in range(2, ws.max_row + 1):
        ws.cell(r, 6).fill = amarillo
    dv = DataValidation(type="list", formula1='"Sí,No"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"F2:F{max(ws.max_row, 2)}")
    ws.freeze_panes = "A2"

    ins = wb.create_sheet("Instrucciones")
    for linea in ["Cómo usar este Excel",
                  "1. Abre cada enlace de «Valor nuevo»: tiene que abrir la página de ESA obra en una plataforma legal.",
                  "2. Lee la columna «Comprobar» (en rosa): ahí están las cosas a mirar con calma.",
                  "3. Escribe «Sí» en «¿Aplicar?» (amarillo) en los que estén bien. Lo que no tenga «Sí» no se toca.",
                  "4. «Sustituir enlace» quita el «Enlace anterior» (el roto) y pone el nuevo. «Añadir enlace» lo suma a los que ya tiene.",
                  "5. Sube el Excel a ediciones/ en Safoteca-datos y lanza «Editar obras»: primero «simular», luego «aplicar».",
                  "No cambies las columnas ID, Qué cambiar, Valor nuevo ni Enlace anterior."]:
        ins.append([linea])
    ins["A1"].font = Font(name="Arial", size=12, bold=True)
    for r in range(2, ins.max_row + 1):
        ins.cell(r, 1).font = fuente
    ins.column_dimensions["A"].width = 120

    wb.save(a.salida)
    print(f"{len(grupos)} enlace(s) para revisar -> {a.salida}")
    if ya:
        print(f"{ya} respuesta(s) con un enlace que la obra ya tiene: no salen en el Excel.")
    for d in descartes:
        print("  descartada: " + d)
    for g in grupos.values():
        print(f"  {'sustituir' if g['anterior'] else 'añadir'}  id {g['oid']} {g['obra']} · {g['u']}")


if __name__ == "__main__":
    main()
