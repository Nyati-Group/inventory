/**
 * Highrise -> Inventory app live hub (Google Apps Script web app)
 * ---------------------------------------------------------------
 * POST (from the Chrome extension):
 *   kind "window": replaces all PO lines of one PO type within one date window
 *   kind "done":   marks a finished sync run
 *   status "SESSION_EXPIRED" | "NO_TAB" | "ERROR": records a problem (and emails once)
 * GET ?key=READ_KEY (from the inventory app's server): { ok, meta, rows }
 *
 * Setup: new Google Sheet > Extensions > Apps Script > paste this file > set the secrets >
 * Deploy > New deployment > Web app > Execute as: Me, Who has access: Anyone > copy the /exec URL.
 */

const WRITE_SECRET = 'CHANGE_ME_long_random_string_for_the_extension';
const READ_KEY     = 'CHANGE_ME_different_random_string_for_the_inventory_app';
const ALERT_EMAIL  = '';      // e.g. 'you@nyatigroup.com' - emailed when the sync pauses
const STALE_AFTER_MIN = 30;   // app shows "stale" when no successful sync for this long

const COLUMNS = ['lineKey', 'poNo', 'poType', 'supplier', 'project', 'material', 'unit',
                 'poDate', 'validTill', 'status', 'qtyOrdered', 'receivedQty', 'pendingQty', 'receivedPct'];
const NUMERIC = { qtyOrdered: 1, receivedQty: 1, pendingQty: 1, receivedPct: 1 };

function linesSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('PO_Lines');
  if (!sh) {
    sh = ss.insertSheet('PO_Lines');
    sh.getRange(1, 1, sh.getMaxRows(), COLUMNS.length).setNumberFormat('@'); // keep dates/ids as plain text
    sh.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function logSheet_() {
  const ss = SpreadsheetApp.getActive();
  return ss.getSheetByName('SyncLog') ||
    (function () { const s = ss.insertSheet('SyncLog'); s.appendRow(['at', 'status', 'kind', 'poType', 'from', 'to', 'rows', 'message']); return s; })();
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function readMeta_() { return JSON.parse(PropertiesService.getScriptProperties().getProperty('meta') || '{}'); }
function writeMeta_(m) { PropertiesService.getScriptProperties().setProperty('meta', JSON.stringify(m)); }

function readRows_(sh) {
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, COLUMNS.length).getDisplayValues();
}

function writeRows_(sh, rows) {
  const old = Math.max(sh.getLastRow() - 1, 0);
  if (old) sh.getRange(2, 1, old, COLUMNS.length).clearContent();
  if (rows.length) {
    if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
    const rng = sh.getRange(2, 1, rows.length, COLUMNS.length);
    rng.setNumberFormat('@');
    rng.setValues(rows);
  }
}

/* ------------------------------------------------------------------ write */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, message: 'Body is not JSON' }); }
  if (body.secret !== WRITE_SECRET) return json_({ ok: false, message: 'Bad secret' });

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const meta = readMeta_();
    const now = new Date().toISOString();
    const log = logSheet_();

    if (body.status && body.status !== 'OK') {
      const changed = meta.status !== body.status;
      Object.assign(meta, { status: body.status, statusMessage: body.message || '', lastAttemptAt: now });
      writeMeta_(meta);
      log.appendRow([now, body.status, '', '', '', '', '', body.message || '']);
      if (changed && ALERT_EMAIL) {
        MailApp.sendEmail(ALERT_EMAIL, 'Highrise live sync paused',
          (body.message || body.status) + '\n\nOpen Highrise in Chrome on the sync laptop and make sure you are logged in.');
      }
      return json_({ ok: true, message: 'Status recorded' });
    }

    if (body.kind === 'window') {
      const sh = linesSheet_();
      const keep = readRows_(sh).filter(function (r) {
        const poType = r[2], poDate = r[7];
        if (body.keepFrom && poDate && poDate < body.keepFrom) return false;           // older than the lookback
        return !(poType === body.poType && poDate >= body.from && poDate <= body.to);  // replaced by this window
      });
      const fresh = (body.rows || []).map(function (r) { return COLUMNS.map(function (c) { return r[c] === undefined || r[c] === null ? '' : String(r[c]); }); });
      const all = keep.concat(fresh).sort(function (a, b) { return (b[7] + b[1]).localeCompare(a[7] + a[1]); });
      writeRows_(sh, all);
      Object.assign(meta, { status: 'OK', statusMessage: '', lastSyncAt: body.syncedAt || now, lastAttemptAt: now, rowCount: all.length });
      writeMeta_(meta);
      log.appendRow([now, 'OK', 'window/' + (body.jobKind || ''), body.poType, body.from, body.to, fresh.length, '']);
      CacheService.getScriptCache().remove('rows');
      return json_({ ok: true, message: fresh.length + ' lines stored for ' + body.poType + ' ' + body.from + '..' + body.to });
    }

    if (body.kind === 'done') {
      meta.status = 'OK';
      meta.statusMessage = '';
      meta.lastSyncAt = body.syncedAt || now;
      meta['last_' + (body.jobKind || 'sync') + 'At'] = now;
      writeMeta_(meta);
      log.appendRow([now, 'OK', 'done/' + (body.jobKind || ''), '', '', '', (body.stats && body.stats.rows) || '', '']);
      if (log.getLastRow() > 5000) log.deleteRows(2, 1000);
      return json_({ ok: true, message: 'Run recorded' });
    }

    return json_({ ok: false, message: 'Unknown request' });
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ read */
function doGet(e) {
  if ((e.parameter.key || '') !== READ_KEY) return json_({ ok: false, message: 'Bad key' });
  const meta = readMeta_();
  const last = meta.lastSyncAt ? new Date(meta.lastSyncAt) : null;
  meta.ageMinutes = last ? Math.round((Date.now() - last.getTime()) / 60000) : null;
  meta.isStale = meta.ageMinutes === null || meta.ageMinutes > STALE_AFTER_MIN;
  if (e.parameter.meta === '1') return json_({ ok: true, meta: meta });

  const cache = CacheService.getScriptCache();
  const hit = cache.get('rows');
  let rows;
  if (hit) {
    rows = JSON.parse(hit);
  } else {
    rows = readRows_(linesSheet_()).map(function (v) {
      const o = {};
      COLUMNS.forEach(function (c, i) { o[c] = NUMERIC[c] ? (parseFloat(v[i]) || 0) : v[i]; });
      return o;
    });
    const s = JSON.stringify(rows);
    if (s.length < 95000) cache.put('rows', s, 60);
  }
  return json_({ ok: true, meta: meta, rows: rows });
}
