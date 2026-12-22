// Imports the Highrise PO feed (Google Sheet hub, see highrise-inventory-sync/) into MongoDB.
//
//  - Projects, vendors and materials that appear in Highrise are created on first sight (mapped by name).
//  - Each PO line is stored in HighrisePOLine. When a later sync shows a higher received quantity, a
//    HighriseReceipt is recorded and the project's stock goes up (the first receipt's time drives TAT).
//  - The very first import is a baseline: quantities already received have no known date, so they are
//    recorded but don't change stock or TAT.
//
// Takes the Prisma client as a parameter and uses relative imports only, so scripts (Node type stripping)
// can run it as well as the app. Keep this file erasable-syntax only.

import type { Prisma, PrismaClient } from "@prisma/client";

export interface FeedRow {
  lineKey: string;
  poNo: string;
  poType: string;
  supplier: string;
  project: string;
  material: string;
  unit: string;
  poDate: string; // yyyy-mm-dd
  validTill: string;
  status: string;
  qtyOrdered: number;
  receivedQty: number;
  pendingQty: number;
}

export interface FeedMeta {
  status?: string;
  statusMessage?: string;
  lastSyncAt?: string;
  ageMinutes: number | null;
  isStale: boolean;
  rowCount?: number;
}

export interface ImportResult {
  rows: number;
  newLines: number;
  changedLines: number;
  receipts: number;
  projectsCreated: number;
  vendorsCreated: number;
  materialsCreated: number;
  baseline: boolean;
}

/** Fetch the hub feed (server side only — the URL carries the read key). */
export async function fetchHighriseFeed(url: string): Promise<{ meta: FeedMeta; rows: FeedRow[] }> {
  const res = await fetch(url, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(25_000) });
  const body = (await res.json()) as { ok: boolean; message?: string; meta: FeedMeta; rows: FeedRow[] };
  if (!body.ok) throw new Error(body.message || "Highrise hub returned an error");
  return { meta: body.meta, rows: body.rows ?? [] };
}

const norm = (s: string) => (s ?? "").replace(/\s+/g, " ").trim();
const upper = (s: string) => norm(s).toUpperCase();
export const materialKey = (name: string, unit: string) => `${norm(name).toLowerCase()}|${norm(unit).toLowerCase()}`;

export function titleCase(s: string) {
  return norm(s)
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

/** "NYATI EVOQUE" → "EVOQUE" (max 10 capital letters/digits). */
export function projectCodeFrom(name: string) {
  const words = upper(name).replace(/[^A-Z0-9 ]/g, "").split(" ").filter(Boolean);
  const meaningful = words.filter((w) => w !== "NYATI");
  const code = (meaningful.length ? meaningful : words).join("").slice(0, 10);
  return code || "PRJ";
}

const CATEGORY_RULES: [RegExp, string][] = [
  [/cement|opc|ppc|ggbs|fly ?ash(?! brick)/i, "Cement"],
  [/\btmt\b|steel|rebar|binding wire|\bms\b|angle|channel|beam|plate|chequered/i, "Steel"],
  [/sand|aggregate|metal|grit|murum|crush/i, "Sand & Aggregates"],
  [/brick|block|aac|siporex/i, "Masonry"],
  [/ready ?mix|\brmc\b|concrete m\d/i, "Ready-Mix Concrete"],
  [/paint|putty|primer|emulsion|enamel|distemper|thinner/i, "Paint & Finishes"],
  [/wire|cable|mcb|rccb|conduit|switch|socket|light|lamp|led|db box|electrical/i, "Electrical"],
  [/pipe|cpvc|upvc|pvc|valve|elbow|tee|bend|coupler|socket|fitting|tap|plumb|end cap|reducer/i, "Plumbing"],
  [/waterproof|membrane|bitumen|sealant|admixture|chemical/i, "Waterproofing"],
  [/ply|shutter|formwork|prop|span/i, "Shuttering"],
  [/tile|granite|marble|stone|kota/i, "Flooring & Tiles"],
  [/door|window|frame|glass|hardware|hinge|lock/i, "Doors & Windows"],
];

export function categoryFor(material: string) {
  return CATEGORY_RULES.find(([re]) => re.test(material))?.[1] ?? "General";
}

function dateOrNull(s: string | undefined) {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const d = new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const r3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;

/** Atomic import lock (5 min) so two imports never apply the same receipt twice. */
async function acquireLock(db: PrismaClient) {
  const now = Math.floor(Date.now() / 1000);
  await db.counter.upsert({ where: { key: "highrise-import-lock" }, create: { key: "highrise-import-lock", value: 0 }, update: {} }).catch(() => undefined);
  const r = await db.counter.updateMany({ where: { key: "highrise-import-lock", value: { lt: now - 300 } }, data: { value: now } });
  return r.count === 1;
}
async function releaseLock(db: PrismaClient) {
  await db.counter.update({ where: { key: "highrise-import-lock" }, data: { value: 0 } }).catch(() => undefined);
}

async function nextMaterialCode(db: PrismaClient) {
  const c = await db.counter.upsert({ where: { key: "material-hr" }, create: { key: "material-hr", value: 1 }, update: { value: { increment: 1 } } });
  return `HR-${String(c.value).padStart(5, "0")}`;
}

/**
 * Import feed rows. Idempotent; only new or changed lines are written.
 * `baseline` (first import) records received quantities without creating receipts/stock.
 */
export async function importHighriseRows(db: PrismaClient, rows: FeedRow[], opts: { baseline?: boolean } = {}): Promise<ImportResult | null> {
  if (!(await acquireLock(db))) return null;
  try {
    const existingCount = await db.highrisePOLine.count();
    const baseline = opts.baseline ?? existingCount === 0;
    const result: ImportResult = { rows: rows.length, newLines: 0, changedLines: 0, receipts: 0, projectsCreated: 0, vendorsCreated: 0, materialsCreated: 0, baseline };

    // ── master data ───────────────────────────────────────────────
    const projects = await db.project.findMany({ select: { id: true, code: true, name: true, highriseName: true } });
    const projectByName = new Map<string, string>();
    for (const p of projects) {
      projectByName.set(upper(p.highriseName ?? p.name), p.id);
      projectByName.set(upper(p.name), p.id);
    }
    const admins = await db.user.findMany({ where: { role: "ADMIN" }, select: { id: true } });
    for (const name of [...new Set(rows.map((r) => upper(r.project)).filter(Boolean))]) {
      if (projectByName.has(name)) continue;
      let code = projectCodeFrom(name);
      for (let i = 2; projects.some((p) => p.code === code); i++) code = `${projectCodeFrom(name).slice(0, 8)}${i}`;
      const p = await db.project.create({
        data: {
          code,
          name: titleCase(name),
          highriseName: name,
          city: "Pune",
          siteAddress: "Site address not set — update it in Project Settings",
          settings: { create: {} },
          members: { create: admins.map((a) => ({ userId: a.id })) },
        },
      });
      projects.push({ id: p.id, code: p.code, name: p.name, highriseName: name });
      projectByName.set(name, p.id);
      result.projectsCreated++;
    }

    const vendors = await db.vendor.findMany({ select: { id: true, name: true, highriseName: true } });
    const vendorByName = new Map<string, string>();
    for (const v of vendors) {
      vendorByName.set(upper(v.highriseName ?? v.name), v.id);
      vendorByName.set(upper(v.name), v.id);
    }
    for (const name of [...new Set(rows.map((r) => upper(r.supplier)).filter(Boolean))]) {
      if (vendorByName.has(name)) continue;
      const v = await db.vendor.create({ data: { name: titleCase(name), highriseName: name, emails: [], city: "", notes: "Created from the Highrise PO feed — add email, phone and city." } });
      vendorByName.set(name, v.id);
      result.vendorsCreated++;
    }

    const categories = new Map((await db.materialCategory.findMany()).map((c) => [c.name, c.id]));
    const materials = await db.material.findMany({ select: { id: true, name: true, unit: true, highriseKey: true } });
    const materialByKey = new Map<string, string>();
    for (const m of materials) {
      materialByKey.set(m.highriseKey ?? materialKey(m.name, m.unit), m.id);
      materialByKey.set(materialKey(m.name, m.unit), m.id);
    }
    const seenMaterials = new Map<string, { name: string; unit: string }>();
    for (const r of rows) if (norm(r.material)) seenMaterials.set(materialKey(r.material, r.unit), { name: norm(r.material), unit: norm(r.unit) || "nos" });
    for (const [key, m] of seenMaterials) {
      if (materialByKey.has(key)) continue;
      const catName = categoryFor(m.name);
      let catId = categories.get(catName);
      if (!catId) {
        catId = (await db.materialCategory.upsert({ where: { name: catName }, create: { name: catName }, update: {} })).id;
        categories.set(catName, catId);
      }
      const created = await db.material.create({ data: { code: await nextMaterialCode(db), name: m.name, unit: m.unit, categoryId: catId, highriseKey: key } });
      materialByKey.set(key, created.id);
      result.materialsCreated++;
    }

    // Every project × material seen in Highrise gets a stock row (stock starts at 0 until counted/received).
    const stockRows = await db.materialProjectStock.findMany({ select: { projectId: true, materialId: true } });
    const haveStock = new Set(stockRows.map((s) => `${s.projectId}:${s.materialId}`));
    const needStock = new Map<string, { projectId: string; materialId: string }>();
    for (const r of rows) {
      const projectId = projectByName.get(upper(r.project));
      const materialId = materialByKey.get(materialKey(r.material, r.unit));
      if (projectId && materialId && !haveStock.has(`${projectId}:${materialId}`)) needStock.set(`${projectId}:${materialId}`, { projectId, materialId });
    }
    if (needStock.size) await db.materialProjectStock.createMany({ data: [...needStock.values()] });

    // Vendor ↔ project book and vendor ↔ material links, so RFQs can invite Highrise suppliers.
    const pvs = new Set((await db.projectVendor.findMany({ select: { projectId: true, vendorId: true } })).map((x) => `${x.projectId}:${x.vendorId}`));
    const vms = new Set((await db.vendorMaterial.findMany({ select: { vendorId: true, materialId: true } })).map((x) => `${x.vendorId}:${x.materialId}`));
    const newPv = new Map<string, { projectId: string; vendorId: string }>();
    const newVm = new Map<string, { vendorId: string; materialId: string }>();
    for (const r of rows) {
      const projectId = projectByName.get(upper(r.project));
      const vendorId = vendorByName.get(upper(r.supplier));
      const materialId = materialByKey.get(materialKey(r.material, r.unit));
      if (projectId && vendorId && !pvs.has(`${projectId}:${vendorId}`)) newPv.set(`${projectId}:${vendorId}`, { projectId, vendorId });
      if (vendorId && materialId && !vms.has(`${vendorId}:${materialId}`)) newVm.set(`${vendorId}:${materialId}`, { vendorId, materialId });
    }
    if (newPv.size) await db.projectVendor.createMany({ data: [...newPv.values()] });
    if (newVm.size) await db.vendorMaterial.createMany({ data: [...newVm.values()] });

    // ── PO lines ──────────────────────────────────────────────────
    const existing = new Map(
      (
        await db.highrisePOLine.findMany({
          select: { id: true, lineKey: true, status: true, qtyOrdered: true, receivedQty: true, pendingQty: true, validTill: true, firstReceiptAt: true, fullyReceivedAt: true, baselineReceived: true },
        })
      ).map((l) => [l.lineKey, l]),
    );
    const now = new Date();
    const creates: Prisma.HighrisePOLineCreateManyInput[] = [];
    const receipts: { lineKey: string; poNo: string; projectId: string | null; materialId: string | null; vendorId: string | null; qty: number; at: Date }[] = [];
    const seenKeys = new Set<string>();

    for (const r of rows) {
      if (!r.lineKey || seenKeys.has(r.lineKey)) continue;
      seenKeys.add(r.lineKey);
      const projectId = projectByName.get(upper(r.project)) ?? null;
      const vendorId = vendorByName.get(upper(r.supplier)) ?? null;
      const materialId = materialByKey.get(materialKey(r.material, r.unit)) ?? null;
      const ordered = r3(r.qtyOrdered);
      const received = r3(r.receivedQty);
      const pending = r3(r.pendingQty);
      const full = ordered > 0 && pending <= 0;
      const old = existing.get(r.lineKey);
      const fields = {
        poNo: norm(r.poNo),
        poType: norm(r.poType),
        supplier: norm(r.supplier),
        projectName: norm(r.project),
        material: norm(r.material),
        unit: norm(r.unit),
        poDate: dateOrNull(r.poDate),
        validTill: dateOrNull(r.validTill),
        status: norm(r.status),
        qtyOrdered: ordered,
        receivedQty: received,
        pendingQty: pending,
        projectId,
        materialId,
        vendorId,
      };
      if (!old) {
        // A brand-new line during a live sync that already shows receipts: received since it was raised.
        const liveReceipt = !baseline && received > 0;
        creates.push({
          lineKey: r.lineKey,
          ...fields,
          baselineReceived: baseline ? received : 0,
          firstReceiptAt: liveReceipt ? now : null,
          fullyReceivedAt: liveReceipt && full ? now : null,
          firstSeenAt: now,
          lastSeenAt: now,
        });
        if (liveReceipt) receipts.push({ lineKey: r.lineKey, poNo: fields.poNo, projectId, materialId, vendorId, qty: received, at: now });
        result.newLines++;
        continue;
      }
      const delta = r3(received - old.receivedQty);
      const changed = old.status !== fields.status || old.qtyOrdered !== ordered || delta !== 0 || old.pendingQty !== pending || (old.validTill?.getTime() ?? 0) !== (fields.validTill?.getTime() ?? 0);
      if (!changed) continue;
      const data: Record<string, unknown> = { ...fields, lastSeenAt: now };
      if (delta > 0 && !baseline) {
        receipts.push({ lineKey: r.lineKey, poNo: fields.poNo, projectId, materialId, vendorId, qty: delta, at: now });
        // First receipt: only meaningful when nothing had been received at the baseline.
        if (!old.firstReceiptAt && old.receivedQty <= 0 && old.baselineReceived <= 0) data.firstReceiptAt = now;
      }
      if (full && !old.fullyReceivedAt && !baseline && delta > 0) data.fullyReceivedAt = now;
      await db.highrisePOLine.update({ where: { id: old.id }, data });
      result.changedLines++;
    }
    for (let i = 0; i < creates.length; i += 500) await db.highrisePOLine.createMany({ data: creates.slice(i, i + 500) });

    // ── receipts → stock ──────────────────────────────────────────
    if (receipts.length) {
      await db.highriseReceipt.createMany({ data: receipts });
      for (const rc of receipts) {
        if (!rc.projectId || !rc.materialId) continue;
        const stock = await db.materialProjectStock.upsert({
          where: { projectId_materialId: { projectId: rc.projectId, materialId: rc.materialId } },
          create: { projectId: rc.projectId, materialId: rc.materialId, currentQty: rc.qty },
          update: { currentQty: { increment: rc.qty } },
        });
        await db.stockLedger.create({
          data: { projectId: rc.projectId, materialId: rc.materialId, type: "IN", qty: rc.qty, balanceAfter: stock.currentQty, refType: "HIGHRISE", refId: rc.lineKey, note: `Received against Highrise PO ${rc.poNo}` },
        });
      }
      result.receipts = receipts.length;
    }

    await db.systemSetting.upsert({
      where: { key: "highriseImport" },
      create: { key: "highriseImport", value: { at: now.toISOString(), ...result } as never },
      update: { value: { at: now.toISOString(), ...result } as never },
    });
    return result;
  } finally {
    await releaseLock(db);
  }
}
