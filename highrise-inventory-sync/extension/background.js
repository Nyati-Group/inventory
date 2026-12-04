// Highrise Live Sync - background service worker.
// On a timer it finds the open Highrise tab, injects content.js, and runs a sync job.
// Each date window the tab sends back is pushed straight to the Google Sheet hub.

const HIGHRISE_ORIGIN = 'https://integratedmanagement.nyatigroup.com';

const DEFAULTS = {
  enabled: true,
  hubUrl: '',
  writeSecret: '',
  libraryId: '66',                                   // RE Library
  projectIds: ['356', '355', '346', '341'],          // ELENOR, EMBLEM, EVANIA, EVOQUE
  statusIds: ['-3', '-2', '0', '1', '2', '3', '4', '5'],
  poTypes: [
    { id: '1', name: 'PROJECT MATERIAL PURCHASE' },
    { id: '2', name: 'CAPITAL GOODS PURCHASE' },
    { id: '3', name: 'FOREGIN PURCHASE' },
  ],
  quickMinutes: 10,    // quick sync: today + yesterday
  quickDays: 2,
  deepHours: 6,        // deep refresh: catches status / receipt changes on older POs
  deepDays: 30,
  lookbackDays: 90,    // full backfill window; rows older than this are dropped from the hub
  chunkDays: 4,
  pageSize: 160,
  pauseMs: 2000,       // pause between searches, to go easy on the Highrise server
};

// A run that has sent nothing for this long is treated as dead. A window normally takes < 2 min;
// with Highrise server errors it may wait up to ~3.5 min per retry cycle before splitting.
const STALE_RUN_MS = 20 * 60 * 1000;
// The extension's own Highrise tab. Your normal Highrise tab is never used, so browsing in it
// can't interrupt a sync.
const SYNC_TAB_URL = HIGHRISE_ORIGIN + '/HighriseSite/POBrowse.aspx';

async function getCfg() {
  const { cfg } = await chrome.storage.local.get('cfg');
  return { ...DEFAULTS, ...(cfg || {}) };
}

async function setStatus(patch) {
  const { status } = await chrome.storage.local.get('status');
  const next = { ...(status || {}), ...patch, updatedAt: new Date().toISOString() };
  if (patch.logLine) {
    next.log = [`${new Date().toLocaleTimeString()}  ${patch.logLine}`, ...((status && status.log) || [])].slice(0, 25);
    delete next.logLine;
  }
  await chrome.storage.local.set({ status: next });
  chrome.action.setBadgeText({ text: next.state === 'OK' || next.state === 'RUNNING' ? '' : '!' });
  chrome.action.setBadgeBackgroundColor({ color: '#DC2626' });
  return next;
}

async function setupAlarms() {
  const c = await getCfg();
  await chrome.alarms.clearAll();
  if (!c.enabled) return;
  chrome.alarms.create('quick', { delayInMinutes: 1, periodInMinutes: Math.max(3, c.quickMinutes) });
  chrome.alarms.create('deep', { delayInMinutes: 30, periodInMinutes: Math.max(60, c.deepHours * 60) });
}

// After the extension is updated/reloaded, an old copy of content.js may be stranded in the
// sync tab ("Extension context invalidated"). Reloading that tab clears it.
async function refreshSyncTab() {
  const { syncTabId } = await chrome.storage.local.get('syncTabId');
  if (!syncTabId) return;
  try { await chrome.tabs.reload(syncTabId); } catch (e) { /* tab gone: a new one is opened on the next run */ }
}

chrome.runtime.onInstalled.addListener(() => { setupAlarms(); refreshSyncTab(); });
chrome.runtime.onStartup.addListener(setupAlarms);
chrome.alarms.onAlarm.addListener((a) => startJob(a.name));

// ------------------------------------------------------------------ hub

let pushChain = Promise.resolve();

async function pushHub(body) {
  const c = await getCfg();
  if (!c.hubUrl) throw new Error('Hub URL not set (open the extension and paste it).');
  const r = await fetch(c.hubUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret: c.writeSecret, ...body }),
  });
  const j = await r.json().catch(() => ({ ok: false, message: `Hub HTTP ${r.status}` }));
  if (!j.ok) throw new Error(j.message || 'Hub rejected the update');
  return j;
}

// Pushes run one after another, in the order the windows arrive.
function queuePush(body) {
  const p = pushChain.then(() => pushHub(body));
  pushChain = p.catch(() => {});
  return p;
}

async function reportProblem(state, message) {
  const { status } = await chrome.storage.local.get('status');
  await setStatus({ state, message, logLine: message });
  if (!status || status.state !== state) {
    try { await queuePush({ status: state, message }); } catch (e) { /* hub unreachable: nothing more to do */ }
  }
}

// ------------------------------------------------------------------ jobs

function waitForLoad(tabId) {
  return new Promise((resolve) => {
    const done = (id, info) => { if (id === tabId && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(done); resolve(); } };
    chrome.tabs.onUpdated.addListener(done);
    setTimeout(() => { chrome.tabs.onUpdated.removeListener(done); resolve(); }, 60000);
  });
}

// Returns the extension's own pinned Highrise tab, (re)creating it when needed.
async function getSyncTab() {
  const { syncTabId } = await chrome.storage.local.get('syncTabId');
  let tab = null;
  if (syncTabId) {
    try { tab = await chrome.tabs.get(syncTabId); } catch (e) { tab = null; }
    if (tab && !(tab.url || '').startsWith(HIGHRISE_ORIGIN)) tab = null; // someone navigated it elsewhere
  }
  if (!tab) {
    // Only open our own tab if you are using Highrise in this Chrome (i.e. logged in here).
    const yours = await chrome.tabs.query({ url: HIGHRISE_ORIGIN + '/*' });
    if (!yours.length) return null;
    tab = await chrome.tabs.create({ url: SYNC_TAB_URL, pinned: true, active: false, index: 0 });
    await chrome.storage.local.set({ syncTabId: tab.id });
    await waitForLoad(tab.id);
  } else if (tab.discarded || tab.status !== 'complete') {
    await chrome.tabs.reload(tab.id);
    await waitForLoad(tab.id);
  }
  try { await chrome.tabs.update(tab.id, { autoDiscardable: false }); } catch (e) { /* older Chrome */ }
  return chrome.tabs.get(tab.id);
}

// If the sync tab is closed or reloaded mid-run, end the run now instead of waiting for it to go stale.
async function syncTabInterrupted(tabId, why) {
  const [{ syncTabId }, { running }] = await Promise.all([chrome.storage.local.get('syncTabId'), chrome.storage.session.get('running')]);
  if (tabId !== syncTabId || !running) return;
  await chrome.storage.session.remove('running');
  await setStatus({ state: 'ERROR', message: `Sync tab was ${why}; it will retry on the next run.`, logLine: `Sync tab was ${why} during ${running.kind} sync - will retry` });
}
chrome.tabs.onRemoved.addListener((tabId) => syncTabInterrupted(tabId, 'closed'));
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === 'loading') syncTabInterrupted(tabId, 'reloaded'); });

const pad2 = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dayBefore = (iso) => { const [y, m, d] = iso.split('-').map(Number); return isoDay(new Date(y, m - 1, d - 1)); };

// coverage = { [poType]: oldest date already loaded by the backfill }. A backfill only loads
// what is still missing, so an interrupted backfill resumes instead of starting over.
function buildJob(kind, c, coverage = {}) {
  const days = kind === 'backfill' ? c.lookbackDays : kind === 'deep' ? c.deepDays : c.quickDays;
  const today = new Date();
  const from = isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1)));
  let poTypes = c.poTypes;
  if (kind === 'backfill') {
    poTypes = c.poTypes
      .map((t) => (coverage[t.name] ? { ...t, to: dayBefore(coverage[t.name]) } : t))
      .filter((t) => !t.to || t.to >= from);
    if (!poTypes.length) return null; // nothing left to load
  }
  const to = poTypes.map((t) => t.to || isoDay(today)).sort().pop(); // for the log message only
  return {
    id: `${kind}-${Date.now()}`, kind, from, to,
    keepFrom: isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (c.lookbackDays - 1))),
    libraryId: c.libraryId, projectIds: c.projectIds, statusIds: c.statusIds, poTypes,
    chunkDays: kind === 'quick' ? days : c.chunkDays, pageSize: c.pageSize, pauseMs: c.pauseMs,
  };
}

async function startJob(kind, { fresh = false } = {}) {
  const c = await getCfg();
  if (!c.enabled || !c.hubUrl) return { ok: false, message: 'Sync is off or hub URL is missing.' };

  const { running } = await chrome.storage.session.get('running');
  if (running && Date.now() - running.at < STALE_RUN_MS) {
    return { ok: false, message: `A ${running.kind} sync is already running.` };
  }
  // "Full backfill" button: start over from scratch.
  if (fresh) await chrome.storage.local.remove(['backfilledAt', 'coverage']);
  // Until the 90-day backfill has finished once, every run continues it.
  const { backfilledAt, coverage = {} } = await chrome.storage.local.get(['backfilledAt', 'coverage']);
  if (!backfilledAt && kind !== 'backfill') kind = 'backfill';

  let job = buildJob(kind, c, coverage);
  if (!job) {
    // Backfill already covers the whole window: mark it done and do a normal quick sync.
    await chrome.storage.local.set({ backfilledAt: new Date().toISOString() });
    await setStatus({ logLine: 'Backfill already complete' });
    kind = 'quick';
    job = buildJob(kind, c);
  }

  const tab = await getSyncTab();
  if (!tab) {
    await reportProblem('NO_TAB', 'Highrise is not open in Chrome. Open Highrise and stay logged in.');
    return { ok: false, message: 'Highrise is not open in Chrome.' };
  }
  const launch = async () => {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    return chrome.tabs.sendMessage(tab.id, { cmd: 'hr-run', job });
  };
  try {
    let resp;
    try {
      resp = await launch();
    } catch (e) {
      // Usually a stranded copy from before an extension reload: reload the sync tab and try once more.
      await chrome.tabs.reload(tab.id);
      await waitForLoad(tab.id);
      resp = await launch();
    }
    if (resp && resp.busy) {
      if (running) return { ok: false, message: 'The sync tab is still busy with the previous sync.' };
      // Busy but nothing of ours is running: a stranded copy. Clear it and start again.
      await chrome.tabs.reload(tab.id);
      await waitForLoad(tab.id);
      resp = await launch();
      if (resp && resp.busy) return { ok: false, message: 'The sync tab is still busy.' };
    }
  } catch (e) {
    await reportProblem('ERROR', `Could not start in the Highrise sync tab: ${e.message}`);
    return { ok: false, message: e.message };
  }
  await chrome.storage.session.set({ running: { kind, at: Date.now(), jobId: job.id, rows: 0 } });
  const resumed = kind === 'backfill' && Object.keys(coverage).length > 0;
  const label = resumed ? 'Resumed backfill' : `Started ${kind} sync`;
  await setStatus({ state: 'RUNNING', message: `${kind} sync running (${job.from} → ${job.to})`, logLine: `${label} ${job.from} → ${job.to}` });
  return { ok: true, message: `${kind} sync started` };
}

// ------------------------------------------------------------------ messages from the Highrise tab / popup

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case 'hr-window': {
        const job = await chrome.storage.session.get('running');
        await queuePush({
          status: 'OK', kind: 'window', jobKind: msg.kind, poType: msg.poType,
          from: msg.from, to: msg.to, rows: msg.rows,
          keepFrom: buildJob('backfill', await getCfg()).keepFrom,
          syncedAt: new Date().toISOString(),
        });
        if (job.running) await chrome.storage.session.set({ running: { ...job.running, at: Date.now(), rows: (job.running.rows || 0) + msg.rows.length } });
        if (msg.kind === 'backfill') {
          // Windows arrive newest -> oldest, so this window's start is now the oldest loaded date.
          const { coverage = {} } = await chrome.storage.local.get('coverage');
          if (!coverage[msg.poType] || msg.from < coverage[msg.poType]) {
            await chrome.storage.local.set({ coverage: { ...coverage, [msg.poType]: msg.from } });
          }
        }
        if (msg.truncated) await setStatus({ logLine: `Warning: ${msg.poType} ${msg.from} has more rows than one page` });
        return { ok: true };
      }
      case 'hr-done': {
        await chrome.storage.session.remove('running');
        if (msg.kind === 'backfill') await chrome.storage.local.set({ backfilledAt: new Date().toISOString() });
        await queuePush({ status: 'OK', kind: 'done', jobKind: msg.kind, stats: msg.stats, syncedAt: new Date().toISOString() });
        await setStatus({ state: 'OK', message: '', lastOkAt: new Date().toISOString(), lastStats: { kind: msg.kind, ...msg.stats },
          logLine: `${msg.kind} sync done: ${msg.stats.rows} lines, ${msg.stats.searches} searches` });
        return { ok: true };
      }
      case 'hr-expired':
        await chrome.storage.session.remove('running');
        await reportProblem('SESSION_EXPIRED', msg.message);
        return { ok: true };
      case 'hr-error':
        await chrome.storage.session.remove('running');
        await reportProblem('ERROR', msg.message);
        return { ok: true };
      case 'popup-run':
        return startJob(msg.kind, { fresh: msg.kind === 'backfill' });
      case 'popup-saved':
        await setupAlarms();
        return { ok: true };
      default:
        return undefined;
    }
  })()
    .then(sendResponse)
    .catch(async (e) => {
      await setStatus({ state: 'ERROR', message: e.message, logLine: `Error: ${e.message}` });
      sendResponse({ ok: false, message: e.message });
    });
  return true; // async response
});
