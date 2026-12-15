/**
 * La Safoteca · formulario para avisar de enlaces de «dónde ver» que no funcionan.
 *
 * Cómo usarlo (una sola vez):
 *  1. Entra en https://script.google.com con la cuenta de Google del proyecto → Nuevo proyecto.
 *  2. Pega TODO este archivo, guarda y ejecuta la función `crearFormularioReportes` (acepta los permisos).
 *  3. En el «Registro de ejecución» sale un bloque `reporteEnlaces: {...}`. Cópialo en web/config.js
 *     (sustituye la línea `reporteEnlaces: null`), haz commit y fusiona el PR: los botones de aviso
 *     aparecen solos en las fichas.
 *  4. Las respuestas caen en la hoja «La Safoteca · Enlaces reportados». Para procesarlas: Archivo → Descargar → .xlsx
 *     y `python tools/leer_reportes.py enlaces_reportados.xlsx`.
 * El formulario es anónimo: no pide ni guarda el correo de quien avisa.
 */
function crearFormularioReportes() {
  var f = FormApp.create("La Safoteca · Avisar de un enlace roto");
  f.setDescription("Gracias por avisarnos. Los datos de la obra y el enlace ya vienen rellenados; solo tienes que contarnos qué pasa y pulsar Enviar.");
  f.setCollectEmail(false);
  f.setConfirmationMessage("¡Gracias! Revisaremos el enlace.");

  var id = f.addTextItem().setTitle("Id de la obra").setRequired(true);
  var obra = f.addTextItem().setTitle("Obra").setRequired(true);
  var plat = f.addTextItem().setTitle("Plataforma");
  var enlace = f.addTextItem().setTitle("Enlace").setRequired(true);
  f.addMultipleChoiceItem().setTitle("¿Qué pasa con el enlace?").setRequired(true)
    .setChoiceValues(["No abre o da error", "Lleva a otra obra o a la portada", "La obra ya no está en esa plataforma",
                      "No está disponible en mi país", "Otro"]);
  f.addParagraphTextItem().setTitle("Comentario (opcional)")
    .setHelpText("Si conoces el enlace correcto, puedes ponerlo aquí.");

  var hoja = SpreadsheetApp.create("La Safoteca · Enlaces reportados");
  f.setDestination(FormApp.DestinationType.SPREADSHEET, hoja.getId());

  // Enlace de ejemplo rellenado: de ahí se leen los códigos «entry.NNN» de cada pregunta.
  var r = f.createResponse();
  [[id, "ID"], [obra, "OBRA"], [plat, "PLATAFORMA"], [enlace, "ENLACE"]].forEach(function (p) {
    r.withItemResponse(p[0].createResponse(p[1]));
  });
  var url = r.toPrefilledUrl();
  var q = {};
  url.split("?")[1].split("&").forEach(function (kv) { var a = kv.split("="); q[decodeURIComponent(a[1])] = a[0]; });
  var base = f.getPublishedUrl();
  Logger.log("Formulario (editar): " + f.getEditUrl());
  Logger.log("Hoja de respuestas: " + hoja.getUrl());
  Logger.log("Copia esto en web/config.js:\n" +
    '  reporteEnlaces: { url: "' + base + '", campos: { id: "' + q["ID"] + '", obra: "' + q["OBRA"] +
    '", plataforma: "' + q["PLATAFORMA"] + '", enlace: "' + q["ENLACE"] + '" } },');
}


/**
 * ACTUALIZACIÓN (diciembre 2026) · El mismo formulario pasa a servir también para decirnos DÓNDE VER una obra.
 *
 * Reorganiza el formulario que ya existe (misma dirección, misma hoja de respuestas, sin borrar nada) en dos caminos:
 *   1. «¿Qué quieres contarnos?» → «La he visto en una plataforma» o «Un enlace no funciona» (la web la deja marcada).
 *   2. La he visto: el enlace ARRIBA del todo (obligatorio, solo plataformas legales), plataforma, país y comentario.
 *   3. Un enlace no funciona: lo de siempre + «¿Conoces el enlace correcto?».
 * Las preguntas que ya existían conservan su código (entry.NNN), así que la bandera de la web sigue funcionando.
 *
 * Cómo usarlo (una sola vez):
 *  1. En https://script.google.com, con la cuenta del proyecto, abre el proyecto donde pegaste este archivo
 *     (o uno nuevo) y pega TODO el archivo otra vez.
 *  2. Abre el formulario en modo edición y copia su dirección (la que acaba en /edit) en FORMULARIO_EDITAR, abajo.
 *  3. Ejecuta `actualizarFormularioDondeVer` y acepta los permisos.
 *  4. En el «Registro de ejecución» sale un bloque `reporteEnlaces: {...}`: pásaselo a Claude (no es secreto)
 *     o cópialo en web/config.js.
 * Se puede volver a ejecutar sin miedo: si ya está actualizado, solo vuelve a sacar el bloque.
 */
var FORMULARIO_EDITAR = "";   // p. ej. "https://docs.google.com/forms/d/XXXXXXXX/edit"

var MOTIVO = "¿Qué quieres contarnos?";
var VISTO = "La he visto en una plataforma";
var ROTO = "Un enlace no funciona";
var PLATAFORMAS_FORM = ["Netflix", "Prime Video", "Filmin", "Disney+", "HBO Max", "Movistar Plus+", "SkyShowtime",
                        "Apple TV", "RTVE Play", "Atresplayer", "MUBI"];

function actualizarFormularioDondeVer() {
  var f = FORMULARIO_EDITAR ? FormApp.openByUrl(FORMULARIO_EDITAR) : null;
  if (!f) {
    var it = DriveApp.getFilesByName("La Safoteca · Avisar de un enlace roto");
    if (!it.hasNext()) it = DriveApp.getFilesByName("La Safoteca · Dónde ver una obra");
    if (!it.hasNext()) throw new Error("No encuentro el formulario: pega su dirección de edición en FORMULARIO_EDITAR.");
    f = FormApp.openById(it.next().getId());
  }
  var por = function (titulo) {
    var r = f.getItems().filter(function (i) { return i.getTitle() === titulo; });
    return r.length ? r[0] : null;
  };

  if (!por(MOTIVO)) {
    var id = por("Id de la obra"), obra = por("Obra"), plat = por("Plataforma"), enlace = por("Enlace"),
        pasa = por("¿Qué pasa con el enlace?"), coment = por("Comentario (opcional)");
    if (!id || !obra || !plat || !enlace || !pasa || !coment)
      throw new Error("Este formulario no tiene las preguntas esperadas (Id de la obra, Obra, Plataforma, Enlace…). No toco nada.");

    f.setTitle("La Safoteca · Dónde ver una obra");
    f.setDescription("Gracias por ayudarnos. Cuéntanos dónde has visto una obra o avísanos de un enlace que no funciona. " +
                     "Es anónimo: no pedimos ni guardamos tu correo.");
    f.setConfirmationMessage("¡Gracias! Lo revisaremos antes de ponerlo en la web.");

    var motivo = f.addMultipleChoiceItem().setTitle(MOTIVO).setRequired(true);
    obra.setHelpText("Viene rellenado desde la ficha: no hace falta tocarlo.");
    id.setHelpText("Viene rellenado desde la ficha: no hace falta tocarlo.");

    var secVisto = f.addPageBreakItem().setTitle(VISTO)
      .setHelpText("Solo plataformas legales (Netflix, Filmin, Prime Video…). No aceptamos webs de descarga ni de streaming no oficial.");
    var nuevo = f.addTextItem().setTitle("Enlace a la obra en la plataforma").setRequired(true)
      .setHelpText("Abre la obra en la plataforma y copia aquí la dirección de su página (empieza por https://).")
      .setValidation(FormApp.createTextValidation().setHelpText("Pega la dirección completa, empezando por https://").requireTextIsUrl().build());
    f.addMultipleChoiceItem().setTitle("¿En qué plataforma?").setChoiceValues(PLATAFORMAS_FORM).showOtherOption(true);
    f.addMultipleChoiceItem().setTitle("¿En qué país la has visto?").setChoiceValues(["España"]).showOtherOption(true);
    f.addParagraphTextItem().setTitle("¿Algo más? (opcional)");

    var secRoto = f.addPageBreakItem().setTitle(ROTO).setGoToPage(FormApp.PageNavigationType.SUBMIT); // «La he visto» acaba aquí
    var correcto = f.addTextItem().setTitle("¿Conoces el enlace correcto? (opcional)")
      .setValidation(FormApp.createTextValidation().setHelpText("Pega la dirección completa, empezando por https://").requireTextIsUrl().build());
    coment.asParagraphTextItem().setHelpText("");
    enlace.setTitle("Enlace que no funciona");

    motivo.setChoices([motivo.createChoice(VISTO, secVisto), motivo.createChoice(ROTO, secRoto)]);
  }

  // Orden final (se hace siempre, así se puede repetir si algo falló a medias):
  // primera pantalla (motivo, obra, id) · La he visto (…) · Un enlace no funciona (…)
  ordenar(f, por);

  // Códigos de las preguntas que rellena la web (se leen de un enlace rellenado de ejemplo).
  var r = f.createResponse();
  [["Id de la obra", "ID"], ["Obra", "OBRA"], ["Plataforma", "PLATAFORMA"], ["Enlace que no funciona", "ENLACE"]].forEach(function (p) {
    r.withItemResponse(por(p[0]).asTextItem().createResponse(p[1]));
  });
  r.withItemResponse(por(MOTIVO).asMultipleChoiceItem().createResponse(ROTO));
  var q = {};
  r.toPrefilledUrl().split("?")[1].split("&").forEach(function (kv) {
    var a = kv.split("="); q[decodeURIComponent(a[1].replace(/\+/g, " "))] = a[0];
  });
  Logger.log("Formulario (editar): " + f.getEditUrl());
  Logger.log("Copia esto en web/config.js (o pásaselo a Claude):\n" +
    '  reporteEnlaces: { url: "' + f.getPublishedUrl() + '", campos: { id: "' + q["ID"] + '", obra: "' + q["OBRA"] +
    '", plataforma: "' + q["PLATAFORMA"] + '", enlace: "' + q["ENLACE"] + '", motivo: "' + q[ROTO] +
    '" }, motivos: { visto: "' + VISTO + '", roto: "' + ROTO + '" } },');
}


function ordenar(f, por) {
  var titulos = [MOTIVO, "Obra", "Id de la obra",
                 VISTO, "Enlace a la obra en la plataforma", "¿En qué plataforma?", "¿En qué país la has visto?", "¿Algo más? (opcional)",
                 ROTO, "Plataforma", "Enlace que no funciona", "¿Qué pasa con el enlace?", "¿Conoces el enlace correcto? (opcional)",
                 "Comentario (opcional)"];
  titulos.forEach(function (t, i) {
    var item = por(t);
    if (!item) throw new Error("Falta la pregunta «" + t + "» en el formulario.");
    if (item.getIndex() !== i) f.moveItem(item.getIndex(), i);   // moveItem(desde, hasta) con números
  });
}
