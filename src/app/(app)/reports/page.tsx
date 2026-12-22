import { requireUser } from "@/lib/auth";
import { projectScope } from "@/lib/project-context";
import { db, notDeleted } from "@/lib/db";
import { num } from "@/lib/utils";
import { HIGHRISE_CANCELLED } from "@/lib/planning";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { ReportsView, type StatusRow, type EstimateRow } from "./reports-view";

export const metadata = { title: "Reports" };

const PENDING_RFQ = ["DRAFT", "SENT", "PARTIALLY_RESPONDED", "CLOSED", "AWAITING_APPROVAL"];

export default async function ReportsPage({ searchParams }: { searchParams: { months?: string } }) {
  const user = await requireUser();
  const { ids: projectIds, all, label, projects } = await projectScope(user);
  if (!projectIds.length) return <EmptyState title="No project selected" />;
  const months = Number(searchParams.months ?? 12);
  const since = new Date(Date.now() - months * 30 * 86_400_000);
  const projectId = { in: projectIds };
  const pname = new Map(projects.map((p) => [p.id, p.name]));

  const [pos, runs, rfqVendors, history, grns, materials, rfqs, hrLines, estimates, allRates, appItems] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { projectId, status: { notIn: ["CANCELLED", "DRAFT"] }, createdAt: { gte: since } },
      include: { vendor: { select: { name: true } }, project: { select: { code: true } }, items: { include: { material: { include: { category: true } } } } },
    }),
    db.purchaseOrder.findMany({
      where: { projectId, status: { not: "CANCELLED" }, rfqId: { isSet: true }, createdAt: { gte: since } },
      select: { number: true, total: true, vendorId: true, vendor: { select: { name: true } }, rfq: { select: { number: true, comparisonRuns: { where: { isLatest: true }, select: { scores: { select: { landedCost: true, vendorId: true } } } } } } },
    }),
    db.rFQVendor.findMany({ where: { rfq: { projectId, createdAt: { gte: since } } }, include: { vendor: { select: { name: true } }, quotation: { select: { versions: { select: { submittedAt: true }, orderBy: { versionNo: "asc" }, take: 1 } } } } }),
    db.rateHistory.findMany({ where: { projectId, date: { gte: since } }, select: { materialId: true, date: true, rate: true } }),
    db.gRN.findMany({ where: { projectId, receivedAt: { gte: since } }, include: { po: { select: { number: true, promisedDeliveryDate: true, expectedDeliveryDate: true, vendor: { select: { name: true } } } } } }),
    db.material.findMany({ where: { deletedAt: notDeleted }, select: { id: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    db.rFQ.findMany({
      where: { projectId, createdAt: { gte: since } },
      select: { id: true, number: true, projectId: true, status: true, createdAt: true, deadline: true, items: { select: { quantity: true, unit: true, material: { select: { name: true } } } }, vendors: { select: { status: true } }, approvalRequests: { select: { status: true, amount: true }, orderBy: { createdAt: "desc" }, take: 1 } },
      orderBy: { createdAt: "desc" },
    }),
    db.highrisePOLine.findMany({ where: { projectId, OR: [{ poDate: { gte: since } }, { poDate: { isSet: false } }] }, select: { poNo: true, projectId: true, projectName: true, supplier: true, material: true, unit: true, qtyOrdered: true, status: true, poDate: true } }),
    db.materialEstimate.findMany({ where: { projectId }, include: { material: { select: { name: true, unit: true } } } }),
    db.rateHistory.findMany({ where: { projectId }, select: { projectId: true, materialId: true, rate: true, qty: true } }),
    db.pOItem.findMany({ where: { po: { projectId, status: { notIn: ["CANCELLED", "DRAFT"] } } }, select: { materialId: true, quantity: true, po: { select: { projectId: true } } } }),
  ]);

  const sumBy = (key: (p: (typeof pos)[number]) => string) => {
    const m = new Map<string, number>();
    for (const p of pos) m.set(key(p), (m.get(key(p)) ?? 0) + num(p.total));
    return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  };

  const savings = runs
    .map((r) => {
      const scores = r.rfq?.comparisonRuns[0]?.scores ?? [];
      if (scores.length < 2) return null;
      const landed = scores.map((s) => num(s.landedCost));
      const awarded = scores.find((s) => s.vendorId === r.vendorId);
      const awardedLanded = awarded ? num(awarded.landedCost) : num(r.total);
      const average = landed.reduce((a, b) => a + b, 0) / landed.length;
      return {
        po: r.number,
        rfq: r.rfq!.number,
        vendor: r.vendor.name,
        awarded: awardedLanded,
        highest: Math.max(...landed),
        average,
        savingVsHighest: Math.max(...landed) - awardedLanded,
        savingVsAverage: average - awardedLanded,
        savingPct: average > 0 ? ((average - awardedLanded) / average) * 100 : 0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);

  const respMap = new Map<string, { vendor: string; invited: number; responded: number; declined: number; hours: number[] }>();
  for (const rv of rfqVendors) {
    const e = respMap.get(rv.vendorId) ?? { vendor: rv.vendor.name, invited: 0, responded: 0, declined: 0, hours: [] };
    e.invited++;
    if (rv.status === "RESPONDED") e.responded++;
    if (rv.status === "DECLINED") e.declined++;
    const first = rv.quotation?.versions[0]?.submittedAt;
    if (first && rv.sentAt) e.hours.push((first.getTime() - rv.sentAt.getTime()) / 3600_000);
    respMap.set(rv.vendorId, e);
  }

  const delays = grns.map((g) => {
    const promised = g.po.promisedDeliveryDate ?? g.po.expectedDeliveryDate;
    return { grn: g.number, po: g.po.number, vendor: g.po.vendor.name, promised: promised.toISOString(), received: g.receivedAt.toISOString(), daysLate: Math.max(0, Math.ceil((g.receivedAt.getTime() - promised.getTime()) / 86_400_000)) };
  });

  const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const trend: Record<string, { month: string; avg: number }[]> = {};
  const groups = new Map<string, Map<string, number[]>>();
  for (const h of history) {
    const g = groups.get(h.materialId) ?? new Map<string, number[]>();
    const k = monthKey(h.date);
    g.set(k, [...(g.get(k) ?? []), num(h.rate)]);
    groups.set(h.materialId, g);
  }
  for (const [mid, g] of groups) trend[mid] = [...g.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, rs]) => ({ month, avg: Math.round((rs.reduce((a, b) => a + b, 0) / rs.length) * 100) / 100 }));

  const monthly = new Map<string, number>();
  for (const p of pos) monthly.set(monthKey(p.createdAt), (monthly.get(monthKey(p.createdAt)) ?? 0) + num(p.total));

  // ── RFQ / PO approval status: pending RFQs, approved, un-approved ──
  const status: StatusRow[] = [];
  for (const r of rfqs) {
    const it = r.items[0];
    const ap = r.approvalRequests[0];
    const group: StatusRow["group"] | "OTHER" = PENDING_RFQ.includes(r.status) && ap?.status !== "REJECTED" ? (r.status === "AWAITING_APPROVAL" ? "UNAPPROVED" : "PENDING_RFQ") : ["APPROVED", "ORDERED"].includes(r.status) ? "APPROVED" : ap?.status === "REJECTED" ? "UNAPPROVED" : "OTHER";
    if (group === "OTHER") continue;
    status.push({
      key: `rfq:${r.id}`,
      kind: "RFQ",
      number: r.number,
      href: `/rfqs/${r.id}`,
      project: pname.get(r.projectId) ?? "",
      party: `${r.vendors.filter((v) => v.status === "RESPONDED").length}/${r.vendors.length} quoted`,
      material: it?.material.name ?? "",
      qty: it ? `${num(it.quantity)} ${it.unit}` : "",
      date: r.createdAt.toISOString(),
      status: r.status === "AWAITING_APPROVAL" ? "Awaiting approval" : ap?.status === "REJECTED" ? "Approval rejected" : r.status.replace(/_/g, " ").toLowerCase(),
      group,
      ageDays: Math.floor((Date.now() - r.createdAt.getTime()) / 86_400_000),
    });
  }
  const hrPos = new Map<string, (typeof hrLines)[number][]>();
  for (const l of hrLines) if (!HIGHRISE_CANCELLED.includes(l.status.toLowerCase())) hrPos.set(l.poNo, [...(hrPos.get(l.poNo) ?? []), l]);
  for (const [poNo, ls] of hrPos) {
    const st = ls[0].status;
    const group: StatusRow["group"] = st === "UnApproved" ? "UNAPPROVED" : "APPROVED";
    status.push({
      key: `hr:${poNo}`,
      kind: "Highrise PO",
      number: poNo,
      href: null,
      project: pname.get(ls[0].projectId ?? "") ?? ls[0].projectName,
      party: ls[0].supplier,
      material: ls.length > 1 ? `${ls[0].material} +${ls.length - 1} more` : ls[0].material,
      qty: ls.length > 1 ? `${ls.length} lines` : `${ls[0].qtyOrdered} ${ls[0].unit}`,
      date: ls[0].poDate?.toISOString() ?? null,
      status: st,
      group,
      ageDays: ls[0].poDate ? Math.floor((Date.now() - ls[0].poDate.getTime()) / 86_400_000) : null,
    });
  }
  const drafts = await db.purchaseOrder.findMany({ where: { projectId, status: "DRAFT" }, select: { id: true, number: true, projectId: true, createdAt: true, vendor: { select: { name: true } }, items: { select: { description: true, quantity: true, unit: true } } } });
  for (const d of drafts)
    status.push({ key: `po:${d.id}`, kind: "App PO", number: d.number, href: `/purchase-orders/${d.id}`, project: pname.get(d.projectId) ?? "", party: d.vendor.name, material: d.items[0]?.description ?? "", qty: d.items[0] ? `${num(d.items[0].quantity)} ${d.items[0].unit}` : "", date: d.createdAt.toISOString(), status: "Draft — awaiting approval", group: "UNAPPROVED", ageDays: Math.floor((Date.now() - d.createdAt.getTime()) / 86_400_000) });

  // ── Actual vs estimate (estimates imported per project + material) ──
  const key = (p: string, m: string) => `${p}:${m}`;
  const orderedQty = new Map<string, number>();
  const hrAll = estimates.length ? await db.highrisePOLine.findMany({ where: { projectId, materialId: { in: estimates.map((e) => e.materialId) } }, select: { projectId: true, materialId: true, qtyOrdered: true, receivedQty: true, status: true } }) : [];
  for (const l of hrAll) {
    const st = l.status.toLowerCase();
    if (HIGHRISE_CANCELLED.includes(st) || !l.projectId || !l.materialId) continue;
    const k = key(l.projectId, l.materialId);
    orderedQty.set(k, (orderedQty.get(k) ?? 0) + (st === "foreclosed" ? l.receivedQty : l.qtyOrdered));
  }
  for (const i of appItems) orderedQty.set(key(i.po.projectId, i.materialId), (orderedQty.get(key(i.po.projectId, i.materialId)) ?? 0) + num(i.quantity));
  const rateAgg = new Map<string, { v: number; q: number }>();
  for (const r of allRates) {
    const k = key(r.projectId, r.materialId);
    const a = rateAgg.get(k) ?? { v: 0, q: 0 };
    a.v += num(r.rate) * num(r.qty);
    a.q += num(r.qty);
    rateAgg.set(k, a);
  }
  const estimateRows: EstimateRow[] = estimates.map((e) => {
    const k = key(e.projectId, e.materialId);
    const actualQty = orderedQty.get(k) ?? 0;
    const ra = rateAgg.get(k);
    const actualRate = ra && ra.q > 0 ? ra.v / ra.q : null;
    const estQty = e.estimatedQty;
    const estRate = e.estimatedRate;
    return {
      key: k,
      project: pname.get(e.projectId) ?? "",
      material: e.material.name,
      unit: e.material.unit,
      estimatedQty: estQty,
      actualQty,
      qtyVariancePct: estQty ? ((actualQty - estQty) / estQty) * 100 : null,
      estimatedRate: estRate,
      actualRate,
      rateVariancePct: estRate && actualRate ? ((actualRate - estRate) / estRate) * 100 : null,
      estimatedValue: estQty && estRate ? estQty * estRate : null,
      // Saved vs estimate on what has been bought at a known rate
      savedVsEstimate: estRate && actualRate && ra ? (estRate - actualRate) * ra.q : null,
    };
  });

  return (
    <div>
      <PageHeader title="Reports" description={`${label} · last ${months} months. Every table exports to CSV; use Print / PDF for a PDF copy.`} />
      <ReportsView
        showProject={all}
        months={months}
        spendByVendor={sumBy((p) => p.vendor.name)}
        spendByMaterial={sumBy((p) => p.items[0]?.material.name ?? "—")}
        spendByCategory={sumBy((p) => p.items[0]?.material.category.name ?? "—")}
        spendByProject={sumBy((p) => p.project.code)}
        spendByMonth={[...monthly.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, value }))}
        savings={savings}
        response={[...respMap.values()].map((e) => ({ vendor: e.vendor, invited: e.invited, responded: e.responded, declined: e.declined, rate: e.invited ? (e.responded / e.invited) * 100 : 0, avgHours: e.hours.length ? e.hours.reduce((a, b) => a + b, 0) / e.hours.length : null }))}
        delays={delays}
        materials={materials.filter((m) => trend[m.id]?.length)}
        trend={trend}
        status={status}
        estimates={estimateRows}
      />
    </div>
  );
}
