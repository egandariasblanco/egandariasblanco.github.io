/**
 * Amigo invisible familiar — backend en Google Apps Script.
 *
 * Debe estar VINCULADO a una Hoja de Google (Extensiones > Apps Script) en la
 * cuenta de Gmail dedicada. Ver README.md para la guía de instalación.
 *
 * Propiedades del script (Configuración del proyecto > Propiedades del script):
 *   PASSWORD         (obligatoria) contraseña del organizador.
 *   ORGANIZER_EMAIL  (opcional) destino del correo de prueba. Por defecto, la cuenta del script.
 *   SALT             se genera sola con setup().
 *   HISTORY_<año>    hashes de las parejas de cada año (no tocar).
 *   CURRENT          último sorteo codificado, para reenvíos (no tocar).
 */

const SHEET_PARTICIPANTS = 'Participantes';
const SHEET_SETTINGS = 'Ajustes';
const MAX_FAILED_LOGINS = 10;
const LOCKOUT_SECONDS = 15 * 60;
const SENDER_NAME = 'Amigo Invisible';
const RANDOM_TRIES = 200000;

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

/** Ejecútala una vez desde el editor: pide permisos, crea las pestañas y la sal. */
function setup() {
  ensureSheets_();
  getSalt_();
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('PASSWORD')) {
    console.warn('Falta la propiedad PASSWORD. Añádela en Configuración del proyecto > Propiedades del script.');
  }
  console.log('Listo. Cuota de correo restante hoy: ' + MailApp.getRemainingDailyQuota());
}

function doGet() {
  return ContentService.createTextOutput('Amigo invisible: servicio activo.');
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'BAD_REQUEST', message: 'Petición no válida.' });
  }
  try {
    checkPassword_(req.password);
    const handler = ACTIONS[req.action];
    if (!handler) throw appError_('BAD_ACTION', 'Acción desconocida.');
    return json_(Object.assign({ ok: true }, handler(req)));
  } catch (err) {
    if (err.code) {
      return json_({ ok: false, error: err.code, message: err.message, details: err.details || null });
    }
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: 'INTERNAL', message: 'Error interno: ' + (err && err.message) });
  }
}

const ACTIONS = {
  getConfig: actionGetConfig_,
  saveConfig: actionSaveConfig_,
  test: actionTest_,
  draw: actionDraw_,
  resend: actionResend_,
};

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------

function actionGetConfig_() {
  const config = readConfig_();
  return {
    participants: config.participants,
    message: config.message,
    drawnYears: drawnYears_(),
    current: currentSummary_(),
  };
}

function actionSaveConfig_(req) {
  const participants = normalizeParticipants_(req.participants);
  validateParticipants_(participants);
  const message = String(req.message || '').slice(0, 2000);
  withLock_(function () {
    writeConfig_(participants, message);
  });
  return actionGetConfig_();
}

function actionTest_(req) {
  const year = parseYear_(req.year);
  const config = readConfig_();
  validateParticipants_(config.participants);
  const rules = buildRules_(config.participants, year);
  const strictOk = !!solve_(rules.emails, rules.strict);
  const relaxedOk = strictOk || !!solve_(rules.emails, rules.groupsOnly);
  const quota = MailApp.getRemainingDailyQuota();

  const to = organizerEmail_();
  MailApp.sendEmail({
    to: to,
    name: SENDER_NAME,
    subject: '🎁 Prueba del amigo invisible ' + year,
    body:
      'Esto es un correo de prueba. No contiene ningún emparejamiento.\n\n' +
      'Participantes: ' + config.participants.length + '\n' +
      'Sorteo posible con todas las reglas: ' + (strictOk ? 'sí' : 'no') + '\n' +
      'Sorteo posible sin la regla del año anterior: ' + (relaxedOk ? 'sí' : 'no') + '\n' +
      'Cuota de correo restante hoy: ' + quota,
  });

  return {
    year: year,
    count: config.participants.length,
    previousYear: rules.previousYear,
    strictOk: strictOk,
    relaxedOk: relaxedOk,
    quota: quota - 1,
    sentTo: to,
  };
}

function actionDraw_(req) {
  const year = parseYear_(req.year);
  return withLock_(function () {
    const props = PropertiesService.getScriptProperties();
    const alreadyDrawn = !!props.getProperty(historyKey_(year));
    if (alreadyDrawn && !req.force) {
      throw appError_('ALREADY_DRAWN',
        'Ya hay un sorteo de ' + year + '. Marca "Forzar nuevo sorteo" si de verdad quieres repetirlo.');
    }

    const config = readConfig_();
    validateParticipants_(config.participants);

    const quota = MailApp.getRemainingDailyQuota();
    if (quota < config.participants.length) {
      throw appError_('QUOTA', 'Hoy solo quedan ' + quota + ' correos de cuota y hacen falta ' +
        config.participants.length + '. Inténtalo mañana.');
    }

    const rules = buildRules_(config.participants, year);
    let assignment = solve_(rules.emails, rules.strict);
    let relaxed = false;
    if (!assignment) {
      const relaxedAssignment = solve_(rules.emails, rules.groupsOnly);
      if (!relaxedAssignment) {
        throw appError_('NO_SOLUTION',
          'No hay ningún sorteo posible ni siquiera sin la regla del año anterior. Revisa los grupos de exclusión.',
          { relaxable: false });
      }
      if (!req.relaxHistory) {
        throw appError_('NO_SOLUTION',
          'No hay sorteo posible sin repetir algún emparejamiento de ' + rules.previousYear + '.',
          { relaxable: true, previousYear: rules.previousYear });
      }
      assignment = relaxedAssignment;
      relaxed = true;
    }

    const byEmail = {};
    config.participants.forEach(function (p) { byEmail[p.email] = p; });
    const drawnAt = new Date().toISOString();
    const pairs = Object.keys(assignment).map(function (giver) {
      return {
        giverName: byEmail[giver].name,
        giverEmail: giver,
        receiverName: byEmail[assignment[giver]].name,
      };
    });

    const failed = [];
    pairs.forEach(function (pair) {
      try {
        sendAssignment_(pair, year, config.message, drawnAt, alreadyDrawn, false);
      } catch (err) {
        console.error('Fallo enviando a ' + pair.giverEmail + ': ' + err);
        failed.push(pair.giverName + ' <' + pair.giverEmail + '>');
      }
    });

    if (failed.length) {
      throw appError_('SEND_FAILED',
        'No se pudo enviar a: ' + failed.join(', ') + '. El sorteo NO se ha guardado. ' +
        'Las demás personas sí han recibido correo; corrige el problema y vuelve a sortear: ' +
        'el nuevo correo sustituirá al anterior.',
        { failed: failed });
    }

    const salt = getSalt_();
    const hashes = Object.keys(assignment).map(function (giver) {
      return pairHash_(salt, giver, assignment[giver]);
    });
    props.setProperty(historyKey_(year), JSON.stringify(hashes));
    props.setProperty('CURRENT', encode_({
      year: year,
      drawnAt: drawnAt,
      message: config.message,
      pairs: pairs,
    }));

    return {
      year: year,
      count: pairs.length,
      relaxed: relaxed,
      forced: alreadyDrawn,
      current: currentSummary_(),
    };
  });
}

function actionResend_(req) {
  const email = normEmail_(req.email);
  const current = readCurrent_();
  if (!current) throw appError_('NO_DRAW', 'Todavía no hay ningún sorteo guardado.');
  const pair = current.pairs.filter(function (p) { return p.giverEmail === email; })[0];
  if (!pair) throw appError_('NOT_FOUND', 'Esa persona no participó en el sorteo de ' + current.year + '.');
  sendAssignment_(pair, current.year, current.message, current.drawnAt, false, true);
  return { year: current.year, sentTo: pair.giverName };
}

// ---------------------------------------------------------------------------
// Sorteo
// ---------------------------------------------------------------------------

/**
 * Construye las funciones de "permitido" para el sorteo.
 * strict: sin uno mismo, sin grupos compartidos, sin repetir el sorteo anterior.
 * groupsOnly: igual pero sin la regla del sorteo anterior.
 */
function buildRules_(participants, year) {
  const emails = participants.map(function (p) { return p.email; });
  const groupsByEmail = {};
  participants.forEach(function (p) { groupsByEmail[p.email] = p.groups; });

  const previousYear = previousDrawYear_(year);
  const previous = previousYear ? JSON.parse(PropertiesService.getScriptProperties()
    .getProperty(historyKey_(previousYear)) || '[]') : [];
  const previousSet = {};
  previous.forEach(function (h) { previousSet[h] = true; });
  const salt = getSalt_();

  const groupsOk = {};
  const historyOk = {};
  emails.forEach(function (g) {
    emails.forEach(function (r) {
      const key = g + '\n' + r;
      const shareGroup = groupsByEmail[g].some(function (grp) { return groupsByEmail[r].indexOf(grp) >= 0; });
      groupsOk[key] = g !== r && !shareGroup;
      historyOk[key] = !previousSet[pairHash_(salt, g, r)];
    });
  });

  return {
    emails: emails,
    previousYear: previousYear,
    strict: function (g, r) { const k = g + '\n' + r; return groupsOk[k] && historyOk[k]; },
    groupsOnly: function (g, r) { return groupsOk[g + '\n' + r]; },
  };
}

/**
 * Devuelve {giver: receiver} o null si no existe solución.
 * Primero comprueba con emparejamiento bipartito (exacto); si hay solución,
 * prueba permutaciones al azar (distribución uniforme entre las válidas) y,
 * si no da con una, usa el emparejamiento barajado.
 */
function solve_(emails, allowed) {
  const matching = perfectMatching_(shuffle_(emails.slice()), allowed);
  if (!matching) return null;
  for (let t = 0; t < RANDOM_TRIES; t++) {
    const receivers = shuffle_(emails.slice());
    let ok = true;
    for (let i = 0; i < emails.length; i++) {
      if (!allowed(emails[i], receivers[i])) { ok = false; break; }
    }
    if (ok) {
      const result = {};
      emails.forEach(function (g, i) { result[g] = receivers[i]; });
      return result;
    }
  }
  return matching;
}

/** Algoritmo de Kuhn: emparejamiento perfecto giver→receiver, o null. */
function perfectMatching_(emails, allowed) {
  const n = emails.length;
  const matchOfReceiver = new Array(n).fill(-1);
  function tryGiver(g, seen) {
    for (let r = 0; r < n; r++) {
      if (seen[r] || !allowed(emails[g], emails[r])) continue;
      seen[r] = true;
      if (matchOfReceiver[r] < 0 || tryGiver(matchOfReceiver[r], seen)) {
        matchOfReceiver[r] = g;
        return true;
      }
    }
    return false;
  }
  for (let g = 0; g < n; g++) {
    if (!tryGiver(g, new Array(n).fill(false))) return null;
  }
  const result = {};
  matchOfReceiver.forEach(function (g, r) { result[emails[g]] = emails[r]; });
  return result;
}

function shuffle_(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}

// ---------------------------------------------------------------------------
// Correo
// ---------------------------------------------------------------------------

function sendAssignment_(pair, year, message, drawnAt, isRedraw, isResend) {
  const date = Utilities.formatDate(new Date(drawnAt), Session.getScriptTimeZone(), "d/M/yyyy 'a las' HH:mm");
  const notes = [];
  if (isRedraw) notes.push('⚠️ Se ha repetido el sorteo: este correo anula cualquier otro anterior de ' + year + '.');
  if (isResend) notes.push('Este es un reenvío de tu emparejamiento.');
  notes.push('Sorteo realizado el ' + date + '.');

  const text =
    '¡Hola, ' + pair.giverName + '!\n\n' +
    'En el amigo invisible de ' + year + ' te ha tocado regalar a:\n\n' +
    '    ' + pair.receiverName + '\n\n' +
    (message ? message + '\n\n' : '') +
    'No se lo digas a nadie 🤫\n\n' +
    notes.join('\n');

  const html =
    '<div style="font-family:Georgia,serif;max-width:480px;margin:auto;padding:24px;' +
    'border:2px solid #b3261e;border-radius:12px;background:#fffaf3;color:#222">' +
    '<p style="font-size:18px">¡Hola, ' + esc_(pair.giverName) + '!</p>' +
    '<p>En el amigo invisible de ' + year + ' te ha tocado regalar a:</p>' +
    '<p style="font-size:30px;font-weight:bold;color:#b3261e;text-align:center;margin:24px 0">🎁 ' +
    esc_(pair.receiverName) + '</p>' +
    (message ? '<p style="white-space:pre-line;background:#fff;border-left:4px solid #1f6f43;padding:8px 12px">' +
      esc_(message) + '</p>' : '') +
    '<p>No se lo digas a nadie 🤫</p>' +
    '<p style="font-size:12px;color:#666">' + notes.map(esc_).join('<br>') + '</p>' +
    '</div>';

  MailApp.sendEmail({
    to: pair.giverEmail,
    name: SENDER_NAME,
    subject: '🎁 Tu amigo invisible ' + year,
    body: text,
    htmlBody: html,
  });
}

function organizerEmail_() {
  const configured = PropertiesService.getScriptProperties().getProperty('ORGANIZER_EMAIL');
  return normEmail_(configured) || Session.getEffectiveUser().getEmail();
}

// ---------------------------------------------------------------------------
// Hoja de cálculo
// ---------------------------------------------------------------------------

function getSpreadsheet_() {
  const ss = SpreadsheetApp.getActive();
  if (!ss) {
    throw appError_('NOT_CONFIGURED',
      'El script debe estar vinculado a una hoja de cálculo (créalo desde Extensiones > Apps Script).');
  }
  return ss;
}

function ensureSheets_() {
  const ss = getSpreadsheet_();
  let p = ss.getSheetByName(SHEET_PARTICIPANTS);
  if (!p) {
    p = ss.insertSheet(SHEET_PARTICIPANTS);
    p.getRange(1, 1, 1, 3).setValues([['Nombre', 'Correo', 'Grupos (separados por comas)']]).setFontWeight('bold');
    p.setFrozenRows(1);
  }
  let s = ss.getSheetByName(SHEET_SETTINGS);
  if (!s) {
    s = ss.insertSheet(SHEET_SETTINGS);
    s.getRange(1, 1, 2, 2).setValues([['Ajuste', 'Valor'], ['Mensaje para todos', '']]);
    s.getRange(1, 1, 1, 2).setFontWeight('bold');
  }
  return { p: p, s: s };
}

function readConfig_() {
  const sheets = ensureSheets_();
  const last = sheets.p.getLastRow();
  const rows = last > 1 ? sheets.p.getRange(2, 1, last - 1, 3).getValues() : [];
  const participants = normalizeParticipants_(rows.map(function (r) {
    return { name: r[0], email: r[1], groups: r[2] };
  }));
  const message = String(sheets.s.getRange(2, 2).getValue() || '');
  return { participants: participants, message: message };
}

function writeConfig_(participants, message) {
  const sheets = ensureSheets_();
  const last = sheets.p.getLastRow();
  if (last > 1) sheets.p.getRange(2, 1, last - 1, 3).clearContent();
  if (participants.length) {
    sheets.p.getRange(2, 1, participants.length, 3).setValues(participants.map(function (p) {
      return [p.name, p.email, p.groups.join(', ')];
    }));
  }
  sheets.s.getRange(2, 2).setValue(message);
}

function normalizeParticipants_(list) {
  if (!Array.isArray(list)) throw appError_('BAD_REQUEST', 'Lista de participantes no válida.');
  return list
    .map(function (p) {
      return {
        name: String((p && p.name) || '').trim(),
        email: normEmail_(p && p.email),
        groups: splitGroups_(p && p.groups),
      };
    })
    .filter(function (p) { return p.name || p.email; });
}

function validateParticipants_(participants) {
  const problems = [];
  const seen = {};
  if (participants.length < 3) problems.push('Hacen falta al menos 3 participantes.');
  participants.forEach(function (p, i) {
    const label = p.name || ('fila ' + (i + 1));
    if (!p.name) problems.push('Falta el nombre en la fila ' + (i + 1) + '.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) problems.push('Correo no válido para ' + label + '.');
    if (seen[p.email]) problems.push('Correo repetido: ' + p.email + '.');
    seen[p.email] = true;
  });
  if (problems.length) throw appError_('INVALID', problems.join(' '), { problems: problems });
}

function splitGroups_(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  const out = [];
  raw.forEach(function (g) {
    const name = String(g).trim().toLowerCase();
    if (name && out.indexOf(name) < 0) out.push(name);
  });
  return out;
}

function normEmail_(value) {
  return String(value || '').trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Historial y estado
// ---------------------------------------------------------------------------

function historyKey_(year) {
  return 'HISTORY_' + year;
}

function drawnYears_() {
  return Object.keys(PropertiesService.getScriptProperties().getProperties())
    .map(function (k) { const m = /^HISTORY_(\d{4})$/.exec(k); return m ? Number(m[1]) : null; })
    .filter(function (y) { return y !== null; })
    .sort();
}

/** El último año con sorteo guardado anterior a `year` (o null). */
function previousDrawYear_(year) {
  const earlier = drawnYears_().filter(function (y) { return y < year; });
  return earlier.length ? earlier[earlier.length - 1] : null;
}

function readCurrent_() {
  const raw = PropertiesService.getScriptProperties().getProperty('CURRENT');
  return raw ? decode_(raw) : null;
}

/** Resumen del último sorteo SIN emparejamientos: solo quién participó. */
function currentSummary_() {
  const current = readCurrent_();
  if (!current) return null;
  return {
    year: current.year,
    drawnAt: current.drawnAt,
    givers: current.pairs.map(function (p) { return { name: p.giverName, email: p.giverEmail }; }),
  };
}

function getSalt_() {
  const props = PropertiesService.getScriptProperties();
  let salt = props.getProperty('SALT');
  if (!salt) {
    salt = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SALT', salt);
  }
  return salt;
}

function pairHash_(salt, giver, receiver) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    salt + '|' + giver + '|' + receiver, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

/** Codifica (no cifra) para que no se lea de un vistazo en el editor. */
function encode_(obj) {
  return Utilities.base64Encode(JSON.stringify(obj), Utilities.Charset.UTF_8);
}

function decode_(str) {
  return JSON.parse(Utilities.newBlob(Utilities.base64Decode(str, Utilities.Charset.UTF_8)).getDataAsString('UTF-8'));
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function checkPassword_(password) {
  const expected = PropertiesService.getScriptProperties().getProperty('PASSWORD');
  if (!expected) throw appError_('NOT_CONFIGURED', 'Falta la propiedad PASSWORD en el script.');
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('failed_logins') || 0);
  if (fails >= MAX_FAILED_LOGINS) {
    throw appError_('LOCKED', 'Demasiados intentos fallidos. Espera 15 minutos.');
  }
  if (typeof password !== 'string' || password !== expected) {
    cache.put('failed_logins', String(fails + 1), LOCKOUT_SECONDS);
    throw appError_('BAD_PASSWORD', 'Contraseña incorrecta.');
  }
}

function parseYear_(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw appError_('BAD_REQUEST', 'Año no válido.');
  return year;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw appError_('BUSY', 'Hay otra operación en curso. Inténtalo en un momento.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function appError_(code, message, details) {
  const err = new Error(message);
  err.code = code;
  err.details = details;
  return err;
}

function esc_(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
