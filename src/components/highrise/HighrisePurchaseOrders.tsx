'use client';

// Purchase Orders table fed live from Highrise (via /api/highrise/purchase-orders).
// Polls every 30 s and on tab focus, so every device sees new Highrise data within ~1 minute
// of the sync running on the laptop.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

export interface HighrisePOLine {
  lineKey: string;
  poNo: string;
  poType: string;
  supplier: string;
  project: string;
  material: string;
  unit: string;
  poDate: string;     // yyyy-mm-dd
  validTill: string;  // yyyy-mm-dd
  status: string;     // Approve | UnApproved | Token | Token(CancelPO) | Freezed | Cancelled | Completed | Foreclosed
  qtyOrdered: number;
  receivedQty: number;
  pendingQty: number;
  receivedPct: number;
}

interface FeedMeta {
  status?: string;
  statusMessage?: string;
  lastSyncAt?: string;
  ageMinutes: number | null;
  isStale: boolean;
  rowCount?: number;
}

const POLL_MS = 30_000;
const PAGE_SIZE = 15;

const pill = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset';
const TONE: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
};
const STATUS_LABEL: Record<string, [string, keyof typeof TONE]> = {
  approve: ['Approved', 'blue'],
  unapproved: ['Unapproved', 'amber'],
  token: ['Token', 'violet'],
  'token(cancelpo)': ['Token (cancel PO)', 'red'],
  freezed: ['Freezed', 'slate'],
  cancelled: ['Cancelled', 'red'],
  completed: ['Completed', 'green'],
  foreclosed: ['Foreclosed', 'slate'],
};

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtDate = (iso: string) =>
  iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtQty = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
const isOpen = (s: string) => ['approve', 'freezed'].includes(s.toLowerCase());

function ago(iso?: string) {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

function deliveryFlags(r: HighrisePOLine, today: string) {
  const partial = r.receivedQty > 0 && r.pendingQty > 0;
  const delivered = r.qtyOrdered > 0 && r.pendingQty <= 0;
  const late = isOpen(r.status) && r.pendingQty > 0 && !!r.validTill && r.validTill < today;
  return { partial, delivered, late };
}

type SortKey = 'poNo' | 'supplier' | 'material' | 'project' | 'status' | 'validTill' | 'poDate';

export default function HighrisePurchaseOrders({ defaultProject = '' }: { defaultProject?: string }) {
  const [rows, setRows] = useState<HighrisePOLine[]>([]);
  const [meta, setMeta] = useState<FeedMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [project, setProject] = useState(defaultProject);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'poDate', dir: -1 });
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/highrise/purchase-orders', { cache: 'no-store' });
      const body = await res.json();
      if (!body.ok) throw new Error(body.message || 'Feed error');
      setRows(body.rows || []);
      setMeta(body.meta || null);
      setError(body.hubError ? 'Hub briefly unreachable - showing last data' : null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS);
    window.addEventListener('focus', load);
    return () => { window.clearInterval(id); window.removeEventListener('focus', load); };
  }, [load]);

  const today = localToday();
  const projects = useMemo(() => [...new Set(rows.map((r) => r.project))].filter(Boolean).sort(), [rows]);
  // Accept "Nyati Emblem" or "NYATI EMBLEM" from the app's project switcher.
  const projectMatch = (p: string) => !project || p.toLowerCase().includes(project.toLowerCase()) || project.toLowerCase().includes(p.toLowerCase());
  // Point the dropdown at the matching Highrise project name; fall back to "All projects" when none matches.
  useEffect(() => {
    if (!project || !projects.length || projects.includes(project)) return;
    setProject(projects.find(projectMatch) ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (!projectMatch(r.project)) return false;
      const f = deliveryFlags(r, today);
      if (status === 'late' && !f.late) return false;
      if (status === 'partial' && !f.partial) return false;
      if (status !== 'all' && status !== 'late' && status !== 'partial' && r.status.toLowerCase() !== status) return false;
      return !needle || `${r.poNo} ${r.supplier} ${r.material} ${r.project}`.toLowerCase().includes(needle);
    });
    return list.sort((a, b) => String(a[sort.key]).localeCompare(String(b[sort.key]), undefined, { numeric: true }) * sort.dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, status, project, sort, today]);

  useEffect(() => setPage(1), [q, status, project]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const exportCsv = () => {
    const cols: (keyof HighrisePOLine)[] = ['poNo', 'poType', 'supplier', 'project', 'material', 'unit', 'qtyOrdered', 'receivedQty', 'pendingQty', 'status', 'poDate', 'validTill'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.join(','), ...filtered.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `highrise-purchase-orders-${today}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const manual = meta?.status === 'MANUAL';
  const expired = meta?.status === 'SESSION_EXPIRED' || meta?.status === 'NO_TAB';
  const live = !!meta && !expired && !meta.isStale && meta.status === 'OK';
  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'poDate' ? -1 : 1 }));
  const Th = ({ k, children }: { k: SortKey; children: ReactNode }) => (
    <th className="th cursor-pointer select-none" onClick={() => sortBy(k)}>
      {children} <span className="text-muted">{sort.key === k ? (sort.dir === 1 ? '↑' : '↓') : '⇅'}</span>
    </th>
  );

  return (
    <div className="space-y-3">
      {(expired || (meta && meta.isStale) || error) && (
        <div className={`rounded-lg px-3 py-2 text-sm ring-1 ring-inset ${TONE.amber}`}>
          {meta?.status === 'SESSION_EXPIRED' && 'Highrise sync paused: the Highrise login on the sync laptop has expired. Log in to Highrise again on that laptop. '}
          {meta?.status === 'NO_TAB' && 'Highrise sync paused: the Highrise tab on the sync laptop is closed. Open Highrise there and stay logged in. '}
          {!expired && meta?.isStale && `No new Highrise data since ${ago(meta.lastSyncAt)} - is the sync laptop on with Chrome open? `}
          {error && `${error}. `}
          Showing the last data received.
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <div className="relative w-full max-w-xs">
            <svg className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search POs, vendors, materials…"
              className="h-9 w-full rounded-lg border border-border bg-white px-3 pl-8 text-sm text-ink placeholder:text-muted focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
            />
          </div>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded-lg border border-border bg-white px-3 text-sm text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100">
            <option value="all">All statuses</option>
            {Object.entries(STATUS_LABEL).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            <option value="partial">Partially delivered</option>
            <option value="late">Late (past valid-till, not fully received)</option>
          </select>
          <select value={project} onChange={(e) => setProject(e.target.value)} className="h-9 rounded-lg border border-border bg-white px-3 text-sm text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <div className="ml-auto flex items-center gap-2">
            {manual ? (
              <span className={`${pill} ${TONE.slate}`} title="Turn the integration on in System Settings → General">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                Highrise sync off · stored data
              </span>
            ) : (
              <span className={`${pill} ${live ? TONE.green : TONE.amber}`} title={meta?.lastSyncAt ? new Date(meta.lastSyncAt).toLocaleString() : ''}>
                <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {live ? `Live from Highrise · ${ago(meta?.lastSyncAt)}` : expired ? 'Highrise sync paused' : `Last sync ${ago(meta?.lastSyncAt)}`}
              </span>
            )}
            <button onClick={exportCsv} className="inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-border bg-white px-3 text-sm font-medium transition-colors hover:bg-slate-50">
              CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <Th k="poNo">PO</Th>
                <Th k="supplier">Vendor</Th>
                <Th k="material">Material</Th>
                <Th k="project">Project</Th>
                <Th k="status">Status</Th>
                <Th k="validTill">Delivery due</Th>
                <Th k="poDate">Created</Th>
              </tr>
            </thead>
            <tbody>
              {loading && rows.length === 0 && (
                <tr><td className="td text-muted" colSpan={7}>Loading live Highrise purchase orders…</td></tr>
              )}
              {!loading && shown.length === 0 && (
                <tr><td className="td text-muted" colSpan={7}>{rows.length ? 'No purchase orders match these filters.' : 'No Highrise purchase orders received yet.'}</td></tr>
              )}
              {shown.map((r) => {
                const f = deliveryFlags(r, today);
                const [label, tone] = STATUS_LABEL[r.status.toLowerCase()] || [r.status || '—', 'slate'];
                return (
                  <tr key={r.lineKey} className="hover:bg-slate-50">
                    <td className="td whitespace-nowrap font-medium text-brand-600">
                      {r.poNo}
                      {r.poType !== 'PROJECT MATERIAL PURCHASE' && <div className="text-xs font-normal text-muted">{r.poType.toLowerCase()}</div>}
                    </td>
                    <td className="td">{r.supplier}</td>
                    <td className="td">
                      <div>{r.material}</div>
                      <div className="text-xs text-muted">{fmtQty(r.receivedQty)} {r.unit} of {fmtQty(r.qtyOrdered)} {r.unit} received</div>
                    </td>
                    <td className="td whitespace-nowrap">{r.project}</td>
                    <td className="td">
                      <div className="flex flex-wrap gap-1">
                        <span className={`${pill} ${TONE[tone]}`}>{label}</span>
                        {f.partial && <span className={`${pill} ${TONE.amber}`}>Partially delivered</span>}
                        {f.late && <span className={`${pill} ${TONE.red}`}>Late</span>}
                      </div>
                    </td>
                    <td className="td whitespace-nowrap">{fmtDate(r.validTill)}</td>
                    <td className="td whitespace-nowrap">{fmtDate(r.poDate)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs text-muted">
          <span>
            {filtered.length ? `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, filtered.length)} of ${filtered.length}` : '0 of 0'}
            {' '}lines · {new Set(filtered.map((r) => r.poNo)).size} POs
          </span>
          <div className="flex gap-1">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-border px-2 py-1 disabled:opacity-40">‹</button>
            <span className="px-2 py-1">{page} / {pages}</span>
            <button disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="rounded border border-border px-2 py-1 disabled:opacity-40">›</button>
          </div>
        </div>
      </div>
    </div>
  );
}
