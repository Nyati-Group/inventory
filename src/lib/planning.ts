// Material planning: stock, pending deliveries, TAT, demand forecast (30/60/90 days) and recommended order qty.
//
// Data sources
//  - Stock: MaterialProjectStock (GRNs, Highrise receipts, manual issues/adjustments).
//  - Pending: open Highrise PO lines (Approve / Freezed) + open purchase orders raised in this app.
//  - Demand: the project-management plan (MaterialPlan, monthly) when there is one; otherwise the recent run-rate
//    (stock issued in the last 90 days, or — when issues aren't recorded — quantity ordered in the last 90 days).
//  - TAT (turn-around time): average days from PO to first receipt, from app GRNs and Highrise receipts observed
//    by the sync. Falls back to the vendors' lead time, then DEFAULT_TAT_DAYS.

import { db } from "./db";
import { num } from "./utils";

export const DEFAULT_TAT_DAYS = 7;
export const SAFETY_DAYS = 3;
export const HORIZONS = [30, 60, 90] as const;
export type Horizon = (typeof HORIZONS)[number];

const DAY = 86_400_000;
export const HIGHRISE_OPEN = ["approve", "freezed"];
/** Not real demand: cancelled lines and "Token" placeholder lines. Foreclosed lines count only what was received. */
export const HIGHRISE_CANCELLED = ["cancelled", "token", "token(cancelpo)"];
const APP_OPEN = ["APPROVED", "SENT", "ACCEPTED", "CHANGE_REQUESTED", "PARTIALLY_DELIVERED"] as const;

export interface TatInfo {
  days: number;
  source: "actual" | "lead-time" | "default";
  samples: number;
}

export interface PlanRow {
  projectId: string;
  materialId: string;
  stock: number;
  reorderLevel: number;
  pendingHighrise: number;
  pendingApp: number;
  pending: number;
  ordered90: number;
  issued90: number;
  dailyDemand: number;
  demandSource: "plan" | "issues" | "orders" | "none";
  forecast: Record<Horizon, number>;
  tat: TatInfo;
  daysOfCover: number | null;
  reorderBy: string | null; // ISO date: order by this day to receive before stock runs out
  recommended: Record<Horizon, number>;
  status: "low" | "soon" | "ok";
}

/** Fraction of [from, to) that falls in each plan month, times the month's qty. */
export function planQtyInWindow(plans: { month: Date; qty: number }[], from: Date, to: Date) {
  let total = 0;
  for (const p of plans) {
    const start = Date.UTC(p.month.getUTCFullYear(), p.month.getUTCMonth(), 1);
    const end = Date.UTC(p.month.getUTCFullYear(), p.month.getUTCMonth() + 1, 1);
    const overlap = Math.max(0, Math.min(end, to.getTime()) - Math.max(start, from.getTime()));
    total += (p.qty * overlap) / (end - start);
  }
  return total;
}

export function recommendQty(forecast: number, safety: number, stock: number, pending: number) {
  return Math.max(0, Math.ceil(forecast + safety - stock - pending));
}

/** Average delivery time per material (and per material+vendor) across all projects. */
export async function tatByMaterial(materialIds?: string[]) {
  const matFilter = materialIds ? { in: materialIds } : undefined;
  const [hr, grns] = await Promise.all([
    db.highrisePOLine.findMany({
      where: { firstReceiptAt: { not: null }, poDate: { not: null }, ...(matFilter ? { materialId: matFilter } : { materialId: { not: null } }) },
      select: { materialId: true, vendorId: true, poDate: true, firstReceiptAt: true },
    }),
    db.gRN.findMany({
      where: matFilter ? { items: { some: { materialId: matFilter } } } : {},
      select: { receivedAt: true, po: { select: { id: true, createdAt: true, vendorId: true } }, items: { select: { materialId: true } } },
      orderBy: { receivedAt: "asc" },
    }),
  ]);
  const samples = new Map<string, number[]>();
  const add = (k: string, d: number) => samples.set(k, [...(samples.get(k) ?? []), d]);
  for (const l of hr) {
    const d = Math.max(0, (l.firstReceiptAt!.getTime() - l.poDate!.getTime()) / DAY);
    add(l.materialId!, d);
    if (l.vendorId) add(`${l.materialId}:${l.vendorId}`, d);
  }
  const firstGrnPerPo = new Set<string>();
  for (const g of grns) {
    if (firstGrnPerPo.has(g.po.id)) continue;
    firstGrnPerPo.add(g.po.id);
    const d = Math.max(0, (g.receivedAt.getTime() - g.po.createdAt.getTime()) / DAY);
    for (const it of g.items) {
      add(it.materialId, d);
      add(`${it.materialId}:${g.po.vendorId}`, d);
    }
  }
  const out = new Map<string, { days: number; samples: number }>();
  for (const [k, xs] of samples) out.set(k, { days: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10, samples: xs.length });
  return out;
}

/** Vendor lead times for the vendors that supply each material (fallback TAT). */
async function leadTimeByMaterial(materialIds?: string[]) {
  const vms = await db.vendorMaterial.findMany({
    where: materialIds ? { materialId: { in: materialIds } } : {},
    select: { materialId: true, vendor: { select: { leadTimeDays: true, highriseName: true } } },
  });
  const m = new Map<string, number[]>();
  // Vendors created from Highrise carry the default lead time (not a real figure) — skip them.
  for (const v of vms) if (!v.vendor.highriseName) m.set(v.materialId, [...(m.get(v.materialId) ?? []), v.vendor.leadTimeDays]);
  return new Map([...m.entries()].map(([k, xs]) => [k, Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10]));
}

export async function planningRows(projectIds: string[], opts: { materialIds?: string[] } = {}): Promise<PlanRow[]> {
  if (!projectIds.length) return [];
  const now = new Date();
  const since = new Date(now.getTime() - 90 * DAY);
  const until = new Date(now.getTime() + 90 * DAY);
  const mat = opts.materialIds ? { materialId: { in: opts.materialIds } } : {};
  const projectId = { in: projectIds };

  const [stocks, hrLines, appItems, issues, plans, tat, lead] = await Promise.all([
    db.materialProjectStock.findMany({ where: { projectId, ...mat }, select: { projectId: true, materialId: true, currentQty: true, reorderLevel: true } }),
    db.highrisePOLine.findMany({
      where: { projectId, ...(opts.materialIds ? { materialId: { in: opts.materialIds } } : { materialId: { not: null } }) },
      select: { projectId: true, materialId: true, status: true, qtyOrdered: true, receivedQty: true, pendingQty: true, poDate: true },
    }),
    db.pOItem.findMany({
      where: { ...mat, po: { projectId, status: { notIn: ["CANCELLED", "DRAFT"] } } },
      select: { materialId: true, quantity: true, acceptedQty: true, po: { select: { projectId: true, status: true, createdAt: true } } },
    }),
    db.stockLedger.groupBy({ by: ["projectId", "materialId"], where: { projectId, ...mat, type: "OUT", createdAt: { gte: since } }, _sum: { qty: true } }),
    db.materialPlan.findMany({ where: { projectId, ...mat, month: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), lt: until } }, select: { projectId: true, materialId: true, month: true, qty: true } }),
    tatByMaterial(opts.materialIds),
    leadTimeByMaterial(opts.materialIds),
  ]);

  const key = (p: string, m: string) => `${p}:${m}`;
  const acc = new Map<string, { pendingHighrise: number; pendingApp: number; ordered90: number }>();
  const get = (k: string) => acc.get(k) ?? (acc.set(k, { pendingHighrise: 0, pendingApp: 0, ordered90: 0 }), acc.get(k)!);
  for (const l of hrLines) {
    if (!l.projectId || !l.materialId) continue;
    const a = get(key(l.projectId, l.materialId));
    const st = l.status.toLowerCase();
    if (HIGHRISE_OPEN.includes(st)) a.pendingHighrise += Math.max(0, l.pendingQty);
    if (!HIGHRISE_CANCELLED.includes(st) && l.poDate && l.poDate >= since) a.ordered90 += st === "foreclosed" ? l.receivedQty : l.qtyOrdered;
  }
  for (const it of appItems) {
    const a = get(key(it.po.projectId, it.materialId));
    if ((APP_OPEN as readonly string[]).includes(it.po.status)) a.pendingApp += Math.max(0, num(it.quantity) - num(it.acceptedQty));
    if (it.po.createdAt >= since) a.ordered90 += num(it.quantity);
  }
  const issued = new Map(issues.map((i) => [key(i.projectId, i.materialId), num(i._sum.qty)]));
  const planBy = new Map<string, { month: Date; qty: number }[]>();
  for (const p of plans) planBy.set(key(p.projectId, p.materialId), [...(planBy.get(key(p.projectId, p.materialId)) ?? []), { month: p.month, qty: p.qty }]);

  const rows: PlanRow[] = [];
  for (const s of stocks) {
    const k = key(s.projectId, s.materialId);
    const a = acc.get(k) ?? { pendingHighrise: 0, pendingApp: 0, ordered90: 0 };
    const issued90 = issued.get(k) ?? 0;
    const plan = planBy.get(k);
    const stock = num(s.currentQty);
    const reorderLevel = num(s.reorderLevel);
    const t = tat.get(s.materialId);
    const tatInfo: TatInfo = t ? { days: t.days, source: "actual", samples: t.samples } : lead.get(s.materialId) ? { days: lead.get(s.materialId)!, source: "lead-time", samples: 0 } : { days: DEFAULT_TAT_DAYS, source: "default", samples: 0 };

    let demandSource: PlanRow["demandSource"] = "none";
    let dailyDemand = 0;
    if (plan?.length) {
      demandSource = "plan";
      dailyDemand = planQtyInWindow(plan, now, new Date(now.getTime() + 30 * DAY)) / 30;
    } else if (issued90 > 0) {
      demandSource = "issues";
      dailyDemand = issued90 / 90;
    } else if (a.ordered90 > 0) {
      demandSource = "orders";
      dailyDemand = a.ordered90 / 90;
    }
    const forecast = Object.fromEntries(
      HORIZONS.map((h) => [h, Math.round((plan?.length ? planQtyInWindow(plan, now, new Date(now.getTime() + h * DAY)) : dailyDemand * h) * 100) / 100]),
    ) as Record<Horizon, number>;
    const pending = a.pendingHighrise + a.pendingApp;
    const safety = Math.max(reorderLevel, dailyDemand * SAFETY_DAYS);
    const recommended = Object.fromEntries(HORIZONS.map((h) => [h, recommendQty(forecast[h], safety, stock, pending)])) as Record<Horizon, number>;
    const daysOfCover = dailyDemand > 0 ? (stock + pending) / dailyDemand : null;
    const reorderBy = daysOfCover !== null ? new Date(now.getTime() + Math.max(0, daysOfCover - tatInfo.days - SAFETY_DAYS) * DAY).toISOString() : null;
    const low = (reorderLevel > 0 && stock <= reorderLevel) || (daysOfCover !== null && stock > 0 && daysOfCover <= tatInfo.days);
    const soon = (reorderLevel > 0 && stock <= reorderLevel * 1.2) || (daysOfCover !== null && stock > 0 && daysOfCover <= tatInfo.days + SAFETY_DAYS);
    rows.push({
      projectId: s.projectId,
      materialId: s.materialId,
      stock,
      reorderLevel,
      pendingHighrise: a.pendingHighrise,
      pendingApp: a.pendingApp,
      pending,
      ordered90: a.ordered90,
      issued90,
      dailyDemand,
      demandSource,
      forecast,
      tat: tatInfo,
      daysOfCover,
      reorderBy,
      recommended,
      status: low ? "low" : soon ? "soon" : "ok",
    });
  }
  return rows;
}

/** Combine per-project rows of one material into a single "all projects" row. */
export function combineRows(rows: PlanRow[]): Omit<PlanRow, "projectId"> & { projects: number } {
  const sum = (f: (r: PlanRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const dailyDemand = sum((r) => r.dailyDemand);
  const stock = sum((r) => r.stock);
  const pending = sum((r) => r.pending);
  const tat = rows[0]?.tat ?? { days: DEFAULT_TAT_DAYS, source: "default" as const, samples: 0 };
  const daysOfCover = dailyDemand > 0 ? (stock + pending) / dailyDemand : null;
  const worst = rows.some((r) => r.status === "low") ? "low" : rows.some((r) => r.status === "soon") ? "soon" : "ok";
  const sources = new Set(rows.map((r) => r.demandSource).filter((s) => s !== "none"));
  return {
    materialId: rows[0]?.materialId ?? "",
    projects: rows.length,
    stock,
    reorderLevel: sum((r) => r.reorderLevel),
    pendingHighrise: sum((r) => r.pendingHighrise),
    pendingApp: sum((r) => r.pendingApp),
    pending,
    ordered90: sum((r) => r.ordered90),
    issued90: sum((r) => r.issued90),
    dailyDemand,
    demandSource: sources.has("plan") ? "plan" : sources.has("issues") ? "issues" : sources.has("orders") ? "orders" : "none",
    forecast: Object.fromEntries(HORIZONS.map((h) => [h, sum((r) => r.forecast[h])])) as Record<Horizon, number>,
    tat,
    daysOfCover,
    reorderBy: rows.map((r) => r.reorderBy).filter(Boolean).sort()[0] ?? null,
    recommended: Object.fromEntries(HORIZONS.map((h) => [h, sum((r) => r.recommended[h])])) as Record<Horizon, number>,
    status: worst,
  };
}
