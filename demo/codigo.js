/**
 * Tareas y mantenimiento – Puente entre la app y Google Sheets (v1.6.0)
 * -----------------------------------------------------------------------
 * 1. En Apps Script ▸ ⚙️ Configuración del proyecto ▸ Propiedades del script, añade:
 *      PIN     → el PIN común de la casa (obligatorio; sin él la app no deja entrar)
 *      HOJA_ID → el ID de la hoja «Tareas – datos» (lo que va entre /d/ y /edit en su dirección)
 *    (Si PIN o HOJA_ID tienen valor en las variables de abajo, se usan esos mientras migras.)
 * 2. Ejecuta una vez la función  configurar  (menú ▶ Ejecutar) y acepta los permisos.
 *    Crea las pestañas que falten, añade columnas nuevas al final sin borrar nada y muestra en
 *    el registro si las propiedades PIN y HOJA_ID están puestas (sin enseñar el PIN).
 * 3. Implementar ▸ Gestionar implementaciones ▸ ✏️ ▸ Versión nueva.
 *    NUNCA «Nueva implementación» (cambiaría la dirección /exec de config.js).
 */

// ====== AJUSTES (déjalos vacíos en el archivo; ponlos en Propiedades del script) ======
var PIN = '';              // Dejar vacío aquí; configurar en Propiedades del script (clave PIN).
var HOJA_ID = '';          // Dejar vacío aquí; configurar en Propiedades del script (clave HOJA_ID).
var ZONA = 'Europe/Madrid';
var VERSION = '1.6.0';

var ESTADOS = ['Pendiente', 'En curso', 'Hecha'];
var PRIORIDADES = ['Alta', 'Media', 'Baja'];
var UNIDADES_REP = ['días', 'semanas', 'meses', 'años'];

// Bloqueo frente a intentos repetidos con el PIN (15 minutos = 900 s)
var PIN_MAX_NOMBRE = 5;
var PIN_MAX_TOTAL = 30;
var PIN_BLOQUEO_SEG = 900;

// ====== Estructura de datos ======
// Para crecer: añade columnas AL FINAL de una hoja o pestañas nuevas. No cambies los nombres existentes.
var HOJAS = {
  'Tareas': ['ID', 'Título', 'Descripción', 'Categoría ID', 'Categoría', 'Espacio ID', 'Espacio', 'Lugar exacto',
             'Prioridad', 'Urgente', 'Estado', 'Responsable', 'Fecha límite', 'Notas',
             'Creado por', 'Creado el', 'Modificado por', 'Modificado el', 'Hecha el', 'Aviso',
             'Aviso fecha', 'Aviso por', 'Aviso para', 'Versión',
             'Repetir cada', 'Repetir unidad', 'Siguiente ID'],
  'Espacios': ['ID', 'Nombre', 'Código', 'Zona', 'Activo', 'Orden'],
  'Categorías': ['ID', 'Nombre', 'Activo', 'Orden'],
  'Responsables': ['ID', 'Nombre', 'Activo', 'Orden'],
  'Proveedores': ['ID', 'Servicio', 'Empresa', 'Contacto', 'Teléfono 1', 'Teléfono 2', 'Email', 'Dirección', 'Web', 'Notas', 'Activo', 'Orden'],
  'Fotos': ['ID', 'Fecha', 'Usuario', 'Archivo ID', 'Nota', 'Tareas', 'Archivada'],
  'Seguimiento': ['ID', 'Tarea ID', 'Fecha', 'Usuario', 'Tipo', 'Texto', 'Fotos'],
  'Subtareas': ['ID', 'Tarea ID', 'Padre ID', 'Texto', 'Hecha', 'Hecha por', 'Hecha el', 'Orden'],
  'Registro': ['Fecha', 'Quién', 'Acción', 'ID', 'Detalle'],
  'Registro archivo': ['Fecha', 'Quién', 'Acción', 'ID', 'Detalle']
};

// Fotos: carpeta de Google Drive (se crea sola al ejecutar configurar) y formatos admitidos.
var CARPETA_FOTOS = 'Tareas – fotos';
var CARPETA_ARCHIVO = 'Archivo';     // aquí se mueven las fotos cuando todas sus tareas están hechas
var FOTO_TIPOS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
var FOTO_MAX = 8000000;              // tamaño máximo en base64 (unos 6 MB; la app las envía reducidas, de ~300 KB)

// Listas editables desde la app. «responsables»: quién puede entrar en la app y a quién se asignan tareas. «enTareas»: columnas de Tareas que guardan el ID y el nombre.
var LISTAS = {
  espacios:     { hoja: 'Espacios',     pref: 'E', campos: ['nombre', 'codigo', 'zona'], enTareas: ['Espacio ID', 'Espacio'] },
  categorias:   { hoja: 'Categorías',   pref: 'C', campos: ['nombre'],                   enTareas: ['Categoría ID', 'Categoría'] },
  responsables: { hoja: 'Responsables', pref: 'P', campos: ['nombre'],                   enTareas: null }
};
var COLUMNA = { nombre: 'Nombre', codigo: 'Código', zona: 'Zona' };

var INICIALES = {
  espacios: ['Entrada y recepción', 'Capilla u oratorio', 'Salas', 'Habitaciones', 'Baños', 'Comedor', 'Cocina',
             'Pasillos y escaleras', 'Cubierta y tejado', 'Sala de calderas e instalaciones', 'Almacén',
             'Exteriores y jardín', 'Otros'],
  categorias: ['Fontanería', 'Electricidad', 'Pintura', 'Carpintería y cerrajería', 'Albañilería',
               'Calefacción y climatización', 'Mobiliario', 'Jardín y exteriores', 'Seguridad',
               'Faltas y compras', 'Otros'],
  responsables: ['Viviane', 'Rafael', 'Gema', 'Carlos']
};

// Agenda de proveedores: campos de la app → columnas de la hoja.
var PROV = { servicio: 'Servicio', empresa: 'Empresa', contacto: 'Contacto', tel1: 'Teléfono 1', tel2: 'Teléfono 2',
             email: 'Email', direccion: 'Dirección', web: 'Web', notas: 'Notas' };
var PROV_MAX = { servicio: 60, empresa: 100, contacto: 80, tel1: 30, tel2: 30, email: 100, direccion: 200, web: 120, notas: 1000 };

// Proveedores de partida (comprobados en noviembre de 2026). Solo se cargan si la pestaña está vacía.
// Orden de cada fila: Servicio, Empresa, Contacto, Teléfono 1, Teléfono 2, Email, Dirección, Web, Notas
var PROVEEDORES_INICIALES = [
  ['Climatización', 'ITC · Ingeniería Térmica y Climática', '', '949 22 77 22', '949 21 86 14', 'info@itcsl.es',
   'Av. de Roanne 88, Pol. Ind. del Henares, 19004 Guadalajara', 'itcsl.es', ''],
  ['Fontanería', 'Instalaciones Fuvisa', '', '949 261 981', '670 061 524', '',
   'C/ Francisco Aritio 156, 19004 Guadalajara', '', ''],
  ['Puertas automáticas', 'Complumatic', '', '656 97 81 21', '656 97 81 06', 'info@complumatic.es',
   'Ctra. M-300 km 25,100, Módulo 8 Nave 6, 28803 Alcalá de Henares', 'complumatic.es',
   'Teléfono 1: servicio técnico y averías. Teléfono 2: comercial y presupuestos.'],
  ['Control de plagas y roedores', 'Anticimex', 'María', '687 147 953', '949 032 113', '',
   'Travesía de Madrid 7, local 1, 19400 Brihuega', 'anticimex.es',
   'Teléfono 1: María. Teléfono 2: delegación de Guadalajara. Atención general: 900 828 001.'],
  ['Alimentos', 'Coaliment (antes CashDiplo) · Ramado', '', '949 214 730', '', '',
   'C/ Cardenal González de Mendoza 5, 19001 Guadalajara', '', ''],
  ['Alimentos', 'Lozano Martínez (carnes)', '', '616 298 921', '949 257 017', 'grupocarnicolozanomartinez@gmail.com',
   'C/ Zaragoza 19, 19005 Guadalajara', '', ''],
  ['Alimentos', 'García Molinero (congelados)', '', '949 200 869', '639 348 091', 'info@garciamolinero.com',
   'C/ Méjico 55, Pol. Ind. El Balconcillo, 19004 Guadalajara', 'garciamolinero.com', ''],
  ['Alimentos', 'Gesfrío (congelados)', '', '949 33 00 11', '', 'gesfrio@gesfrio.com',
   'Ctra. de Tórtola km 4,6, 19290 Fontanar', 'gesfrio.com', ''],
  ['Alimentos', 'Panadería Calvete (pan y bollería de Horche)', '', '949 29 00 93', '', '',
   'C/ Las Fuentes 13, 19140 Horche', 'pandehorche.es', 'Sirve también los fines de semana.'],
  ['Ascensor', 'Orona', '', '949 88 03 85', '914 94 60 50', 'orona.madrid@orona.es',
   'Bulevar de Entrepeñas 14-16, 19005 Guadalajara', 'orona.es', ''],
  ['Menaje de cocina y averías', 'Comercial Plaza', '', '949 22 71 23', '', 'iplaza@comercialplaza.es',
   'C/ Hermanos Fernández Galiano 11D, 19004 Guadalajara', 'comercialplaza.es', ''],
  ['Menaje de cocina y averías', 'Hermanos Cela', '', '914 605 911', '949 210 614', 'hc@hermanoscela.com',
   'C/ Cavanilles 11-13, 28007 Madrid', 'hermanoscela.es',
   'Teléfono 2: su tienda de Guadalajara, Alcarria Hostelería (C/ Livorno 60, Pol. Ind. El Henares).'],
  ['Menaje de cocina y averías', 'Jospe Instalaciones', '', '949 215 431', '630 964 114', '',
   'C/ Felipe Solano Antelo 13, 19002 Guadalajara', '', ''],
  ['Electricidad y conexiones', 'Juper', '', '617 364 686', '949 330 034', '',
   'C/ Sigüenza 13, 19210 Yunquera de Henares', 'jupersl.com', ''],
  ['Electricidad y conexiones', 'Tecnalum', '', '949 25 45 16', '949 25 43 96', '',
   'C/ Juan de Austria 125, Pol. Ind. del Henares, 19004 Guadalajara', 'tecnalum.es', ''],
  ['Informática y dispositivos electrónicos', 'Boreal Comunicaciones', '', '949 200 907', '', 'info@borealcomunicaciones.com',
   'Camino de Alovera, Pol. Ind. La Quinta, parc. 3-6, naves 12-13, 19171 Cabanillas del Campo', 'borealcomunicaciones.com', ''],
  ['Ropa de cocina y mantenimiento', 'Suministros Sumifer', '', '949 22 44 11', '621 223 280', 'sumifer@sumifer.net',
   'C/ Ferial 66, 19002 Guadalajara', 'sumifer.net', 'En la lista original aparecía como «Suministros sumidero».'],
  ['Extintores', 'JOMAR · Alcarreña de Seguridad', '', '949 22 64 12', '659 77 45 85', 'info@jomar-extintores.com',
   'Av. de Cristóbal Colón 102, 19004 Guadalajara', 'jomar-extintores.com', 'Urgencias 24 horas: 608 634 266.']
];

// =====================================================================
// CONFIGURACIÓN INICIAL (ejecutar una vez desde el editor; se puede repetir sin perder datos)
// =====================================================================
function configurar() {
  limpiarCacheMemoria_();
  var props = PropertiesService.getScriptProperties();
  var tienePinProp = !!String((props && props.getProperty('PIN')) || '').trim();
  var tieneHojaProp = !!String((props && props.getProperty('HOJA_ID')) || '').trim();
  Logger.log('Propiedades del script → PIN: ' + (tienePinProp ? 'puesto' : 'NO puesto') +
    ' · HOJA_ID: ' + (tieneHojaProp ? 'puesto' : 'NO puesto'));

  var ss = libro_();
  Object.keys(HOJAS).forEach(function (nombre) {
    var sh = ss.getSheetByName(nombre);
    if (!sh) {
      sh = ss.insertSheet(nombre);
      MEM_.hojas[nombre] = sh;
    } else {
      MEM_.hojas[nombre] = sh;
    }
    var cab = HOJAS[nombre];
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold');
      sh.setFrozenRows(1);
      MEM_.datos[nombre] = [cab.slice()];
    } else {
      asegurarCabeceras_(nombre);
    }
    // Todo como texto (columnas completas): evita que Sheets convierta fechas o códigos.
    sh.getRange(2, 1, Math.max(1, sh.getMaxRows() - 1), Math.max(sh.getLastColumn(), cab.length)).setNumberFormat('@');
  });
  Object.keys(INICIALES).forEach(function (lista) {
    var nombreHoja = LISTAS[lista].hoja;
    var sh = hoja_(nombreHoja);
    if (sh.getLastRow() < 2 && INICIALES[lista].length) {
      var cab = HOJAS[nombreHoja];
      var filas = INICIALES[lista].map(function (n, i) {
        var o = { 'ID': LISTAS[lista].pref + rellena_(i + 1), 'Nombre': n, 'Activo': 'Sí', 'Orden': String(i + 1) };
        return cab.map(function (c) { return o[c] == null ? '' : o[c]; });
      });
      sh.getRange(2, 1, filas.length, cab.length).setValues(filas);
      delete MEM_.datos[nombreHoja];
    }
  });
  var shp = hoja_('Proveedores');
  if (shp.getLastRow() < 2) {
    var cabp = HOJAS['Proveedores'];
    var claves = Object.keys(PROV);
    var filasp = PROVEEDORES_INICIALES.map(function (d, i) {
      var o = { 'ID': 'V' + rellena_(i + 1), 'Activo': 'Sí', 'Orden': String(i + 1) };
      claves.forEach(function (k, j) { o[PROV[k]] = d[j] || ''; });
      return cabp.map(function (c) { return o[c] == null ? '' : o[c]; });
    });
    shp.getRange(2, 1, filasp.length, cabp.length).setValues(filasp);
    delete MEM_.datos['Proveedores'];
  }
  var h1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (h1 && ss.getSheets().length > 1 && h1.getLastRow() === 0) ss.deleteSheet(h1);

  // Migración v1.5.1: pasar tareas en «Esperando» a «En curso» y anotarlo en su seguimiento
  var migradasEsp = migrarEstadoEsperando_();

  var c = prepararCarpetas_();
  limpiarCacheMemoria_();
  Logger.log('Listo: pestañas revisadas' + (migradasEsp ? ' (' + migradasEsp + ' tarea(s) pasadas de Esperando a En curso)' : '') +
    '. Carpeta de fotos: ' + c.raiz.getUrl() +
    (c.compartida ? '' : '  ⚠️ No se pudo compartir con enlace (lo impide la organización): la app mostrará las fotos a través del script, algo más despacio.'));
  return 'ok';
}

function migrarEstadoEsperando_() {
  if (!hojaOpt_('Tareas')) return 0;
  var m = matriz_('Tareas');
  if (m.length < 2) return 0;
  var cab = m[0].map(String);
  var cId = cab.indexOf('ID'), cEst = cab.indexOf('Estado');
  if (cId < 0 || cEst < 0) return 0;
  var ahora = ahora_(), n = 0;
  for (var i = 1; i < m.length; i++) {
    if (m[i][cId] && String(m[i][cEst]) === 'Esperando') {
      var filaObj = leerFila_('Tareas', i + 1);
      var nuevaVer = (Number(filaObj['Versión']) || 1) + 1;
      escribirFila_('Tareas', i + 1, {
        'Estado': 'En curso',
        'Modificado el': ahora,
        'Versión': String(nuevaVer)
      });
      anotar_(String(m[i][cId]), 'Sistema', 'estado', 'Estado: Esperando → En curso (se quitó el estado Esperando)');
      n++;
    }
  }
  return n;
}

// =====================================================================
// ENTRADA DE LA APP Y SEGURIDAD DEL PIN
// =====================================================================
function pinActual_() {
  var enCodigo = String(PIN || '').trim();
  if (enCodigo) return enCodigo;
  var props = PropertiesService.getScriptProperties();
  return String((props && props.getProperty('PIN')) || '').trim();
}

function hojaIdActual_() {
  var enCodigo = String(HOJA_ID || '').trim();
  if (enCodigo) return enCodigo;
  var props = PropertiesService.getScriptProperties();
  return String((props && props.getProperty('HOJA_ID')) || '').trim();
}

function comprobarPin_(pinEnviado, quienRaw) {
  var real = pinActual_();
  if (!real) return { ok: false, error: 'Falta poner el PIN en las Propiedades del script (o en la variable PIN).', codigo: 'SIN_PIN' };
  var nom = texto_(quienRaw, 80).toLowerCase() || '_sin_nombre_';
  var cache = (typeof CacheService !== 'undefined' && CacheService && CacheService.getScriptCache) ? CacheService.getScriptCache() : null;
  var msgBloq = 'Demasiados intentos. Prueba de nuevo dentro de 15 minutos.';
  var kU = 'pin_f_' + nom, kBloqU = 'pin_b_' + nom;
  var kT = 'pin_f_total', kBloqT = 'pin_b_total';
  if (cache && (cache.get(kBloqT) || cache.get(kBloqU))) {
    return { ok: false, error: msgBloq, codigo: 'BLOQUEO' };
  }
  if (String(pinEnviado || '') !== real) {
    if (cache) {
      var nU = (Number(cache.get(kU)) || 0) + 1;
      var nT = (Number(cache.get(kT)) || 0) + 1;
      cache.put(kU, String(nU), PIN_BLOQUEO_SEG);
      cache.put(kT, String(nT), PIN_BLOQUEO_SEG);
      if (nU >= PIN_MAX_NOMBRE) cache.put(kBloqU, '1', PIN_BLOQUEO_SEG);
      if (nT >= PIN_MAX_TOTAL) cache.put(kBloqT, '1', PIN_BLOQUEO_SEG);
      if (nU >= PIN_MAX_NOMBRE || nT >= PIN_MAX_TOTAL) {
        return { ok: false, error: msgBloq, codigo: 'BLOQUEO' };
      }
    }
    return { ok: false, error: 'PIN incorrecto.', codigo: 'CLAVE' };
  }
  if (cache) cache.remove(kU);
  return null;
}

function doGet() {
  limpiarCacheMemoria_();
  return json_({ ok: true, datos: { app: 'Tareas', version: VERSION } });
}

function doPost(e) {
  var pet;
  try { pet = JSON.parse(e.postData.contents); }
  catch (err) { return json_({ ok: false, error: 'Petición no válida.' }); }
  return json_(atender(pet));
}

/** Lógica común (también la usa el modo demostración de la app). */
function atender(pet) {
  limpiarCacheMemoria_();
  try {
    if (!pet) return { ok: false, error: 'Petición no válida.' };
    if (pet.accion === 'ping') return { ok: true, datos: { version: VERSION, responsables: responsablesActivos_() } };
    var falloPin = comprobarPin_(pet.pin, pet.quien);
    if (falloPin) return falloPin;
    var quien = texto_(pet.quien, 80);
    if (responsablesActivos_().indexOf(quien) < 0) {
      return { ok: false, error: (quien ? '«' + quien + '» ya no está en la lista de responsables.' : 'Elige quién eres.') + ' Vuelve a entrar.', codigo: 'PERSONA' };
    }
    var d = pet.datos || {};
    switch (pet.accion) {
      case 'inicial': return { ok: true, datos: estado_() };
      case 'hechasAntiguas': return { ok: true, datos: { tareas: hechasAntiguas_() } };
      case 'guardarTarea': return conBloqueo_(function () { return guardarTarea_(d, quien); });
      case 'cambiarEstado': return conBloqueo_(function () { return cambiarEstado_(d.id, d.estado, quien, d); });
      case 'marcarSubtarea': return conBloqueo_(function () { return marcarSubtarea_(d, quien); });
      case 'borrarTarea': return conBloqueo_(function () { return borrarTarea_(d.id, quien); });
      case 'vistoTarea': return conBloqueo_(function () { return vistoTarea_(d.id, quien); });
      case 'registrarAviso': return conBloqueo_(function () { return registrarAviso_(d, quien); });
      case 'guardarElemento': return conBloqueo_(function () { return guardarElemento_(d.lista, d.elemento || {}, quien); });
      case 'borrarElemento': return conBloqueo_(function () { return borrarElemento_(d.lista, d.id, quien, d); });
      case 'guardarProveedor': return conBloqueo_(function () { return guardarProveedor_(d.proveedor || {}, quien); });
      case 'borrarProveedor': return conBloqueo_(function () { return borrarProveedor_(d.id, quien); });
      case 'subirFoto': return conBloqueo_(function () { return subirFoto_(d, quien); });
      case 'guardarFoto': return conBloqueo_(function () { return guardarFoto_(d, quien); });
      case 'borrarFoto': return conBloqueo_(function () { return borrarFoto_(d.id, quien); });
      case 'fotosATarea': return conBloqueo_(function () { return fotosATarea_(d.tareaId, d.fotos, quien); });
      case 'anotar': return conBloqueo_(function () { return anotarManual_(d, quien); });
      case 'editarAnotacion': return conBloqueo_(function () { return editarAnotacion_(d, quien); });
      case 'borrarAnotacion': return conBloqueo_(function () { return borrarAnotacion_(d.id, quien); });
      case 'verFoto': return verFoto_(d);
      default: return { ok: false, error: 'Acción desconocida.' };
    }
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

function conBloqueo_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'Otra persona está guardando. Inténtalo de nuevo.' };
  try {
    // Limpia datos leídos antes del bloqueo manteniendo abierto el libro (una sola lectura por pestaña dentro del bloqueo).
    MEM_.datos = {};
    var r = fn();
    if (r && r.ok !== false) {
      r.datos = r.datos || {};
      r.datos.estado = estado_();
    }
    return r;
  } finally {
    lock.releaseLock();
  }
}

// =====================================================================
// LECTURA (con recorte de Hechas a los últimos 6 meses)
// =====================================================================
function normalizarEstado_(e) {
  var s = String(e || '').trim();
  if (s === 'Esperando') return 'En curso';
  return ESTADOS.indexOf(s) >= 0 ? s : null;
}

function normalizarUnidadRep_(u) {
  var s = String(u || '').trim().toLowerCase();
  if (s === 'día' || s === 'dia' || s === 'días' || s === 'dias') return 'días';
  if (s === 'semana' || s === 'semanas') return 'semanas';
  if (s === 'mes' || s === 'meses') return 'meses';
  if (s === 'año' || s === 'ano' || s === 'años' || s === 'anos') return 'años';
  return '';
}

function normalizarRepeticion_(cadaRaw, unidadRaw) {
  var u = normalizarUnidadRep_(unidadRaw);
  var n = Math.floor(Number(cadaRaw) || 0);
  if (!u || n < 1) return { cada: 0, unidad: '' };
  if (n > 999) n = 999;
  return { cada: n, unidad: u };
}

function sumarPeriodo_(isoBase, cada, unidad) {
  var p = String(isoBase || '').split('-');
  var y = +p[0], m = +p[1] - 1, dia = +p[2];
  var n = Math.max(1, Math.floor(Number(cada) || 1));
  function fmt(d) {
    var yy = String(d.getFullYear());
    var mm = ('0' + (d.getMonth() + 1)).slice(-2);
    var dd = ('0' + d.getDate()).slice(-2);
    return yy + '-' + mm + '-' + dd;
  }
  if (unidad === 'días') return fmt(new Date(y, m, dia + n));
  if (unidad === 'semanas') return fmt(new Date(y, m, dia + n * 7));
  var totalMeses = (y * 12 + m) + (unidad === 'años' ? n * 12 : n);
  var ny = Math.floor(totalMeses / 12), nm = totalMeses % 12;
  var maxDia = new Date(ny, nm + 1, 0).getDate();
  return fmt(new Date(ny, nm, Math.min(dia, maxDia)));
}

function textoReglaRep_(cada, unidad) {
  var r = normalizarRepeticion_(cada, unidad);
  if (!r.unidad) return '';
  if (r.cada === 1) {
    return 'cada ' + ({ 'días': 'día', 'semanas': 'semana', 'meses': 'mes', 'años': 'año' }[r.unidad] || r.unidad);
  }
  return 'cada ' + r.cada + ' ' + r.unidad;
}

function mapearTarea_(t) {
  var rep = normalizarRepeticion_(t['Repetir cada'], t['Repetir unidad']);
  var estRaw = String(t['Estado'] || 'Pendiente');
  return {
    id: String(t['ID']), titulo: t['Título'], descripcion: t['Descripción'],
    categoriaId: String(t['Categoría ID'] || ''), categoria: t['Categoría'],
    espacioId: String(t['Espacio ID'] || ''), espacio: t['Espacio'], lugar: t['Lugar exacto'],
    prioridad: t['Prioridad'] || 'Media', urgente: t['Urgente'] === 'Sí',
    estado: estRaw === 'Esperando' ? 'En curso' : estRaw,
    responsable: t['Responsable'], limite: fecha_(t['Fecha límite']), notas: t['Notas'],
    creadoPor: t['Creado por'], creadoEl: marca_(t['Creado el']),
    modificadoPor: t['Modificado por'], modificadoEl: marca_(t['Modificado el']), hechaEl: marca_(t['Hecha el']),
    aviso: String(t['Aviso'] || ''),
    avisoFecha: marca_(t['Aviso fecha']), avisoPor: String(t['Aviso por'] || ''), avisoPara: String(t['Aviso para'] || ''),
    version: Number(t['Versión']) || 1,
    repetirCada: rep.cada, repetirUnidad: rep.unidad, siguienteId: String(t['Siguiente ID'] || '')
  };
}

function fechaCorteHechas_() {
  var h = new Date();
  var d = new Date(h.getFullYear(), h.getMonth() - 6, h.getDate());
  return Utilities.formatDate(d, ZONA, 'yyyy-MM-dd');
}

function fechaRefHecha_(t) {
  var m = marca_(t['Hecha el']) || marca_(t['Modificado el']) || marca_(t['Creado el']);
  return m ? m.slice(0, 10) : '';
}

function esHechaAntigua_(t, corte) {
  if (String(t['Estado'] || 'Pendiente') !== 'Hecha') return false;
  var ref = fechaRefHecha_(t);
  return !!(ref && ref < corte);
}

function hechasAntiguas_() {
  var corte = fechaCorteHechas_();
  return conSubtareas_(filas_('Tareas').filter(function (t) { return t['ID'] && esHechaAntigua_(t, corte); }).map(mapearTarea_));
}

function estado_() {
  var corte = fechaCorteHechas_();
  var numAntiguas = 0;
  var tareas = [];
  filas_('Tareas').forEach(function (t) {
    if (!t['ID']) return;
    if (esHechaAntigua_(t, corte)) { numAntiguas++; return; }
    tareas.push(mapearTarea_(t));
  });
  var listas = {};
  Object.keys(LISTAS).forEach(function (k) {
    listas[k] = filas_(LISTAS[k].hoja).filter(function (f) { return f['ID'] && f['Nombre']; }).map(function (f) {
      var o = { id: String(f['ID']), nombre: String(f['Nombre']), activo: f['Activo'] !== 'No', orden: Number(f['Orden']) || 0 };
      LISTAS[k].campos.forEach(function (c) { if (c !== 'nombre') o[c] = f[COLUMNA[c]] == null ? '' : String(f[COLUMNA[c]]); });
      return o;
    }).sort(function (a, b) { return a.orden - b.orden || a.nombre.localeCompare(b.nombre); });
  });
  return {
    tareas: conSubtareas_(tareas), espacios: listas.espacios, categorias: listas.categorias, responsables: listas.responsables,
    proveedores: proveedores_(), fotos: fotos_(), seguimiento: seguimiento_(),
    ajustes: { version: VERSION, estados: ESTADOS, prioridades: PRIORIDADES, hechasAntiguas: numAntiguas }
  };
}

// =====================================================================
// TAREAS Y CONTROL DE EDICIÓN SIMULTÁNEA
// =====================================================================
var NOMBRE_CAMPO_ = {
  titulo: 'el título', descripcion: 'la descripción', categoriaId: 'la categoría',
  espacioId: 'el espacio', lugar: 'el lugar exacto', prioridad: 'la prioridad',
  urgente: 'la urgencia', estado: 'el estado', responsable: 'el responsable',
  limite: 'la fecha de realización', notas: 'las notas', repetir: 'la repetición', subtareas: 'las subtareas'
};

function unirY_(arr) {
  if (!arr || !arr.length) return '';
  if (arr.length === 1) return arr[0];
  return arr.slice(0, -1).join(', ') + ' y ' + arr[arr.length - 1];
}

function legibleFechaCorta_(iso) {
  var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[3] + '/' + m[2] + '/' + m[1]) : String(iso || '');
}

function frasesCambioTarea_(antes, despues, campos) {
  var f = [], yaRep = false;
  (campos || []).forEach(function (k) {
    if (k === 'urgente') f.push(despues['Urgente'] === 'Sí' ? 'la marcó como urgente' : 'le quitó la marca de urgente');
    else if (k === 'estado') f.push('cambió el estado a ' + (despues['Estado'] || 'Pendiente'));
    else if (k === 'prioridad') f.push('cambió la prioridad a ' + (despues['Prioridad'] || 'Media'));
    else if (k === 'responsable') f.push(despues['Responsable'] ? 'se la asignó a ' + despues['Responsable'] : 'la dejó sin asignar');
    else if (k === 'limite') {
      var lim = fecha_(despues['Fecha límite']);
      f.push(lim ? 'puso fecha de realización ' + legibleFechaCorta_(lim) : 'quitó la fecha de realización');
    }
    else if (k === 'repetir') {
      if (!yaRep) {
        yaRep = true;
        var tr = textoReglaRep_(despues['Repetir cada'], despues['Repetir unidad']);
        f.push(tr ? 'puso repetición ' + tr : 'quitó la repetición');
      }
    }
    else if (NOMBRE_CAMPO_[k]) f.push('cambió ' + NOMBRE_CAMPO_[k]);
  });
  return unirY_(f) || 'hizo un cambio';
}

function guardarHistorialVersion_(id, numVer, quien, ahora, campos, frase) {
  var cache = (typeof CacheService !== 'undefined' && CacheService && CacheService.getScriptCache) ? CacheService.getScriptCache() : null;
  if (!cache) return;
  try {
    cache.put('tver_' + id + '_' + numVer, JSON.stringify({
      quien: quien,
      hora: String(ahora || '').slice(11, 16),
      campos: campos || [],
      frase: frase || 'hizo un cambio'
    }), 21600);
  } catch (e) {}
}

function camposDistintosBase_(base, actualMap) {
  if (!base || typeof base !== 'object') return [];
  var dif = [];
  ['titulo', 'descripcion', 'categoriaId', 'espacioId', 'lugar', 'prioridad', 'estado', 'responsable', 'limite', 'notas'].forEach(function (k) {
    if (base[k] !== undefined && String(base[k] || '').trim() !== String(actualMap[k] || '').trim()) dif.push(k);
  });
  if (base.urgente !== undefined && !!base.urgente !== !!actualMap.urgente) dif.push('urgente');
  if ((base.repetirCada !== undefined || base.repetirUnidad !== undefined) &&
      ((Number(base.repetirCada) || 0) !== (Number(actualMap.repetirCada) || 0) ||
       String(base.repetirUnidad || '') !== String(actualMap.repetirUnidad || ''))) {
    dif.push('repetir');
  }
  return dif;
}

function detectarConflicto_(id, verCliente, baseCliente, antesHoja, misCampos) {
  var verEnviada = Number(verCliente) || 0;
  var verHoja = Number(antesHoja['Versión']) || 1;
  if (!verEnviada || verEnviada >= verHoja) return null;

  var cache = (typeof CacheService !== 'undefined' && CacheService && CacheService.getScriptCache) ? CacheService.getScriptCache() : null;
  var camposOtro = [], frases = [], otroQuien = '', otraHora = '', faltanEnCache = false;
  for (var v = verEnviada + 1; v <= verHoja; v++) {
    var raw = cache ? cache.get('tver_' + id + '_' + v) : null;
    if (!raw) { faltanEnCache = true; continue; }
    try {
      var info = JSON.parse(raw);
      if (info.quien) otroQuien = info.quien;
      if (info.hora) otraHora = info.hora;
      (info.campos || []).forEach(function (c) { if (camposOtro.indexOf(c) < 0) camposOtro.push(c); });
      if (info.frase && frases.indexOf(info.frase) < 0) frases.push(info.frase);
    } catch (e) { faltanEnCache = true; }
  }

  if ((faltanEnCache || !camposOtro.length) && baseCliente) {
    var actualMap = mapearTarea_(antesHoja);
    camposDistintosBase_(baseCliente, actualMap).forEach(function (c) {
      if (camposOtro.indexOf(c) < 0) camposOtro.push(c);
    });
    if (!frases.length && camposOtro.length) {
      frases.push(frasesCambioTarea_({}, antesHoja, camposOtro));
    }
  }

  otroQuien = otroQuien || String(antesHoja['Modificado por'] || antesHoja['Creado por'] || 'Otra persona');
  otraHora = otraHora || marca_(antesHoja['Modificado el']).slice(11, 16);
  var fraseOtro = frases.length ? unirY_(frases) : 'la modificó';
  var txtHora = otraHora ? ' a las ' + otraHora : '';

  var solapados = (misCampos || []).filter(function (k) { return camposOtro.indexOf(k) >= 0; });
  if (solapados.length) {
    var nomSol = unirY_(solapados.map(function (k) { return NOMBRE_CAMPO_[k] || k; }));
    var hayOtrosSuyos = camposOtro.some(function (k) { return (misCampos || []).indexOf(k) < 0; });
    return 'Otra persona ha cambiado esta tarea — ' + otroQuien + ' ' + fraseOtro + txtHora +
      '. Como las dos personas cambiasteis ' + nomSol + ', se queda tu último valor' +
      (hayOtrosSuyos ? ' (el resto de sus cambios se conserva).' : '.');
  }
  return 'Otra persona ha cambiado esta tarea — ' + otroQuien + ' ' + fraseOtro + txtHora + '. Tu cambio se guarda sin quitar el suyo.';
}

function guardarTarea_(d, quien) {
  var id = String((d && d.id) || (d && d.tarea && d.tarea.id) || '');
  var ahora = ahora_();

  // Edición de una tarea existente (parcial por campos cambiados + control de versión)
  if (id) {
    var fila = buscarFila_('Tareas', 'ID', id);
    if (!fila) throw new Error('Esa tarea ya no existe (¿la borró otra persona?).');
    var antes = leerFila_('Tareas', fila);
    var c = (d.cambios && typeof d.cambios === 'object') ? d.cambios : (d.tarea || {});
    var tiene = function (k) { return Object.prototype.hasOwnProperty.call(c, k); };
    var o = {}, misCampos = [];

    if (tiene('titulo')) {
      var tit = texto_(c.titulo, 150);
      if (!tit) throw new Error('Falta el título.');
      o['Título'] = tit; misCampos.push('titulo');
    }
    if (tiene('descripcion')) { o['Descripción'] = texto_(c.descripcion, 2000); misCampos.push('descripcion'); }
    if (tiene('categoriaId')) {
      var cat = buscarElemento_('categorias', c.categoriaId);
      o['Categoría ID'] = cat ? cat.id : ''; o['Categoría'] = cat ? cat.nombre : '';
      misCampos.push('categoriaId');
    }
    if (tiene('espacioId')) {
      var esp = buscarElemento_('espacios', c.espacioId);
      o['Espacio ID'] = esp ? esp.id : ''; o['Espacio'] = esp ? esp.nombre : '';
      misCampos.push('espacioId');
    }
    if (tiene('lugar')) { o['Lugar exacto'] = texto_(c.lugar, 120); misCampos.push('lugar'); }
    if (tiene('prioridad')) {
      o['Prioridad'] = PRIORIDADES.indexOf(c.prioridad) >= 0 ? c.prioridad : 'Media';
      misCampos.push('prioridad');
    }
    if (tiene('urgente')) { o['Urgente'] = c.urgente ? 'Sí' : 'No'; misCampos.push('urgente'); }
    if (tiene('estado')) {
      var estNorm = normalizarEstado_(c.estado);
      o['Estado'] = estNorm || 'Pendiente';
      misCampos.push('estado');
    }
    if (tiene('responsable')) { o['Responsable'] = texto_(c.responsable, 60); misCampos.push('responsable'); }
    if (tiene('limite')) {
      var lim = texto_(c.limite, 10);
      if (lim && !/^\d{4}-\d{2}-\d{2}$/.test(lim)) throw new Error('Fecha de realización no válida.');
      o['Fecha límite'] = lim; misCampos.push('limite');
    }
    if (tiene('notas')) { o['Notas'] = texto_(c.notas, 2000); misCampos.push('notas'); }
    if (tiene('repetirCada') || tiene('repetirUnidad')) {
      var rawCada = tiene('repetirCada') ? c.repetirCada : antes['Repetir cada'];
      var rawUni = tiene('repetirUnidad') ? c.repetirUnidad : antes['Repetir unidad'];
      var repEd = normalizarRepeticion_(rawCada, rawUni);
      o['Repetir cada'] = repEd.cada ? String(repEd.cada) : '';
      o['Repetir unidad'] = repEd.unidad;
      misCampos.push('repetir');
    }
    if (tiene('subtareas')) misCampos.push('subtareas');

    var estadoAntes = normalizarEstado_(antes['Estado']) || 'Pendiente';
    var estadoFinal = tiene('estado') ? o['Estado'] : estadoAntes;
    var respFinal = tiene('responsable') ? o['Responsable'] : String(antes['Responsable'] || '');
    if (tiene('estado')) {
      o['Hecha el'] = estadoFinal === 'Hecha' ? (antes['Hecha el'] || ahora) : '';
      if (estadoFinal === 'Hecha') o['Aviso'] = '';
    }
    if (tiene('responsable')) {
      if (String(antes['Responsable'] || '') !== respFinal) {
        o['Aviso'] = (respFinal && respFinal !== quien && estadoFinal !== 'Hecha') ? quien : '';
      }
    }

    var verEnviada = d.version != null ? d.version : (d.tarea && d.tarea.version != null ? d.tarea.version : 0);
    var conflicto = detectarConflicto_(id, verEnviada, d.base || null, antes, misCampos);
    var nuevaVer = (Number(antes['Versión']) || 1) + 1;
    o['Modificado por'] = quien;
    o['Modificado el'] = ahora;
    o['Versión'] = String(nuevaVer);

    escribirFila_('Tareas', fila, o);
    var despues = leerFila_('Tareas', fila);
    guardarHistorialVersion_(id, nuevaVer, quien, ahora, misCampos, frasesCambioTarea_(antes, despues, misCampos));

    // Antes de crear la siguiente revisión, para que nazca con las subtareas ya actualizadas
    if (tiene('subtareas')) guardarSubtareas_(id, c.subtareas, quien, ahora);

    var cambios = cambiosTarea_(antes, despues);
    if (cambios.length) anotar_(id, quien, 'cambio', cambios.join('\n'));
    var sig = null;
    if (estadoAntes !== 'Hecha' && estadoFinal === 'Hecha') {
      sig = crearSiguienteSiRepite_(fila, quien, ahora);
    }
    if ((estadoAntes === 'Hecha') !== (estadoFinal === 'Hecha')) recalcularArchivo_(fotosDeTarea_(id));
    registrar_(quien, 'Modificar tarea', id, despues['Título']);
    return { ok: true, datos: { id: id, version: nuevaVer, conflicto: conflicto || null, siguiente: sig } };
  }

  // Alta de una tarea nueva
  var t = d.tarea || {};
  var titulo = texto_(t.titulo, 150);
  if (!titulo) throw new Error('Falta el título.');
  var prioridad = PRIORIDADES.indexOf(t.prioridad) >= 0 ? t.prioridad : 'Media';
  var estado = normalizarEstado_(t.estado) || 'Pendiente';
  var limite = texto_(t.limite, 10);
  if (limite && !/^\d{4}-\d{2}-\d{2}$/.test(limite)) throw new Error('Fecha de realización no válida.');
  var repN = normalizarRepeticion_(t.repetirCada, t.repetirUnidad);
  var catN = buscarElemento_('categorias', t.categoriaId);
  var espN = buscarElemento_('espacios', t.espacioId);
  var nuevoId = nuevoId_();
  var filaNueva = {
    'ID': nuevoId, 'Título': titulo, 'Descripción': texto_(t.descripcion, 2000),
    'Categoría ID': catN ? catN.id : '', 'Categoría': catN ? catN.nombre : '',
    'Espacio ID': espN ? espN.id : '', 'Espacio': espN ? espN.nombre : '', 'Lugar exacto': texto_(t.lugar, 120),
    'Prioridad': prioridad, 'Urgente': t.urgente ? 'Sí' : 'No', 'Estado': estado,
    'Responsable': texto_(t.responsable, 60), 'Fecha límite': limite, 'Notas': texto_(t.notas, 2000),
    'Creado por': quien, 'Creado el': ahora, 'Modificado por': quien, 'Modificado el': ahora,
    'Hecha el': estado === 'Hecha' ? ahora : '',
    'Aviso': (t.responsable && texto_(t.responsable, 60) !== quien && estado !== 'Hecha') ? quien : '',
    'Versión': '1',
    'Repetir cada': repN.cada ? String(repN.cada) : '',
    'Repetir unidad': repN.unidad,
    'Siguiente ID': ''
  };
  var txtRepN = textoReglaRep_(repN.cada, repN.unidad);
  anadirFila_('Tareas', filaNueva);
  if (t.subtareas) guardarSubtareas_(nuevoId, t.subtareas, quien, ahora);
  anotar_(nuevoId, quien, 'alta', 'Tarea apuntada' +
    (filaNueva['Responsable'] ? ' · Responsable: ' + filaNueva['Responsable'] : '') +
    (txtRepN ? ' · Repetir ' + txtRepN : ''));
  registrar_(quien, 'Nueva tarea', nuevoId, titulo);
  return { ok: true, datos: { id: nuevoId, version: 1 } };
}

function crearSiguienteSiRepite_(filaOrigen, quien, ahora) {
  var t = leerFila_('Tareas', filaOrigen);
  if (String(t['Estado']) !== 'Hecha') return null;
  if (String(t['Siguiente ID'] || '').trim()) return null; // ya se creó antes; al reabrir y volver a cerrar no se duplica
  var rep = normalizarRepeticion_(t['Repetir cada'], t['Repetir unidad']);
  if (!rep.unidad || !rep.cada) return null;

  var baseIso = fecha_(t['Fecha límite']) || ahora.slice(0, 10);
  var nuevaLimite = sumarPeriodo_(baseIso, rep.cada, rep.unidad);
  var sigId = nuevoId_();
  var resp = String(t['Responsable'] || '');

  escribirFila_('Tareas', filaOrigen, { 'Siguiente ID': sigId });

  var filaSig = {
    'ID': sigId,
    'Título': String(t['Título'] || ''),
    'Descripción': String(t['Descripción'] || ''),
    'Categoría ID': String(t['Categoría ID'] || ''),
    'Categoría': String(t['Categoría'] || ''),
    'Espacio ID': String(t['Espacio ID'] || ''),
    'Espacio': String(t['Espacio'] || ''),
    'Lugar exacto': String(t['Lugar exacto'] || ''),
    'Prioridad': String(t['Prioridad'] || 'Media'),
    'Urgente': t['Urgente'] === 'Sí' ? 'Sí' : 'No',
    'Estado': 'Pendiente',
    'Responsable': resp,
    'Fecha límite': nuevaLimite,
    'Notas': '',
    'Creado por': quien,
    'Creado el': ahora,
    'Modificado por': quien,
    'Modificado el': ahora,
    'Hecha el': '',
    'Aviso': (resp && resp !== quien) ? quien : '',
    'Versión': '1',
    'Repetir cada': String(rep.cada),
    'Repetir unidad': rep.unidad,
    'Siguiente ID': ''
  };
  anadirFila_('Tareas', filaSig);
  copiarSubtareas_(String(t['ID']), sigId);

  var txtSeg = 'Siguiente revisión creada: ' + legibleFechaCorta_(nuevaLimite);
  anotar_(String(t['ID']), quien, 'cambio', txtSeg);
  anotar_(sigId, quien, 'alta', txtSeg);
  registrar_(quien, 'Siguiente revisión', sigId, t['Título'] + ' (' + nuevaLimite + ')');
  return { id: sigId, limite: nuevaLimite };
}

function cambiarEstado_(id, estadoRaw, quien, d) {
  var estado = normalizarEstado_(estadoRaw);
  if (!estado) throw new Error('Estado no válido.');
  var fila = buscarFila_('Tareas', 'ID', id);
  if (!fila) throw new Error('Esa tarea ya no existe.');
  var antes = leerFila_('Tareas', fila);
  var ahora = ahora_();
  var previo = normalizarEstado_(antes['Estado']) || 'Pendiente';
  var verEnviada = (d && d.version != null) ? d.version : 0;
  var conflicto = detectarConflicto_(id, verEnviada, (d && d.base) || null, antes, ['estado']);
  var nuevaVer = (Number(antes['Versión']) || 1) + 1;
  var u = {
    'Estado': estado, 'Modificado por': quien, 'Modificado el': ahora,
    'Hecha el': estado === 'Hecha' ? (antes['Hecha el'] || ahora) : '',
    'Versión': String(nuevaVer)
  };
  if (estado === 'Hecha') u['Aviso'] = '';
  escribirFila_('Tareas', fila, u);
  var despues = leerFila_('Tareas', fila);
  guardarHistorialVersion_(id, nuevaVer, quien, ahora, ['estado'], frasesCambioTarea_(antes, despues, ['estado']));
  var sig = null;
  if (previo !== estado) {
    anotar_(id, quien, 'estado', 'Estado: ' + previo + ' → ' + estado);
    if (previo !== 'Hecha' && estado === 'Hecha') {
      sig = crearSiguienteSiRepite_(fila, quien, ahora);
    }
    if ((previo === 'Hecha') !== (estado === 'Hecha')) recalcularArchivo_(fotosDeTarea_(id));
  }
  registrar_(quien, 'Estado: ' + estado, id, antes['Título']);
  return { ok: true, datos: { id: id, version: nuevaVer, conflicto: conflicto || null, siguiente: sig } };
}

function vistoTarea_(id, quien) {
  var fila = buscarFila_('Tareas', 'ID', id);
  if (!fila) return { ok: true, datos: { id: id } };
  var t = leerFila_('Tareas', fila);
  if (String(t['Responsable'] || '') === quien && t['Aviso']) {
    escribirFila_('Tareas', fila, { 'Aviso': '' });
  }
  return { ok: true, datos: { id: id } };
}

function registrarAviso_(d, quien) {
  var id = String((d && (d.tareaId || d.id)) || '');
  var fila = buscarFila_('Tareas', 'ID', id);
  if (!fila) throw new Error('Esa tarea ya no existe.');
  var antes = leerFila_('Tareas', fila);
  var resp = String(antes['Responsable'] || '');
  if (!resp) throw new Error('Esta tarea no tiene responsable asignado.');
  var esRecordatorio = String(antes['Aviso para'] || '') === resp;
  var ahora = ahora_();
  escribirFila_('Tareas', fila, { 'Aviso fecha': ahora, 'Aviso por': quien, 'Aviso para': resp });
  var txt = quien + (esRecordatorio ? ' copió un recordatorio para ' : ' copió el aviso para ') + resp;
  anotar_(id, quien, 'aviso', txt);
  registrar_(quien, esRecordatorio ? 'Recordatorio WhatsApp' : 'Aviso WhatsApp', id, resp);
  return { ok: true, datos: { id: id, tarea: mapearTarea_(leerFila_('Tareas', fila)) } };
}

function borrarTarea_(id, quien) {
  var fila = buscarFila_('Tareas', 'ID', id);
  if (!fila) throw new Error('Esa tarea ya no existe.');
  var antes = leerFila_('Tareas', fila);
  borrarFila_('Tareas', fila);
  // Sus fotos se quedan en el repositorio (sin esta tarea); su seguimiento se borra con ella.
  var fotos = fotosDeTarea_(id);
  fotos.forEach(function (fid) {
    var ff = buscarFila_('Fotos', 'ID', fid);
    if (ff) escribirFila_('Fotos', ff, { 'Tareas': lista_(leerFila_('Fotos', ff)['Tareas']).filter(function (x) { return x !== String(id); }).join(',') });
  });
  recalcularArchivo_(fotos);
  borrarFilasDonde_('Seguimiento', 'Tarea ID', id);
  borrarFilasDonde_('Subtareas', 'Tarea ID', id);
  registrar_(quien, 'Borrar tarea', id, antes['Título']);
  return { ok: true, datos: { id: id } };
}

// =====================================================================
// SUBTAREAS (v1.6.0): lista de casillas dentro de una tarea, en dos niveles
// =====================================================================
var SUB_MAX = 100;        // subtareas por tarea
var SUB_TEXTO_MAX = 200;

/** Ordena las filas de una tarea (cada principal seguida de las suyas) y calcula el nivel (0 o 1). */
function ordenarSubtareas_(filas) {
  var porId = {}, hijas = {}, out = [];
  var arr = filas.slice().sort(function (a, b) { return (Number(a['Orden']) || 0) - (Number(b['Orden']) || 0); });
  arr.forEach(function (f) { porId[String(f['ID'])] = f; });
  var padreDe = function (f) {
    var p = String(f['Padre ID'] || '');
    return p && porId[p] && p !== String(f['ID']) && !porId[String(porId[p]['Padre ID'] || '')] ? p : '';
  };
  arr.forEach(function (f) { var p = padreDe(f); if (p) (hijas[p] = hijas[p] || []).push(f); });
  arr.forEach(function (f) {
    if (padreDe(f)) return;
    out.push({ f: f, nivel: 0 });
    (hijas[String(f['ID'])] || []).forEach(function (h) { out.push({ f: h, nivel: 1 }); });
  });
  return out.map(function (x) {
    return { id: String(x.f['ID']), nivel: x.nivel, texto: String(x.f['Texto']), hecha: x.f['Hecha'] === 'Sí',
             por: String(x.f['Hecha por'] || ''), el: marca_(x.f['Hecha el']) };
  });
}

function subtareasDe_(tareaId) {
  if (!hojaOpt_('Subtareas')) return [];
  return ordenarSubtareas_(filas_('Subtareas').filter(function (f) { return f['ID'] && String(f['Tarea ID']) === String(tareaId); }));
}

/** Añade a cada tarea su lista «sub» (una sola lectura de la pestaña). */
function conSubtareas_(tareas) {
  var por = {};
  if (hojaOpt_('Subtareas')) filas_('Subtareas').forEach(function (f) {
    if (f['ID'] && f['Tarea ID']) (por[String(f['Tarea ID'])] = por[String(f['Tarea ID'])] || []).push(f);
  });
  tareas.forEach(function (t) { t.sub = por[t.id] ? ordenarSubtareas_(por[t.id]) : []; });
  return tareas;
}

/** Una subtarea con otras dentro está hecha solo cuando lo están todas las suyas. */
function derivarSubtareas_(lista, quien, ahora) {
  lista.forEach(function (x, i) {
    if (x.nivel !== 0 || !lista[i + 1] || lista[i + 1].nivel !== 1) return;
    var todas = true;
    for (var j = i + 1; j < lista.length && lista[j].nivel === 1; j++) if (!lista[j].hecha) todas = false;
    if (x.hecha !== todas) { x.hecha = todas; x.por = todas ? quien : ''; x.el = todas ? ahora : ''; }
  });
  return lista;
}

/** Escribe la lista completa de una tarea: crea las nuevas (sin id) y solo toca las filas que cambian. */
function escribirSubtareas_(tareaId, lista) {
  var padre = '';
  lista.forEach(function (x, i) {
    if (!x.id) { x.id = nuevoIdEn_('Subtareas', 'U'); x.nueva = true; }
    if (x.nivel === 0) padre = x.id;
    var o = { 'ID': x.id, 'Tarea ID': String(tareaId), 'Padre ID': x.nivel === 1 ? padre : '', 'Texto': x.texto,
              'Hecha': x.hecha ? 'Sí' : 'No', 'Hecha por': x.por || '', 'Hecha el': x.el || '', 'Orden': String(i + 1) };
    if (x.nueva) { anadirFila_('Subtareas', o); return; }
    var fila = buscarFila_('Subtareas', 'ID', x.id), a = leerFila_('Subtareas', fila);
    var igual = Object.keys(o).every(function (k) { return (k === 'Hecha el' ? marca_(a[k]) : String(a[k])) === o[k]; });
    if (!igual) escribirFila_('Subtareas', fila, o);
  });
}

/**
 * Guarda los cambios de la lista hechos en la app: s.lista (orden, nivel y textos) y s.borradas (ids).
 * Lo que otra persona haya añadido mientras tanto se conserva; lo que haya borrado no vuelve.
 */
function guardarSubtareas_(tareaId, s, quien, ahora) {
  var lista = [].concat((s && s.lista) || []), borradas = [].concat((s && s.borradas) || []).map(String);
  if (!lista.length && !borradas.length) return;
  hoja_('Subtareas');
  var actuales = subtareasDe_(tareaId), porId = {}, out = [], puestas = {};
  actuales.forEach(function (x) { porId[x.id] = x; });
  lista.forEach(function (x) {
    var id = String(x.id || ''), texto = x.texto == null ? null : texto_(String(x.texto).replace(/\s+/g, ' '), SUB_TEXTO_MAX);
    var nivel = Number(x.nivel) === 1 && out.length ? 1 : 0;
    if (id) {
      var a = porId[id];
      if (!a || puestas[id] || borradas.indexOf(id) >= 0) return;
      puestas[id] = true;
      out.push({ id: id, nivel: nivel, texto: texto || a.texto, hecha: a.hecha, por: a.por, el: a.el });
    } else if (texto) {
      out.push({ id: '', nivel: nivel, texto: texto, hecha: !!x.hecha, por: x.hecha ? quien : '', el: x.hecha ? ahora : '' });
    }
  });
  // Añadidas por otra persona: detrás de las de su grupo, o al final
  var padre = '';
  actuales.forEach(function (a) {
    if (a.nivel === 0) padre = a.id;
    if (puestas[a.id] || borradas.indexOf(a.id) >= 0) return;
    var n = { id: a.id, nivel: 0, texto: a.texto, hecha: a.hecha, por: a.por, el: a.el }, pos = -1;
    if (a.nivel === 1) out.forEach(function (o, i) { if (o.id === padre && o.nivel === 0) pos = i; });
    if (pos < 0) { out.push(n); return; }
    n.nivel = 1; pos++;
    while (pos < out.length && out[pos].nivel === 1) pos++;
    out.splice(pos, 0, n);
  });
  if (out.length > SUB_MAX) throw new Error('Una tarea puede tener como máximo ' + SUB_MAX + ' subtareas.');
  borradas.forEach(function (id) { if (porId[id]) borrarFila_('Subtareas', buscarFila_('Subtareas', 'ID', id)); });
  escribirSubtareas_(tareaId, derivarSubtareas_(out, quien, ahora));
}

/** Marca o desmarca una casilla al instante. La principal arrastra a las suyas. No cambia la versión de la tarea. */
function marcarSubtarea_(d, quien) {
  var fila = buscarFila_('Subtareas', 'ID', d.id);
  if (!fila) throw new Error('Esa subtarea ya no existe (¿la borró otra persona?).');
  var tareaId = String(leerFila_('Subtareas', fila)['Tarea ID']), ahora = ahora_(), hecha = !!d.hecha;
  var lista = subtareasDe_(tareaId), dentro = false;
  lista.forEach(function (x) {
    var toca = x.id === String(d.id);
    if (x.nivel === 0) dentro = toca;
    if ((toca || (dentro && x.nivel === 1)) && x.hecha !== hecha) { x.hecha = hecha; x.por = hecha ? quien : ''; x.el = hecha ? ahora : ''; }
  });
  derivarSubtareas_(lista, quien, ahora);
  escribirSubtareas_(tareaId, lista);
  return { ok: true, datos: { tareaId: tareaId, sub: subtareasDe_(tareaId) } };
}

/** La siguiente revisión de una tarea que se repite nace con las mismas subtareas, sin marcar. */
function copiarSubtareas_(deId, aId) {
  var l = subtareasDe_(deId).map(function (x) { return { id: '', nivel: x.nivel, texto: x.texto, hecha: false }; });
  if (l.length) escribirSubtareas_(aId, l);
}

// =====================================================================
// LISTAS (espacios, categorías, responsables)
// =====================================================================
function guardarElemento_(lista, e, quien) {
  var L = LISTAS[lista];
  if (!L) throw new Error('Lista desconocida.');
  var nombre = texto_(e.nombre, 80);
  if (!nombre) throw new Error('Falta el nombre.');
  var existentes = filas_(L.hoja);
  var repetido = existentes.filter(function (f) {
    return String(f['Nombre']).trim().toLowerCase() === nombre.toLowerCase() && String(f['ID']) !== String(e.id || '');
  })[0];
  if (repetido) throw new Error('Ya existe «' + nombre + '».');
  var o = { 'Nombre': nombre, 'Activo': e.activo === false ? 'No' : 'Sí' };
  if (lista === 'responsables' && e.id && e.activo === false && esQuien_(e.id, quien)) throw new Error('No puedes desactivarte a ti misma/o. Pide a otra persona que lo haga.');
  L.campos.forEach(function (c) { if (c !== 'nombre') o[COLUMNA[c]] = texto_(e[c], 40); });
  if (e.id) {
    var fila = buscarFila_(L.hoja, 'ID', e.id);
    if (!fila) throw new Error('Ese elemento ya no existe.');
    var antes = leerFila_(L.hoja, fila);
    escribirFila_(L.hoja, fila, o);
    if (String(antes['Nombre']) !== nombre) renombrarEnTareas_(lista, e.id, String(antes['Nombre']), nombre);
    registrar_(quien, 'Modificar ' + lista, e.id, nombre);
    return { ok: true, datos: { id: e.id } };
  }
  var max = 0, orden = 0;
  existentes.forEach(function (f) {
    var n = parseInt(String(f['ID']).slice(1), 10); if (n > max) max = n;
    var r = Number(f['Orden']) || 0; if (r > orden) orden = r;
  });
  o['ID'] = L.pref + rellena_(max + 1);
  o['Orden'] = String(orden + 1);
  anadirFila_(L.hoja, o);
  registrar_(quien, 'Nuevo en ' + lista, o['ID'], nombre);
  return { ok: true, datos: { id: o['ID'] } };
}

function borrarElemento_(lista, id, quien, d) {
  var L = LISTAS[lista];
  if (!L) throw new Error('Lista desconocida.');
  var fila = buscarFila_(L.hoja, 'ID', id);
  if (!fila) throw new Error('Ese elemento ya no existe.');
  var antes = leerFila_(L.hoja, fila);
  var nombreViejo = String(antes['Nombre']);

  if (lista === 'responsables') {
    if (nombreViejo === quien) throw new Error('No puedes borrarte a ti misma/o. Pide a otra persona que lo haga.');
    var mTar = matriz_('Tareas');
    var cabT = mTar.length ? mTar[0].map(String) : [];
    var cId = cabT.indexOf('ID'), cResp = cabT.indexOf('Responsable'), cEst = cabT.indexOf('Estado');
    var filasAbiertas = [];
    for (var i = 1; i < mTar.length; i++) {
      if (mTar[i][cId] && String(mTar[i][cResp] || '') === nombreViejo && String(mTar[i][cEst] || 'Pendiente') !== 'Hecha') {
        filasAbiertas.push(i + 1);
      }
    }
    if (filasAbiertas.length) {
      if (!d || !Object.prototype.hasOwnProperty.call(d, 'pasarA')) {
        var nAb = filasAbiertas.length;
        return {
          ok: false, codigo: 'TAREAS_ABIERTAS', abiertas: nAb,
          error: 'Tiene ' + nAb + ' tarea' + (nAb === 1 ? ' abierta' : 's abiertas') + '. ¿A quién se las pasamos?'
        };
      }
      var destino = texto_(d.pasarA, 60);
      if (destino) {
        var activos = responsablesActivos_().filter(function (n) { return n !== nombreViejo; });
        if (activos.indexOf(destino) < 0) throw new Error('Elige un responsable activo o «Sin asignar».');
      }
      var ahora = ahora_();
      var etDestino = destino || 'sin asignar';
      filasAbiertas.forEach(function (numFila) {
        var tAntes = leerFila_('Tareas', numFila);
        var nuevaVer = (Number(tAntes['Versión']) || 1) + 1;
        var u = {
          'Responsable': destino,
          'Modificado por': quien,
          'Modificado el': ahora,
          'Versión': String(nuevaVer),
          'Aviso': (destino && destino !== quien) ? quien : ''
        };
        escribirFila_('Tareas', numFila, u);
        var tid = String(tAntes['ID']);
        guardarHistorialVersion_(tid, nuevaVer, quien, ahora, ['responsable'], destino ? 'se la asignó a ' + destino : 'la dejó sin asignar');
        anotar_(tid, quien, 'cambio', 'Pasada de ' + nombreViejo + ' a ' + etDestino + ' al borrar a ' + nombreViejo);
      });
    }
    // Las tareas Hechas NO se tocan: conservan el nombre antiguo para el historial.
    borrarFila_(L.hoja, fila);
    registrar_(quien, 'Borrar de ' + lista, id, nombreViejo + (filasAbiertas.length ? ' (tareas pasadas a ' + (texto_(d.pasarA, 60) || 'sin asignar') + ')' : ''));
    return { ok: true, datos: { id: id, reasignadas: filasAbiertas.length } };
  }

  var usos = filas_('Tareas').filter(function (t) {
    return String(t[L.enTareas[0]]) === String(id);
  }).length;
  if (usos) {
    return { ok: false, codigo: 'EN_USO', usos: usos,
             error: '«' + nombreViejo + '» se usa en ' + usos + ' tarea' + (usos === 1 ? '' : 's') + '. Puedes desactivarlo para que no aparezca al crear tareas nuevas.' };
  }
  borrarFila_(L.hoja, fila);
  registrar_(quien, 'Borrar de ' + lista, id, nombreViejo);
  return { ok: true, datos: { id: id } };
}

// =====================================================================
// PROVEEDORES (agenda de teléfonos y datos de contacto)
// =====================================================================
function proveedores_() {
  if (!hojaOpt_('Proveedores')) return [];
  return filas_('Proveedores').filter(function (f) { return f['ID'] && (f['Empresa'] || f['Servicio']); }).map(function (f) {
    var o = { id: String(f['ID']), activo: f['Activo'] !== 'No', orden: Number(f['Orden']) || 0 };
    Object.keys(PROV).forEach(function (k) { o[k] = f[PROV[k]] == null ? '' : String(f[PROV[k]]); });
    return o;
  }).sort(function (a, b) { return a.orden - b.orden || a.empresa.localeCompare(b.empresa); });
}

function guardarProveedor_(p, quien) {
  hoja_('Proveedores');
  var o = {};
  Object.keys(PROV).forEach(function (k) { o[PROV[k]] = texto_(p[k], PROV_MAX[k]); });
  if (!o['Empresa']) throw new Error('Falta el nombre de la empresa o persona.');
  if (!o['Servicio']) throw new Error('Falta el servicio (ej.: Fontanería).');
  if (o['Email'] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o['Email'])) throw new Error('El correo no parece válido.');
  o['Activo'] = p.activo === false ? 'No' : 'Sí';
  if (p.id) {
    var fila = buscarFila_('Proveedores', 'ID', p.id);
    if (!fila) throw new Error('Ese proveedor ya no existe (¿lo borró otra persona?).');
    escribirFila_('Proveedores', fila, o);
    registrar_(quien, 'Modificar proveedor', p.id, o['Empresa']);
    return { ok: true, datos: { id: p.id } };
  }
  var max = 0, orden = 0;
  filas_('Proveedores').forEach(function (f) {
    var n = parseInt(String(f['ID']).slice(1), 10); if (n > max) max = n;
    var r = Number(f['Orden']) || 0; if (r > orden) orden = r;
  });
  o['ID'] = 'V' + rellena_(max + 1);
  o['Orden'] = String(orden + 1);
  anadirFila_('Proveedores', o);
  registrar_(quien, 'Nuevo proveedor', o['ID'], o['Empresa']);
  return { ok: true, datos: { id: o['ID'] } };
}

function borrarProveedor_(id, quien) {
  var fila = buscarFila_('Proveedores', 'ID', id);
  if (!fila) throw new Error('Ese proveedor ya no existe.');
  var antes = leerFila_('Proveedores', fila);
  borrarFila_('Proveedores', fila);
  registrar_(quien, 'Borrar proveedor', id, antes['Empresa']);
  return { ok: true, datos: { id: id } };
}

// =====================================================================
// FOTOS (repositorio en Google Drive) y SEGUIMIENTO de cada tarea
// =====================================================================
/** Crea (si faltan) la carpeta de fotos y su subcarpeta «Archivo», y comparte la carpeta con enlace. */
function prepararCarpetas_() {
  var props = PropertiesService.getScriptProperties();
  var raiz = carpetaPorId_(props.getProperty('CARPETA_FOTOS'));
  if (!raiz) { raiz = DriveApp.createFolder(CARPETA_FOTOS); props.setProperty('CARPETA_FOTOS', raiz.getId()); }
  var arch = carpetaPorId_(props.getProperty('CARPETA_ARCHIVO'));
  if (!arch) { arch = raiz.createFolder(CARPETA_ARCHIVO); props.setProperty('CARPETA_ARCHIVO', arch.getId()); }
  var compartida = true;
  try { raiz.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { compartida = false; }
  return { raiz: raiz, archivo: arch, compartida: compartida };
}

function carpetaPorId_(id) {
  if (!id) return null;
  try { var f = DriveApp.getFolderById(id); return f.isTrashed() ? null : f; } catch (e) { return null; }
}

function carpetas_() {
  var props = PropertiesService.getScriptProperties();
  var raiz = carpetaPorId_(props.getProperty('CARPETA_FOTOS')), arch = carpetaPorId_(props.getProperty('CARPETA_ARCHIVO'));
  if (!raiz || !arch) throw new Error('Falta la carpeta de fotos en Drive. Ejecuta configurar() en Apps Script.');
  return { raiz: raiz, archivo: arch };
}

function fotos_() {
  if (!hojaOpt_('Fotos')) return [];
  return filas_('Fotos').filter(function (f) { return f['ID'] && f['Archivo ID']; }).map(function (f) {
    return { id: String(f['ID']), fecha: marca_(f['Fecha']), usuario: String(f['Usuario'] || ''), archivo: String(f['Archivo ID']),
             nota: String(f['Nota'] || ''), tareas: lista_(f['Tareas']), archivada: f['Archivada'] === 'Sí' };
  }).sort(function (a, b) { return b.fecha.localeCompare(a.fecha) || b.id.localeCompare(a.id); });
}

function seguimiento_() {
  if (!hojaOpt_('Seguimiento')) return [];
  return filas_('Seguimiento').filter(function (f) { return f['ID'] && f['Tarea ID']; }).map(function (f) {
    return { id: String(f['ID']), tareaId: String(f['Tarea ID']), fecha: marca_(f['Fecha']), usuario: String(f['Usuario'] || ''),
             tipo: String(f['Tipo'] || 'nota'), texto: String(f['Texto'] || ''), fotos: lista_(f['Fotos']) };
  });
}

/** Nueva foto: se guarda en Drive y en la pestaña Fotos. Si llega con tareaId, queda asignada y se anota en su seguimiento. */
function subirFoto_(d, quien) {
  var tipo = String(d.tipo || 'image/jpeg');
  if (!FOTO_TIPOS[tipo]) throw new Error('Formato de imagen no admitido (usa JPG o PNG).');
  var b64 = String(d.base64 || '').replace(/^data:[^,]*,/, '');
  if (!b64) throw new Error('No ha llegado ninguna imagen.');
  if (b64.length > FOTO_MAX) throw new Error('La imagen es demasiado grande.');
  var tareaId = d.tareaId ? String(d.tareaId) : '';
  var tareas = tareaId ? tareasPorId_() : {};
  if (tareaId && !tareas[tareaId]) throw new Error('Esa tarea ya no existe.');
  var c = carpetas_();
  var id = nuevoIdEn_('Fotos', 'F');
  var archivo = c.raiz.createFile(Utilities.newBlob(Utilities.base64Decode(b64), tipo, id + '.' + FOTO_TIPOS[tipo]));
  try { archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  anadirFila_('Fotos', { 'ID': id, 'Fecha': ahora_(), 'Usuario': quien, 'Archivo ID': archivo.getId(),
                         'Nota': texto_(d.nota, 300), 'Tareas': tareaId, 'Archivada': '' });
  if (tareaId) {
    anotar_(tareaId, quien, 'foto', 'Foto añadida', [id]);
    recalcularArchivo_([id]);
  }
  registrar_(quien, 'Nueva foto', id, tareaId ? tareas[tareaId].titulo : 'sin asignar');
  return { ok: true, datos: { id: id } };
}

/** Cambia la nota y/o las tareas de una foto (una foto puede estar en varias tareas). */
function guardarFoto_(d, quien) {
  var fila = buscarFila_('Fotos', 'ID', d.id);
  if (!fila) throw new Error('Esa foto ya no existe (¿la borró otra persona?).');
  var antes = leerFila_('Fotos', fila);
  var o = {};
  if (d.nota != null) o['Nota'] = texto_(d.nota, 300);
  if (d.tareas) {
    var tareas = tareasPorId_(), nuevas = [];
    [].concat(d.tareas).forEach(function (x) { x = String(x); if (tareas[x] && nuevas.indexOf(x) < 0) nuevas.push(x); });
    var viejas = lista_(antes['Tareas']);
    o['Tareas'] = nuevas.join(',');
    nuevas.filter(function (x) { return viejas.indexOf(x) < 0; }).forEach(function (x) { anotar_(x, quien, 'foto', 'Foto añadida', [String(d.id)]); });
    viejas.filter(function (x) { return nuevas.indexOf(x) < 0 && tareas[x]; }).forEach(function (x) { anotar_(x, quien, 'foto', 'Foto quitada de la tarea'); });
  }
  escribirFila_('Fotos', fila, o);
  recalcularArchivo_([String(d.id)]);
  registrar_(quien, 'Modificar foto', d.id, o['Tareas'] != null ? (o['Tareas'] || 'sin asignar') : 'nota');
  return { ok: true, datos: { id: d.id } };
}

/** Añade varias fotos del repositorio a una tarea, con una sola entrada en su seguimiento. */
function fotosATarea_(tareaId, ids, quien, sinAnotar) {
  var tareas = tareasPorId_();
  if (!tareas[tareaId]) throw new Error('Esa tarea ya no existe.');
  var anadidas = [];
  [].concat(ids || []).forEach(function (fid) {
    var fila = buscarFila_('Fotos', 'ID', fid);
    if (!fila) return;
    var ts = lista_(leerFila_('Fotos', fila)['Tareas']);
    if (ts.indexOf(String(tareaId)) < 0) { ts.push(String(tareaId)); escribirFila_('Fotos', fila, { 'Tareas': ts.join(',') }); }
    anadidas.push(String(fid));
  });
  if (anadidas.length && !sinAnotar) anotar_(tareaId, quien, 'foto', anadidas.length === 1 ? 'Foto añadida' : anadidas.length + ' fotos añadidas', anadidas);
  recalcularArchivo_(anadidas);
  if (!sinAnotar) registrar_(quien, 'Fotos a tarea', tareaId, anadidas.join(','));
  return { ok: true, datos: { id: tareaId, fotos: anadidas } };
}

function borrarFoto_(id, quien) {
  var fila = buscarFila_('Fotos', 'ID', id);
  if (!fila) throw new Error('Esa foto ya no existe.');
  var antes = leerFila_('Fotos', fila);
  try { DriveApp.getFileById(String(antes['Archivo ID'])).setTrashed(true); } catch (e) { /* ya no estaba en Drive */ }
  borrarFila_('Fotos', fila);
  var tareas = tareasPorId_();
  lista_(antes['Tareas']).forEach(function (x) { if (tareas[x]) anotar_(x, quien, 'foto', 'Foto borrada del repositorio'); });
  registrar_(quien, 'Borrar foto', id, String(antes['Archivo ID']));
  return { ok: true, datos: { id: id } };
}

/** La imagen a través del script (por si Drive no deja verla con el enlace). */
function verFoto_(d) {
  var fila = buscarFila_('Fotos', 'ID', d.id);
  if (!fila) return { ok: false, error: 'Esa foto ya no existe.' };
  var archivo = DriveApp.getFileById(String(leerFila_('Fotos', fila)['Archivo ID']));
  var blob = null;
  if (!d.grande) { try { blob = archivo.getThumbnail(); } catch (e) { blob = null; } }
  blob = blob || archivo.getBlob();
  return { ok: true, datos: { data: 'data:' + (blob.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(blob.getBytes()) } };
}

/** Entrada escrita a mano en el seguimiento (texto y/o fotos del repositorio). */
function anotarManual_(d, quien) {
  var tareaId = String(d.tareaId || '');
  if (!tareasPorId_()[tareaId]) throw new Error('Esa tarea ya no existe.');
  var texto = texto_(d.texto, 2000);
  var fotos = [].concat(d.fotos || []).map(String).filter(function (f) { return buscarFila_('Fotos', 'ID', f); });
  if (!texto && !fotos.length) throw new Error('Escribe algo o añade una foto.');
  if (fotos.length) fotosATarea_(tareaId, fotos, quien, true);
  var id = anotar_(tareaId, quien, 'nota', texto, fotos);
  registrar_(quien, 'Seguimiento', tareaId, texto);
  return { ok: true, datos: { id: id } };
}

function editarAnotacion_(d, quien) {
  var fila = buscarFila_('Seguimiento', 'ID', d.id);
  if (!fila) throw new Error('Esa entrada ya no existe.');
  var antes = leerFila_('Seguimiento', fila);
  if (String(antes['Tipo']) !== 'nota') throw new Error('Las entradas automáticas no se pueden editar (sí borrar).');
  var texto = texto_(d.texto, 2000);
  if (!texto && !lista_(antes['Fotos']).length) throw new Error('Escribe algo o borra la entrada.');
  escribirFila_('Seguimiento', fila, { 'Texto': texto });
  registrar_(quien, 'Editar seguimiento', antes['Tarea ID'], texto);
  return { ok: true, datos: { id: d.id } };
}

function borrarAnotacion_(id, quien) {
  var fila = buscarFila_('Seguimiento', 'ID', id);
  if (!fila) throw new Error('Esa entrada ya no existe.');
  var antes = leerFila_('Seguimiento', fila);
  borrarFila_('Seguimiento', fila);
  registrar_(quien, 'Borrar seguimiento', antes['Tarea ID'], antes['Texto']);
  return { ok: true, datos: { id: id } };
}

/** Añade una entrada al seguimiento de una tarea. tipo: nota (a mano) · alta · estado · cambio · foto (automáticas). */
function anotar_(tareaId, quien, tipo, texto, fotos) {
  if (!hojaOpt_('Seguimiento')) return '';
  var id = nuevoIdEn_('Seguimiento', 'S');
  anadirFila_('Seguimiento', { 'ID': id, 'Tarea ID': String(tareaId), 'Fecha': ahora_(), 'Usuario': quien, 'Tipo': tipo,
                               'Texto': texto_(texto, 2000), 'Fotos': (fotos || []).join(',') });
  return id;
}

/** Cambios que se anotan solos al editar una tarea. */
function cambiosTarea_(a, o) {
  var c = [], v = function (x) { return String(x == null ? '' : x); };
  var estA = normalizarEstado_(a['Estado']) || 'Pendiente';
  var estO = normalizarEstado_(o['Estado']) || 'Pendiente';
  if (estA !== estO) c.push('Estado: ' + estA + ' → ' + estO);
  if (v(a['Prioridad'] || 'Media') !== v(o['Prioridad'] || 'Media')) c.push('Prioridad: ' + v(a['Prioridad'] || 'Media') + ' → ' + v(o['Prioridad'] || 'Media'));
  if ((a['Urgente'] === 'Sí') !== (o['Urgente'] === 'Sí')) c.push(o['Urgente'] === 'Sí' ? 'Marcada como urgente' : 'Ya no es urgente');
  if (v(a['Responsable']) !== v(o['Responsable'])) c.push('Responsable: ' + (v(a['Responsable']) || 'sin asignar') + ' → ' + (v(o['Responsable']) || 'sin asignar'));
  var repA = textoReglaRep_(a['Repetir cada'], a['Repetir unidad']);
  var repO = textoReglaRep_(o['Repetir cada'], o['Repetir unidad']);
  if (repA !== repO) c.push(repO ? 'Repetir ' + repO : 'Ya no se repite');
  return c;
}

/** Archivo: una foto se mueve a «Archivo» cuando TODAS sus tareas están hechas, y vuelve si alguna se reabre. */
function recalcularArchivo_(ids) {
  if (!ids || !ids.length || !hojaOpt_('Fotos')) return;
  var tareas = tareasPorId_(), c;
  try { c = carpetas_(); } catch (e) { c = null; }
  ids.forEach(function (fid) {
    var fila = buscarFila_('Fotos', 'ID', fid);
    if (!fila) return;
    var f = leerFila_('Fotos', fila);
    var ts = lista_(f['Tareas']).filter(function (x) { return tareas[x]; });
    var archivar = ts.length > 0 && ts.every(function (x) { return tareas[x].estado === 'Hecha'; });
    if (archivar === (f['Archivada'] === 'Sí')) return;
    if (c) { try { DriveApp.getFileById(String(f['Archivo ID'])).moveTo(archivar ? c.archivo : c.raiz); } catch (e) { /* se marca igualmente */ } }
    escribirFila_('Fotos', fila, { 'Archivada': archivar ? 'Sí' : '' });
  });
}

function fotosDeTarea_(tareaId) {
  if (!hojaOpt_('Fotos')) return [];
  return filas_('Fotos').filter(function (f) { return f['ID'] && lista_(f['Tareas']).indexOf(String(tareaId)) >= 0; })
    .map(function (f) { return String(f['ID']); });
}

function tareasPorId_() {
  var m = {};
  filas_('Tareas').forEach(function (t) { if (t['ID']) m[String(t['ID'])] = { titulo: String(t['Título']), estado: String(t['Estado'] || 'Pendiente') }; });
  return m;
}

function borrarFilasDonde_(nombre, columna, valor) {
  if (!hojaOpt_(nombre)) return;
  var m = matriz_(nombre);
  if (!m.length) return;
  var c = m[0].map(String).indexOf(columna);
  if (c < 0) return;
  for (var i = m.length - 1; i >= 1; i--) {
    if (String(m[i][c]) === String(valor)) borrarFila_(nombre, i + 1);
  }
}

function lista_(s) { return String(s == null ? '' : s).split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

var CONTADOR_ = 0;
function nuevoIdEn_(hoja, pref) {
  for (var i = 0; i < 50; i++) {
    CONTADOR_ = (CONTADOR_ + 1) % 100;
    var id = pref + Utilities.formatDate(new Date(), ZONA, 'yyMMddHHmmss') + ('0' + CONTADOR_).slice(-2) + Math.floor(Math.random() * 10);
    if (!buscarFila_(hoja, 'ID', id)) return id;
  }
  throw new Error('No se pudo generar un identificador único. Inténtalo de nuevo.');
}

function renombrarEnTareas_(lista, id, viejo, nuevo) {
  var L = LISTAS[lista];
  var m = matriz_('Tareas');
  if (m.length < 2) return;
  var cab = m[0].map(String);
  if (!L.enTareas) {
    var cr = cab.indexOf('Responsable'), ca = cab.indexOf('Aviso'), cpor = cab.indexOf('Aviso por'), cpara = cab.indexOf('Aviso para');
    for (var j = 1; j < m.length; j++) {
      var cam = {}, toc = false;
      if (cr >= 0 && String(m[j][cr]) === viejo) { cam['Responsable'] = nuevo; toc = true; }
      if (ca >= 0 && String(m[j][ca]) === viejo) { cam['Aviso'] = nuevo; toc = true; }
      if (cpor >= 0 && String(m[j][cpor]) === viejo) { cam['Aviso por'] = nuevo; toc = true; }
      if (cpara >= 0 && String(m[j][cpara]) === viejo) { cam['Aviso para'] = nuevo; toc = true; }
      if (toc) escribirFila_('Tareas', j + 1, cam);
    }
    return;
  }
  var ci = cab.indexOf(L.enTareas[0]), cn = cab.indexOf(L.enTareas[1]);
  for (var i = 1; i < m.length; i++) {
    if (ci >= 0 && cn >= 0 && String(m[i][ci]) === String(id)) {
      var u = {}; u[L.enTareas[1]] = nuevo;
      escribirFila_('Tareas', i + 1, u);
    }
  }
}

function responsablesActivos_() {
  return filas_('Responsables').filter(function (f) { return f['ID'] && f['Nombre'] && f['Activo'] !== 'No'; })
    .sort(function (a, b) { return (Number(a['Orden']) || 0) - (Number(b['Orden']) || 0); })
    .map(function (f) { return String(f['Nombre']); });
}

function esQuien_(id, quien) {
  var f = filas_('Responsables').filter(function (x) { return String(x['ID']) === String(id); })[0];
  return f && String(f['Nombre']) === quien;
}

function buscarElemento_(lista, id) {
  if (!id) return null;
  var f = filas_(LISTAS[lista].hoja).filter(function (x) { return String(x['ID']) === String(id); })[0];
  return f ? { id: String(f['ID']), nombre: String(f['Nombre']) } : null;
}

// =====================================================================
// UTILIDADES, CACHÉ DE LECTURA POR ACCIÓN Y ARCHIVO ANUAL DE REGISTRO
// =====================================================================
var MEM_ = { ss: null, id: null, hojas: {}, datos: {} };

function limpiarCacheMemoria_() {
  MEM_ = { ss: null, id: null, hojas: {}, datos: {} };
}

function libro_() {
  var id = hojaIdActual_();
  if (!MEM_.ss || MEM_.id !== id) {
    MEM_.ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
    MEM_.id = id;
    MEM_.hojas = {};
    MEM_.datos = {};
  }
  return MEM_.ss;
}

function hojaOpt_(nombre) {
  var ss = libro_();
  if (!Object.prototype.hasOwnProperty.call(MEM_.hojas, nombre)) {
    MEM_.hojas[nombre] = ss.getSheetByName(nombre) || null;
  }
  return MEM_.hojas[nombre];
}

function hoja_(nombre) {
  var sh = hojaOpt_(nombre);
  if (!sh) throw new Error('Falta la pestaña «' + nombre + '». Ejecuta configurar().');
  return sh;
}

function matriz_(nombre) {
  var sh = hoja_(nombre);
  if (!MEM_.datos[nombre]) {
    var lr = sh.getLastRow(), lc = sh.getLastColumn();
    MEM_.datos[nombre] = (lr > 0 && lc > 0) ? sh.getDataRange().getValues() : [];
  }
  return MEM_.datos[nombre];
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function asegurarCabeceras_(nombre) {
  var sh = hoja_(nombre);
  var cab = HOJAS[nombre];
  var m = matriz_(nombre);
  if (!m.length) {
    sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold');
    sh.setFrozenRows(1);
    m.push(cab.slice());
    return;
  }
  var actual = m[0].map(String);
  // Las columnas que falten se añaden al final, sin mover las existentes.
  cab.forEach(function (c) {
    if (actual.indexOf(c) < 0) {
      var col = actual.length + 1;
      sh.getRange(1, col).setValue(c).setFontWeight('bold');
      sh.getRange(2, col, Math.max(1, sh.getMaxRows() - 1), 1).setNumberFormat('@');
      actual.push(c);
      m[0].push(c);
      for (var i = 1; i < m.length; i++) m[i].push('');
    }
  });
}

function filas_(nombre) {
  var v = matriz_(nombre);
  if (v.length < 2) return [];
  var cab = v[0].map(String);
  return v.slice(1).map(function (f) { var o = {}; cab.forEach(function (c, i) { o[c] = f[i]; }); return o; });
}

function cabecera_(nombre) {
  var m = matriz_(nombre);
  return m.length ? m[0].map(String) : [];
}

function leerFila_(nombre, fila) {
  var m = matriz_(nombre);
  var cab = m.length ? m[0].map(String) : [];
  var v = m[fila - 1] || [];
  var o = {}; cab.forEach(function (c, i) { o[c] = v[i] == null ? '' : v[i]; });
  return o;
}

/** Escribe solo las columnas indicadas (por nombre de cabecera), sin tocar las demás. */
function escribirFila_(nombre, fila, o) {
  asegurarCabeceras_(nombre);
  var sh = hoja_(nombre), m = matriz_(nombre), cab = m[0].map(String);
  var v = (m[fila - 1] || []).slice();
  while (v.length < cab.length) v.push('');
  cab.forEach(function (c, i) { if (Object.prototype.hasOwnProperty.call(o, c)) v[i] = o[c]; });
  sh.getRange(fila, 1, 1, cab.length).setValues([v]);
  m[fila - 1] = v;
}

function anadirFila_(nombre, o) {
  asegurarCabeceras_(nombre);
  var m = matriz_(nombre), cab = m[0].map(String);
  var filaArr = cab.map(function (c) { return o[c] == null ? '' : o[c]; });
  hoja_(nombre).appendRow(filaArr);
  m.push(filaArr);
}

function borrarFila_(nombre, fila) {
  var m = matriz_(nombre);
  hoja_(nombre).deleteRow(fila);
  if (m.length >= fila) m.splice(fila - 1, 1);
}

function buscarFila_(nombre, columna, valor) {
  if (!valor) return 0;
  var v = matriz_(nombre);
  if (v.length < 2) return 0;
  var c = v[0].map(String).indexOf(columna);
  if (c < 0) return 0;
  for (var i = 1; i < v.length; i++) if (String(v[i][c]) === String(valor)) return i + 1;
  return 0;
}

function archivarRegistroSiToca_() {
  var props = PropertiesService.getScriptProperties();
  if (!props) return;
  var hoy = Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd');
  if (props.getProperty('REGISTRO_ARCHIVO_DIA') === hoy) return;
  props.setProperty('REGISTRO_ARCHIVO_DIA', hoy);

  if (!hojaOpt_('Registro')) return;
  var v = matriz_('Registro');
  if (v.length < 2) return;
  var ahora = new Date();
  var corte = Utilities.formatDate(new Date(ahora.getFullYear() - 1, ahora.getMonth(), ahora.getDate()), ZONA, 'yyyy-MM-dd');
  var cabArch = HOJAS['Registro archivo'];
  var viejas = [], indices = [];
  for (var i = 1; i < v.length; i++) {
    var fTxt = marca_(v[i][0]).slice(0, 10);
    if (fTxt && fTxt < corte) {
      var filaCopia = [];
      for (var j = 0; j < cabArch.length; j++) filaCopia.push(v[i][j] == null ? '' : v[i][j]);
      viejas.push(filaCopia);
      indices.push(i + 1); // número de fila 1-based en Registro
    }
  }
  if (!viejas.length) return;

  var ss = libro_();
  var shArch = hojaOpt_('Registro archivo');
  if (!shArch) {
    shArch = ss.insertSheet('Registro archivo');
    MEM_.hojas['Registro archivo'] = shArch;
  }
  if (shArch.getLastRow() === 0) {
    shArch.getRange(1, 1, 1, cabArch.length).setValues([cabArch]).setFontWeight('bold');
    shArch.setFrozenRows(1);
    shArch.getRange(2, 1, Math.max(1, shArch.getMaxRows() - 1), cabArch.length).setNumberFormat('@');
  }
  var destFila = shArch.getLastRow() + 1;
  shArch.getRange(destFila, 1, viejas.length, cabArch.length).setValues(viejas);
  delete MEM_.datos['Registro archivo'];

  // Borrar bloques contiguos de abajo arriba en Registro
  var shReg = hoja_('Registro');
  var k = indices.length - 1;
  while (k >= 0) {
    var fin = indices[k], ini = fin;
    while (k > 0 && indices[k - 1] === ini - 1) { ini = indices[k - 1]; k--; }
    var cuantos = fin - ini + 1;
    if (shReg.deleteRows) shReg.deleteRows(ini, cuantos);
    else { for (var r = fin; r >= ini; r--) shReg.deleteRow(r); }
    k--;
  }
  delete MEM_.datos['Registro'];
}

function registrar_(quien, accion, id, detalle) {
  archivarRegistroSiToca_();
  var fila = [ahora_(), quien, accion, id || '', texto_(detalle, 200)];
  hoja_('Registro').appendRow(fila);
  if (MEM_.datos['Registro']) MEM_.datos['Registro'].push(fila);
}

function nuevoId_() {
  for (var i = 0; i < 50; i++) {
    var id = 'T' + Utilities.formatDate(new Date(), ZONA, 'yyMMddHHmmss') + Math.floor(Math.random() * 90 + 10);
    if (!buscarFila_('Tareas', 'ID', id)) return id;
  }
  throw new Error('No se pudo generar un identificador único. Inténtalo de nuevo.');
}

function ahora_() { return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH:mm'); }
function rellena_(n) { return ('00' + n).slice(-3); }
function texto_(v, max) { return v == null ? '' : String(v).trim().slice(0, max); }

/** Fecha guardada como texto o convertida por Sheets → «yyyy-MM-dd». */
function fecha_(v) {
  if (v instanceof Date) return isNaN(v) ? '' : Utilities.formatDate(v, ZONA, 'yyyy-MM-dd');
  var t = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : '';
}
/** Fecha y hora → «yyyy-MM-dd HH:mm». */
function marca_(v) {
  if (v instanceof Date) return isNaN(v) ? '' : Utilities.formatDate(v, ZONA, 'yyyy-MM-dd HH:mm');
  return String(v || '').trim();
}
