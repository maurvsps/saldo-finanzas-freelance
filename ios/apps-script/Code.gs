/**
 * Saldo · buzón de atajos (Google Apps Script)
 *
 * Qué hace:
 *  - El atajo del iPhone (Tocar atrás) le manda cada gasto o ingreso (acción "add").
 *    La automatización de Apple Pay usa la misma acción y manda además el comercio y la tarjeta.
 *    Queda como una fila en la hoja «Pendientes».
 *  - La app Saldo pide los pendientes (acción "pending"), los suma a tus movimientos y
 *    los marca como recibidos (acción "ack").
 *  - La app le avisa qué categorías y contactos existen (acción "setmeta"), y el atajo las
 *    pide (acción "meta") para ofrecértelas como lista.
 *
 * Instalación: ver ios/GUIA-IPHONE.md. Resumen:
 *  1. Crea una hoja de cálculo de Google nueva. Menú Extensiones → Apps Script.
 *  2. Pega este archivo, cambia TOKEN por una clave larga tuya y guarda.
 *  3. Ejecuta una vez la función «configurar» (te pedirá permisos).
 *  4. Implementar → Nueva implementación → Aplicación web.
 *     Ejecutar como: Yo. Quién tiene acceso: Cualquier persona. Copia la URL que termina en /exec.
 */

// ── Cámbiala: es lo que impide que otra persona use tu buzón. Usa letras y números, sin espacios. ──
const TOKEN = 'CAMBIA-ESTA-CLAVE';
// Zona horaria para la fecha de cada movimiento.
const TZ = 'America/Lima';

const SHEET_PENDING = 'Pendientes';
const HEADERS = ['id', 'fecha', 'tipo', 'monto', 'categoria', 'contacto', 'nota', 'estado', 'recibido', 'comercio', 'moneda', 'tarjeta'];
const DEFAULT_META = {
  expense: ['Comida', 'Transporte', 'Vivienda', 'Servicios', 'Salud', 'Ocio', 'Compras', 'Trabajo', 'Impuestos', 'Otros'],
  income: ['Cobro', 'Yape recibido', 'Regalo', 'Reembolso', 'Venta', 'Otros'],
  contacts: [],
};

/** Ejecútala una vez a mano: crea la hoja «Pendientes» y autoriza los permisos. */
function configurar() {
  sheet_();
  Logger.log('Listo. Ahora publica el script como aplicación web.');
}

function doGet(e) {
  return respond_(e && e.parameter ? e.parameter : {});
}

function doPost(e) {
  let body = {};
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: 'json' });
  }
  return respond_(body);
}

function respond_(p) {
  if (!p.token || String(p.token) !== TOKEN) return out_({ ok: false, error: 'clave' });
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (err) {
    return out_({ ok: false, error: 'ocupado' });
  }
  try {
    switch (String(p.action || 'ping')) {
      case 'ping': return out_({ ok: true });
      case 'add': return out_(add_(p));
      case 'pending': return out_(pending_());
      case 'ack': return out_(ack_(p.ids));
      case 'meta': return out_(Object.assign({ ok: true }, getMeta_()));
      case 'setmeta': return out_(setMeta_(p));
      default: return out_({ ok: false, error: 'accion' });
    }
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_PENDING);
  if (!sh) {
    sh = ss.insertSheet(SHEET_PENDING);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  // Hojas creadas antes de Apple Pay: les faltan los títulos de las columnas nuevas.
  if (sh.getLastColumn() < HEADERS.length) sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  sh.getRange('A:B').setNumberFormat('@'); // id y fecha como texto, para que Sheets no los convierta
  return sh;
}

function today_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function dateText_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return String(v || '');
}

// Entiende 25.5, «25,50», «S/ 25.50», «S/. 1,234.50» o «1.234,50 €», que es como puede llegar de Wallet.
function parseAmount_(v) {
  if (typeof v === 'number') return v;
  const m = String(v === undefined || v === null ? '' : v).match(/\d(?:[\d.,\s]*\d)?/);
  if (!m) return 0;
  const n = m[0].replace(/\s/g, '');
  const dec = n.match(/[.,](\d{1,2})$/);
  const whole = (dec ? n.slice(0, -dec[0].length) : n).replace(/[.,]/g, '');
  return Number(whole + (dec ? '.' + dec[1] : ''));
}

function currency_(v) {
  const s = String(v || '').toUpperCase();
  if (/S\/|PEN/.test(s)) return 'PEN';
  if (/€|EUR/.test(s)) return 'EUR';
  if (/£|GBP/.test(s)) return 'GBP';
  if (/\$|USD/.test(s)) return 'USD';
  return 'PEN';
}

// Sin signos al inicio: así Sheets nunca toma un texto como fórmula.
function text_(v) {
  return String(v || '').trim().replace(/^[=+\-@\s]+/, '').slice(0, 120);
}

function add_(p) {
  const amount = parseAmount_(p.amount);
  const merchant = text_(p.merchant);
  if (!(amount > 0)) return { ok: false, error: 'monto', mensaje: 'No anoté el pago' + (merchant ? ' en ' + merchant : '') + ': no llegó el monto. Anótalo a mano.' };
  const currency = currency_(p.amount);
  const id = String(p.id || Utilities.getUuid()).slice(0, 64);
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last > 1) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) return { ok: true, duplicado: true, id: id };
    }
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) ? String(p.date) : today_();
  sh.appendRow([
    id,
    date,
    p.kind === 'in' ? 'in' : 'out',
    Math.round(amount * 100) / 100,
    text_(p.category) || (merchant ? '' : 'Otros'), // sin categoría y con comercio: la elige la app
    text_(p.contact),
    text_(p.note),
    'pendiente',
    '',
    merchant,
    currency,
    text_(p.card),
  ]);
  const symbol = { PEN: 'S/', USD: 'US$', EUR: '€', GBP: '£' }[currency];
  return { ok: true, id: id, mensaje: 'Anotado ' + symbol + ' ' + amount.toFixed(2) + (merchant ? ' · ' + merchant : '') };
}

function pending_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  const items = [];
  if (last > 1) {
    const rows = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (String(r[7]) !== 'pendiente') continue;
      items.push({
        id: String(r[0]),
        date: dateText_(r[1]),
        kind: r[2] === 'in' ? 'in' : 'out',
        amount: Number(r[3]) || 0,
        category: String(r[4] || ''),
        contact: String(r[5] || ''),
        note: String(r[6] || ''),
        merchant: String(r[9] || ''),
        currency: String(r[10] || 'PEN'),
        card: String(r[11] || ''),
      });
    }
  }
  return { ok: true, items: items };
}

function ack_(ids) {
  const set = {};
  (Array.isArray(ids) ? ids : []).forEach(function (id) { set[String(id)] = true; });
  const sh = sheet_();
  const last = sh.getLastRow();
  let n = 0;
  if (last > 1) {
    const range = sh.getRange(2, 1, last - 1, HEADERS.length);
    const rows = range.getValues();
    const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    rows.forEach(function (r) {
      if (set[String(r[0])] && String(r[7]) === 'pendiente') { r[7] = 'recibido'; r[8] = stamp; n++; }
    });
    if (n) range.setValues(rows);
  }
  return { ok: true, marcados: n };
}

function getMeta_() {
  const raw = PropertiesService.getScriptProperties().getProperty('meta');
  if (!raw) return DEFAULT_META;
  try {
    const m = JSON.parse(raw);
    return {
      expense: Array.isArray(m.expense) && m.expense.length ? m.expense : DEFAULT_META.expense,
      income: Array.isArray(m.income) && m.income.length ? m.income : DEFAULT_META.income,
      contacts: Array.isArray(m.contacts) ? m.contacts : [],
    };
  } catch (err) {
    return DEFAULT_META;
  }
}

function setMeta_(p) {
  const clean = function (a) {
    return (Array.isArray(a) ? a : []).map(function (x) { return String(x).trim(); }).filter(Boolean).slice(0, 60);
  };
  PropertiesService.getScriptProperties().setProperty('meta', JSON.stringify({
    expense: clean(p.expense),
    income: clean(p.income),
    contacts: clean(p.contacts),
  }));
  return { ok: true };
}
