import { db, notDeleted } from "../db";
import { scoreInspection, rollingRating, ratingGrade, quarterOf, previousQuarter, lastQuarters, POINTER_LABELS, type InspectionInput, type Quarter } from "../engine/rating";
import { audit } from "../audit";
import { notifyRoles } from "../notifications";
import { queueEmail } from "../email/service";
import { layout, p, esc, button } from "../email/templates";
import { appUrl } from "../tokens";
import type { SessionUser } from "../auth";

export interface NewInspection extends InspectionInput {
  vendorId: string;
  projectId: string;
  poId?: string | null;
  grnId?: string | null;
  highrisePoNo?: string | null;
  highriseLineKey?: string | null;
  material?: string | null;
  gtnNo?: string | null;
  vehicleNo?: string | null;
  remarks?: string | null;
}

/** Site supervisor's 4-pointer check of one delivery. Updates the vendor's rolling rating. */
export async function recordInspection(user: SessionUser, i: NewInspection) {
  const s = scoreInspection(i);
  const row = await db.vendorInspection.create({
    data: {
      vendorId: i.vendorId,
      projectId: i.projectId,
      poId: i.poId ?? null,
      grnId: i.grnId ?? null,
      highrisePoNo: i.highrisePoNo ?? null,
      highriseLineKey: i.highriseLineKey ?? null,
      material: i.material ?? null,
      gtnNo: i.gtnNo?.trim() || null,
      qualityResult: i.qualityResult,
      pucValid: i.pucValid,
      vehicleFitnessValid: i.vehicleFitnessValid,
      drivingLicenceValid: i.drivingLicenceValid,
      ewayBillValid: i.ewayBillValid,
      fastagValid: i.fastagValid,
      vehicleNo: i.vehicleNo?.trim().toUpperCase() || null,
      expectedDate: i.expectedDate ? new Date(i.expectedDate) : null,
      receivedDate: new Date(i.receivedDate),
      qualityScore: s.qualityScore,
      environmentalScore: s.environmentalScore,
      legalScore: s.legalScore,
      deliveryScore: s.deliveryScore,
      totalScore: s.totalScore,
      stars: s.stars,
      remarks: i.remarks?.trim() || null,
      checkedById: user.id,
      checkedByName: user.name,
    },
  });
  await audit(user, "VendorInspection", row.id, "CREATED", { after: { vendorId: i.vendorId, total: s.totalScore, stars: s.stars }, projectId: i.projectId });
  await refreshVendorRollups(i.vendorId, i.projectId);
  return row;
}

/** Update the vendor's rolling overall rating and the per-project rating (fed back into quotation scoring). */
export async function refreshVendorRollups(vendorId: string, projectId: string) {
  const all = await db.vendorInspection.findMany({ where: { vendorId }, orderBy: { receivedDate: "desc" }, select: { stars: true, projectId: true }, take: 200 });
  const overall = rollingRating(all.map((r) => r.stars));
  const proj = all.filter((r) => r.projectId === projectId);
  const before = await db.vendor.findUnique({ where: { id: vendorId }, select: { overallRating: true } });
  const vendor = await db.vendor.update({ where: { id: vendorId }, data: { overallRating: overall, completedOrders: all.length } });
  await db.projectVendor.updateMany({ where: { vendorId, projectId }, data: { rating: rollingRating(proj.map((r) => r.stars)), ratedOrders: proj.length } });
  const grade = ratingGrade(overall, all.length);
  const wasPoor = before?.overallRating !== null && before?.overallRating !== undefined && before.overallRating < 2.5;
  if (grade.label === "Poor" && !wasPoor && vendor.status === "ACTIVE")
    await notifyRoles(projectId, ["PROCUREMENT_MANAGER"], {
      type: "VENDOR_POOR",
      title: `${vendor.name} rated Poor (${overall?.toFixed(2)}★)`,
      body: "Consider putting this vendor On hold.",
      link: `/vendors/${vendorId}`,
    });
}

/** Share of a vendor's checked deliveries that arrived on time (full delivery score), per vendor. */
export async function vendorOnTimePct(vendorIds: string[]) {
  const rows = await db.vendorInspection.groupBy({ by: ["vendorId", "deliveryScore"], where: { vendorId: { in: vendorIds }, expectedDate: { not: null } }, _count: { _all: true } });
  const map = new Map<string, { on: number; total: number }>();
  for (const r of rows) {
    const m = map.get(r.vendorId) ?? { on: 0, total: 0 };
    m.total += r._count._all;
    if (r.deliveryScore >= 25) m.on += r._count._all;
    map.set(r.vendorId, m);
  }
  return (id: string) => {
    const m = map.get(id);
    return m && m.total ? (m.on / m.total) * 100 : null;
  };
}

export interface VendorQuarterRow {
  vendorId: string;
  vendorName: string;
  city: string;
  inspections: number;
  quality: number;
  environmental: number;
  legal: number;
  delivery: number;
  total: number;
  stars: number;
  prevStars: number | null;
  change: number | null;
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : 0);

async function inspectionsBetween(projectIds: string[] | null, start: Date, end: Date) {
  return db.vendorInspection.findMany({
    where: { receivedDate: { gte: start, lt: end }, ...(projectIds ? { projectId: { in: projectIds } } : {}) },
    select: { vendorId: true, qualityScore: true, environmentalScore: true, legalScore: true, deliveryScore: true, totalScore: true, stars: true, receivedDate: true },
  });
}

/** Per-vendor averages for one quarter, with the previous quarter's stars for the trend. */
export async function quarterlyVendorReport(projectIds: string[] | null, q: Quarter): Promise<VendorQuarterRow[]> {
  const prevQ = previousQuarter(q);
  const [cur, prev] = await Promise.all([inspectionsBetween(projectIds, q.start, q.end), inspectionsBetween(projectIds, prevQ.start, prevQ.end)]);
  const vendorIds = [...new Set(cur.map((r) => r.vendorId))];
  const vendors = new Map((await db.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, name: true, city: true } })).map((v) => [v.id, v]));
  const group = <T extends { vendorId: string }>(xs: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) m.set(x.vendorId, [...(m.get(x.vendorId) ?? []), x]);
    return m;
  };
  const prevBy = group(prev);
  return [...group(cur).entries()]
    .map(([vendorId, xs]) => {
      const stars = avg(xs.map((x) => x.stars));
      const pv = prevBy.get(vendorId);
      const prevStars = pv ? avg(pv.map((x) => x.stars)) : null;
      return {
        vendorId,
        vendorName: vendors.get(vendorId)?.name ?? "—",
        city: vendors.get(vendorId)?.city ?? "",
        inspections: xs.length,
        quality: avg(xs.map((x) => x.qualityScore)),
        environmental: avg(xs.map((x) => x.environmentalScore)),
        legal: avg(xs.map((x) => x.legalScore)),
        delivery: avg(xs.map((x) => x.deliveryScore)),
        total: avg(xs.map((x) => x.totalScore)),
        stars,
        prevStars,
        change: prevStars === null ? null : Math.round((stars - prevStars) * 100) / 100,
      };
    })
    .sort((a, b) => b.total - a.total || b.inspections - a.inspections);
}

/** Average stars per vendor per quarter for the last `n` quarters (oldest first). */
export async function ratingTrend(projectIds: string[] | null, n = 6) {
  const qs = lastQuarters(n);
  const rows = await inspectionsBetween(projectIds, qs[0].start, qs[qs.length - 1].end);
  const series = new Map<string, Map<string, number[]>>();
  for (const r of rows) {
    const k = quarterOf(r.receivedDate).key;
    const m = series.get(r.vendorId) ?? new Map<string, number[]>();
    m.set(k, [...(m.get(k) ?? []), r.stars]);
    series.set(r.vendorId, m);
  }
  const vendors = new Map((await db.vendor.findMany({ where: { id: { in: [...series.keys()] } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));
  return {
    quarters: qs.map((q) => ({ key: q.key, short: q.short, label: q.label })),
    vendors: [...series.entries()]
      .map(([vendorId, m]) => ({
        vendorId,
        vendorName: vendors.get(vendorId) ?? "—",
        points: qs.map((q) => (m.has(q.key) ? avg(m.get(q.key)!) : null)),
        inspections: [...m.values()].reduce((s, xs) => s + xs.length, 0),
      }))
      .sort((a, b) => b.inspections - a.inspections),
    overall: qs.map((q) => {
      const xs = rows.filter((r) => quarterOf(r.receivedDate).key === q.key).map((r) => r.stars);
      return xs.length ? avg(xs) : null;
    }),
  };
}

function reportHtml(q: Quarter, rows: VendorQuarterRow[]) {
  const td = "padding:6px 8px;border:1px solid #E2E8F0;font-size:12px";
  const th = `${td};background:#E6EEF5;color:#112C49;text-align:left`;
  const arrow = (c: number | null) => (c === null ? "new" : c > 0.05 ? `▲ ${c.toFixed(2)}` : c < -0.05 ? `▼ ${Math.abs(c).toFixed(2)}` : "—");
  const color = (c: number | null) => (c === null ? "#64748B" : c > 0.05 ? "#15803D" : c < -0.05 ? "#B91C1C" : "#64748B");
  const avgStars = avg(rows.map((r) => r.stars));
  const body = rows.length
    ? `${p(`${rows.length} vendors were checked by site supervisors in ${q.label}. Average rating ${avgStars.toFixed(2)}★. Each pointer is out of 25.`)}
<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse">
<tr><th style="${th}">Vendor</th><th style="${th}">Checks</th><th style="${th}">${esc(POINTER_LABELS.QUALITY)}</th><th style="${th}">Env.</th><th style="${th}">Legal</th><th style="${th}">Delivery</th><th style="${th}">Total</th><th style="${th}">Stars</th><th style="${th}">vs last qtr</th></tr>
${rows
  .map(
    (r) =>
      `<tr><td style="${td}">${esc(r.vendorName)}</td><td style="${td}">${r.inspections}</td><td style="${td}">${r.quality}</td><td style="${td}">${r.environmental}</td><td style="${td}">${r.legal}</td><td style="${td}">${r.delivery}</td><td style="${td};font-weight:600">${r.total}</td><td style="${td}">${r.stars.toFixed(2)}★</td><td style="${td};color:${color(r.change)}">${arrow(r.change)}</td></tr>`,
  )
  .join("")}
</table>${button(appUrl("/vendor-ratings"), "Open vendor ratings")}`
    : `${p(`No deliveries were checked in ${q.label}.`)}${button(appUrl("/vendor-ratings"), "Open vendor ratings")}`;
  return layout(`Vendor rating report — ${q.label}`, body);
}

/**
 * Email the quarterly vendor rating report (all projects) to every active admin.
 * Idempotent per quarter unless `force` (manual resend from the Vendor ratings page).
 */
export async function sendQuarterlyReport(q: Quarter, opts: { force?: boolean; to?: string[] } = {}) {
  const admins = opts.to ?? (await db.user.findMany({ where: { role: "ADMIN", isActive: true, deletedAt: notDeleted }, select: { email: true } })).map((u) => u.email);
  if (!admins.length) throw new Error("No admin users to send the report to");
  const rows = await quarterlyVendorReport(null, q);
  const log = await queueEmail({
    idempotencyKey: `quarterly-vendor-report:${q.key}${opts.force ? `:${Date.now()}` : ""}`,
    to: admins,
    subject: `Vendor rating report — ${q.label}`,
    html: reportHtml(q, rows),
    relatedType: "VendorReport",
    relatedId: q.key,
  });
  return { status: log.status, to: admins.length, vendors: rows.length };
}

/** Scheduled: in the first days of a new quarter, send the report for the quarter that just ended (once). */
export async function quarterlyReportJob(now = new Date()) {
  const cur = quarterOf(now);
  if (now.getTime() - cur.start.getTime() > 15 * 86_400_000) return null; // only in the first 15 days of a quarter
  const done = await db.emailLog.findUnique({ where: { idempotencyKey: `quarterly-vendor-report:${previousQuarter(cur).key}` }, select: { id: true } });
  if (done) return null;
  return sendQuarterlyReport(previousQuarter(cur));
}
