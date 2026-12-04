// Runs inside the extension's own pinned Highrise tab (injected by background.js).
// Performs the same PO Browse search a person would, in the background, using the
// browser's existing Highrise login. It never changes what is shown in the tab.

(() => {
  // A copy left over from before the extension was reloaded can no longer talk to the
  // extension ("Extension context invalidated"). Only skip injection if the existing copy is alive.
  const isAlive = () => { try { return !!(chrome && chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  if (window.__hrSync && window.__hrSync.isAlive && window.__hrSync.isAlive()) return;

  const PATH = '/HighriseSite/POBrowse.aspx';
  const C = 'ctl00$contentMain$';
  const MAX_PAGE = 320; // largest page size PO Browse offers

  class SessionExpired extends Error {}  // really logged out: a person must log in again
  class ServerError extends Error {}     // Highrise hiccup (HTTP 500, network): retry later

  const pad = (n) => String(n).padStart(2, '0');
  const ddmmyyyy = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const dayDiff = (a, b) => Math.round((b - a) / 86400000);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const LOGIN_MSG = 'Highrise session is not active - please log in to Highrise again in Chrome.';
  const looksLikeLogin = (url, html) =>
    /login\.aspx/i.test(url) || /Login1_UserName|hicemtxtcaptcha/.test(html || '');

  // fetch with patience: Highrise sometimes answers 500 or the network drops (laptop waking up).
  // Retries those; a real logout is reported straight away.
  async function hrFetch(url, opts, retryDelays) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      if (attempt) await sleep(retryDelays[attempt - 1]);
      try {
        const r = await fetch(url, opts);
        if (/login\.aspx/i.test(r.url)) throw new SessionExpired(LOGIN_MSG);
        if (r.status >= 500) { lastErr = new ServerError(`Highrise server error (HTTP ${r.status})`); continue; }
        const html = await r.text();
        if (looksLikeLogin(r.url, html)) throw new SessionExpired(LOGIN_MSG);
        if (!html.includes('contentMain_imgbtnRefresh')) { lastErr = new ServerError('Highrise returned an unexpected page'); continue; }
        return html;
      } catch (e) {
        if (e instanceof SessionExpired) throw e;
        lastErr = e instanceof ServerError ? e : new ServerError(`Could not reach Highrise (${e.message})`);
      }
    }
    throw lastErr;
  }

  function serialize(form) {
    const fd = new URLSearchParams();
    for (const el of form.elements) {
      if (!el.name || el.disabled) continue;
      const t = (el.type || '').toLowerCase();
      if (['submit', 'button', 'image', 'file', 'reset'].includes(t)) continue;
      if ((t === 'checkbox' || t === 'radio') && !el.checked) continue;
      if (el.tagName === 'SELECT') { for (const o of el.options) if (o.selected) fd.append(el.name, o.value); }
      else fd.append(el.name, el.value);
    }
    return fd;
  }

  // Fresh, empty PO Browse form (light: the dropdowns are filled later by the page's own scripts).
  async function blankForm(job) {
    const html = await hrFetch(PATH, { credentials: 'include', cache: 'no-store' }, job.retryDelaysMs);
    return serialize(new DOMParser().parseFromString(html, 'text/html').forms[0]);
  }

  // One search = one date window for one PO type. Returns the raw grid rows.
  async function searchWindow(job, poTypeId, from, to, pageSize = job.pageSize) {
    const fd = await blankForm(job);
    const set = (k, v) => { fd.delete(k); [].concat(v).forEach((x) => fd.append(k, x)); };
    set('ctl00$hdfCurrencyId', '1');
    set(C + 'hdLibNo', job.libraryId);
    set(C + 'hdProjectId', job.projectIds.join(','));
    set(C + 'hdStatusId', job.statusIds.join(','));
    set(C + 'hdPOTypeId', poTypeId);
    set(C + 'hdPONo', '1');
    set(C + 'ddlLibraryNo', job.libraryId);
    set(C + 'ProjectCheckList', job.projectIds);
    set(C + 'ddlPOType', poTypeId);
    set(C + 'ddlStatus', job.statusIds);
    set(C + 'ddlMaterialCategory', '0');
    set(C + 'txtFromDate', ddmmyyyy(from));
    set(C + 'txtToDate', ddmmyyyy(to));
    set(C + 'GridViewPager$ddlPagerGridSize', String(pageSize));
    set(C + 'GridViewPager$txtPageNumber', '1');
    fd.set('__EVENTTARGET', '');
    fd.set('__EVENTARGUMENT', '');
    fd.append(C + 'imgbtnRefresh', 'Search');

    let html = await hrFetch(PATH, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: fd.toString(),
    }, job.retryDelaysMs);

    // The response is huge (mostly hidden page state). Parse only the grid table.
    const i = html.indexOf('id="contentMain_gvPOBrowse"');
    if (i < 0) return { headers: [], rows: [] }; // no results for this window
    const tableHtml = html.slice(html.lastIndexOf('<table', i), html.indexOf('</table>', i) + 8);
    html = null; // free memory early
    const table = new DOMParser().parseFromString(tableHtml, 'text/html').querySelector('table');
    const headRow = table.tHead ? table.tHead.rows[0] : table.rows[0];
    const headers = [...headRow.cells].map((c) => c.textContent.trim().toLowerCase().replace(/\s+/g, ' '));
    const rows = [...table.rows]
      .filter((tr) => tr !== headRow)
      .map((tr) => [...tr.cells].map((c) => c.textContent.trim().replace(/\s+/g, ' ')))
      .filter((cells) => /^\d+$/.test(cells[0] || '')); // drops the "Total" footer
    return { headers, rows };
  }

  const HEADER_MAP = {
    'po sr.no.': 'poNo', 'supplier name': 'supplier', 'project name': 'project',
    'material - com.unit': 'material', 'date': 'poDate', 'valid till': 'validTill',
    'status': 'status', 'qty ordered': 'qtyOrdered', 'received qty': 'receivedQty',
  };
  const num = (s) => parseFloat(String(s || '').replace(/,/g, '')) || 0;
  // The Status cell also holds hidden link text (e.g. "UnApproved Token Details"): keep only the status.
  const STATUS_RE = /^(Token\s*\(CancelPO\)|UnApproved|Approve|Freezed|Cancelled|Completed|Foreclosed|Token)(?=\s|$)/i;
  const cleanStatus = (s) => { const t = String(s || '').trim(); const m = STATUS_RE.exec(t); return m ? m[1].replace(/\s+/g, '') : t.split(' ')[0]; };
  const dmyToIso = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s || ''); return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : ''; };

  function normalise(result, poTypeName) {
    const keys = result.headers.map((h) => HEADER_MAP[h] || h);
    const seen = {};
    return result.rows.map((cells) => {
      const r = Object.fromEntries(keys.map((k, i) => [k, cells[i]]));
      const rawMat = r.material || '';
      const cut = rawMat.lastIndexOf(' - ');
      const material = cut > 0 ? rawMat.slice(0, cut).trim() : rawMat.trim();
      const unit = cut > 0 ? rawMat.slice(cut + 3).trim() : '';
      const ordered = num(r.qtyOrdered), received = num(r.receivedQty);
      const base = `${r.poNo}|${material}`;
      seen[base] = (seen[base] || 0) + 1;
      return {
        lineKey: seen[base] === 1 ? base : `${base}|${seen[base]}`,
        poNo: r.poNo, poType: poTypeName, supplier: r.supplier || '', project: r.project || '',
        material, unit, poDate: dmyToIso(r.poDate), validTill: dmyToIso(r.validTill), status: cleanStatus(r.status),
        qtyOrdered: ordered, receivedQty: received,
        pendingQty: Math.round(Math.max(ordered - received, 0) * 10000) / 10000,
        receivedPct: ordered ? Math.round((received / ordered) * 1000) / 10 : 0,
      };
    });
  }

  // Splits [from, to] into chunks, newest first. A chunk that fills a whole page, or that
  // Highrise keeps failing on (often because the answer is too big), is split again.
  async function runJob(job, send) {
    const from = fromIso(job.from), to = fromIso(job.to);
    const stats = { searches: 0, rows: 0, truncated: 0, retriedSplits: 0, startedAt: new Date().toISOString() };
    const splitNewestFirst = (queue, a, b) => {
      const mid = addDays(a, Math.floor(dayDiff(a, b) / 2));
      queue.unshift([addDays(mid, 1), b], [a, mid]); // newer half first: windows always go newest -> oldest
    };
    for (const t of job.poTypes) {
      const queue = [];
      // A resumed backfill gives each PO type its own end date (where the last run stopped).
      const typeTo = t.to ? fromIso(t.to) : to;
      for (let end = typeTo; end >= from; end = addDays(end, -job.chunkDays)) {
        const start = addDays(end, -(job.chunkDays - 1));
        queue.push([start < from ? from : start, end]);
      }
      while (queue.length) {
        const [a, b] = queue.shift();
        let res;
        try {
          res = await searchWindow(job, t.id, a, b);
        } catch (e) {
          if (e instanceof ServerError && dayDiff(a, b) >= 1) { stats.retriedSplits++; splitNewestFirst(queue, a, b); continue; }
          throw e;
        }
        stats.searches++;
        let full = res.rows.length >= job.pageSize;
        if (full && dayDiff(a, b) >= 1) { splitNewestFirst(queue, a, b); continue; }
        if (full && job.pageSize < MAX_PAGE) {
          // One very busy day: retry it with Highrise's largest page size.
          res = await searchWindow(job, t.id, a, b, MAX_PAGE);
          stats.searches++;
          full = res.rows.length >= MAX_PAGE;
        }
        if (full) stats.truncated++;
        const rows = normalise(res, t.name);
        stats.rows += rows.length;
        await send({ type: 'hr-window', jobId: job.id, kind: job.kind, poType: t.name, from: isoDate(a), to: isoDate(b), truncated: full, rows });
        await sleep(job.pauseMs);
      }
    }
    stats.finishedAt = new Date().toISOString();
    return stats;
  }

  async function run(job, send) {
    if (window.__hrSync.busy) return { busy: true };
    window.__hrSync.busy = true;
    job.retryDelaysMs = job.retryDelaysMs || [20000, 60000, 120000];
    try {
      const stats = await runJob(job, send);
      await send({ type: 'hr-done', jobId: job.id, kind: job.kind, stats });
    } catch (e) {
      const type = e instanceof SessionExpired ? 'hr-expired' : 'hr-error';
      try { await send({ type, jobId: job.id, kind: job.kind, message: String(e.message || e) }); } catch (e2) { /* extension reloaded */ }
    } finally {
      window.__hrSync.busy = false;
    }
    return { finished: true };
  }

  window.__hrSync = { busy: false, isAlive, run, runJob, normalise, searchWindow };

  if (isAlive() && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.cmd === 'hr-run') {
        if (window.__hrSync.busy) { sendResponse({ busy: true }); return; }
        run(msg.job, (m) => chrome.runtime.sendMessage(m));
        sendResponse({ started: true });
      }
      if (msg && msg.cmd === 'hr-ping') sendResponse({ busy: window.__hrSync.busy });
    });
  }
})();
