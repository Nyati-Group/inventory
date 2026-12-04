const $ = (id) => document.getElementById(id);
const LABEL = { OK: 'Live', RUNNING: 'Syncing…', ERROR: 'Error', SESSION_EXPIRED: 'Log in again', NO_TAB: 'Highrise not open', NEW: 'not set up' };

async function load() {
  const { cfg = {}, status = {} } = await chrome.storage.local.get(['cfg', 'status']);
  $('hubUrl').value = cfg.hubUrl || '';
  $('writeSecret').value = cfg.writeSecret || '';
  $('quickMinutes').value = cfg.quickMinutes || 10;
  $('lookbackDays').value = cfg.lookbackDays || 90;
  $('enabled').checked = cfg.enabled !== false;
  $('libraryId').value = cfg.libraryId || '66';
  $('projectIds').value = (cfg.projectIds || ['356', '355', '346', '341']).join(',');
  showStatus(status, cfg);
}

function showStatus(s, cfg) {
  const state = cfg && !cfg.hubUrl ? 'NEW' : s.state || 'NEW';
  $('state').textContent = LABEL[state] || state;
  $('state').className = 'pill ' + state;
  $('message').textContent = s.message || '';
  $('last').textContent = s.lastOkAt ? `Last successful sync: ${new Date(s.lastOkAt).toLocaleString()}` + (s.lastStats ? ` (${s.lastStats.kind}, ${s.lastStats.rows} lines)` : '') : '';
  $('log').textContent = (s.log || []).join('\n');
}

chrome.storage.onChanged.addListener(async (changes) => {
  if (changes.status) showStatus(changes.status.newValue || {}, (await chrome.storage.local.get('cfg')).cfg || {});
});

$('save').onclick = async () => {
  const { cfg = {} } = await chrome.storage.local.get('cfg');
  const next = {
    ...cfg,
    hubUrl: $('hubUrl').value.trim(),
    writeSecret: $('writeSecret').value.trim(),
    quickMinutes: Math.max(3, parseInt($('quickMinutes').value, 10) || 10),
    lookbackDays: Math.max(7, parseInt($('lookbackDays').value, 10) || 90),
    enabled: $('enabled').checked,
    libraryId: $('libraryId').value.trim() || '66',
    projectIds: $('projectIds').value.split(',').map((s) => s.trim()).filter(Boolean),
  };
  await chrome.storage.local.set({ cfg: next });
  await chrome.runtime.sendMessage({ type: 'popup-saved' });
  $('saveMsg').textContent = 'Saved.';
  setTimeout(() => ($('saveMsg').textContent = ''), 2000);
};

async function run(kind) {
  const r = await chrome.runtime.sendMessage({ type: 'popup-run', kind });
  $('message').textContent = r ? r.message : '';
}
$('runQuick').onclick = () => run('quick');
$('runDeep').onclick = () => run('deep');
$('runBackfill').onclick = () => run('backfill');

// Reads the Library / Project ids straight from the PO Browse page's own dropdowns.
$('detect').onclick = async () => {
  const tabs = await chrome.tabs.query({ url: 'https://integratedmanagement.nyatigroup.com/HighriseSite/POBrowse.aspx*' });
  if (!tabs.length) { $('detectMsg').textContent = 'Open PO Browse in Highrise first.'; return; }
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tabs[0].id },
    func: () => {
      const sel = (id) => document.getElementById(id);
      const lib = sel('contentMain_ddlLibraryNo');
      const proj = sel('contentMain_ProjectCheckList');
      return {
        libraryId: lib ? lib.value : null,
        projects: proj ? [...proj.options].map((o) => ({ id: o.value, name: o.text })) : [],
      };
    },
  });
  if (!result || !result.projects.length) { $('detectMsg').textContent = 'Could not read the dropdowns - is the page fully loaded?'; return; }
  if (result.libraryId && result.libraryId !== '0') $('libraryId').value = result.libraryId;
  $('projectIds').value = result.projects.map((p) => p.id).join(',');
  $('detectMsg').textContent = `Found ${result.projects.length} projects: ${result.projects.map((p) => p.name).join(', ')}. Click Save.`;
};

load();
