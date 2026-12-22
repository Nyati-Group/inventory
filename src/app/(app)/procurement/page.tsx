import { requireUser, can } from "@/lib/auth";
import { projectScope } from "@/lib/project-context";
import { db, notDeleted } from "@/lib/db";
import { num, inrCompact } from "@/lib/utils";
import { projectDashboard } from "@/lib/services/dashboard";
import { planningRows, combineRows } from "@/lib/planning";
import { highriseImportState } from "@/lib/highrise/service";
import { Kpi, EmptyState } from "@/components/ui/misc";
import { ProcurementTable, type MaterialRow } from "./procurement-table";

export const metadata = { title: "Planning" };

export default async function PlanningPage({ searchParams }: { searchParams: { lowStock?: string } }) {
  const user = await requireUser();
  const scope = await projectScope(user);
  if (!scope.ids.length) return <EmptyState title="No project selected" description="Create a project from the project selector to get started." />;
  const { project, all, ids, projects } = scope;

  const [stocks, categories, openRfqItems, requests, dash, plan, hrState, estimates] = await Promise.all([
    db.materialProjectStock.findMany({
      where: { projectId: { in: ids }, material: { deletedAt: notDeleted } },
      select: { projectId: true, materialId: true, lastRate: true, lastRateAt: true, material: { select: { name: true, code: true, spec: true, unit: true, categoryId: true, category: { select: { name: true } } } } },
    }),
    db.materialCategory.findMany({ orderBy: { name: "asc" } }),
    db.rFQItem.findMany({
      where: { rfq: { projectId: { in: ids }, status: { in: ["SENT", "PARTIALLY_RESPONDED", "CLOSED", "AWAITING_APPROVAL", "APPROVED"] } } },
      select: { materialId: true, rfqId: true, rfq: { select: { number: true, projectId: true } } },
    }),
    db.materialRequest.findMany({ where: { projectId: { in: ids }, status: "OPEN" }, select: { id: true, projectId: true, materialId: true, qty: true, source: true } }),
    projectDashboard(ids),
    planningRows(ids),
    highriseImportState(),
    db.materialEstimate.findMany({ where: { projectId: { in: ids } }, select: { projectId: true, materialId: true, estimatedQty: true, estimatedRate: true } }),
  ]);

  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const planBy = new Map(plan.map((r) => [`${r.projectId}:${r.materialId}`, r]));
  const estBy = new Map(estimates.map((e) => [`${e.projectId}:${e.materialId}`, e]));
  const byMaterial = new Map<string, typeof stocks>();
  for (const s of stocks) byMaterial.set(s.materialId, [...(byMaterial.get(s.materialId) ?? []), s]);

  const rows: MaterialRow[] = [...byMaterial.entries()]
    .map(([materialId, list]) => {
      const m = list[0].material;
      const prs = list.map((s) => planBy.get(`${s.projectId}:${materialId}`)).filter((x): x is NonNullable<typeof x> => !!x);
      const c = combineRows(prs);
      const latest = [...list].filter((s) => s.lastRate).sort((a, b) => (b.lastRateAt?.getTime() ?? 0) - (a.lastRateAt?.getTime() ?? 0))[0];
      const openRfq = openRfqItems.find((r) => r.materialId === materialId);
      const req = requests.find((r) => r.materialId === materialId);
      const est = list.map((s) => estBy.get(`${s.projectId}:${materialId}`)).filter(Boolean);
      return {
        sr: 0,
        materialId,
        name: m.name,
        code: m.code,
        spec: m.spec,
        category: m.category.name,
        categoryId: m.categoryId,
        unit: m.unit,
        currentQty: c.stock,
        reorderLevel: c.reorderLevel,
        pending: c.pending,
        pendingHighrise: c.pendingHighrise,
        ordered90: c.ordered90,
        forecast: c.forecast,
        recommended: c.recommended,
        demandSource: c.demandSource,
        tat: c.tat,
        daysOfCover: c.daysOfCover,
        reorderBy: c.reorderBy,
        estimatedQty: est.length ? est.reduce((s, e) => s + num(e!.estimatedQty), 0) : null,
        estimatedRate: est.find((e) => e!.estimatedRate)?.estimatedRate ?? null,
        rate: latest?.lastRate ? num(latest.lastRate) : null,
        rateAt: latest?.lastRateAt?.toISOString() ?? null,
        status: c.status,
        openRfq: openRfq ? { id: openRfq.rfqId, number: openRfq.rfq.number } : null,
        request: req ? { id: req.id, qty: num(req.qty), source: req.source, projectId: req.projectId } : null,
        perProject: prs.map((r) => ({
          projectId: r.projectId,
          projectName: projectName.get(r.projectId) ?? "",
          stock: r.stock,
          pending: r.pending,
          forecast: r.forecast,
          recommended: r.recommended,
          daysOfCover: r.daysOfCover,
          status: r.status,
        })),
      } satisfies MaterialRow;
    })
    // Materials with activity first (stock, pending or recent orders), then alphabetical.
    .sort((a, b) => Number(b.currentQty > 0 || b.pending > 0 || b.ordered90 > 0) - Number(a.currentQty > 0 || a.pending > 0 || a.ordered90 > 0) || a.name.localeCompare(b.name))
    .map((r, i) => ({ ...r, sr: i + 1 }));
  const low = rows.filter((r) => r.status === "low").length;
  const full = all ? await db.project.findMany({ where: { id: { in: ids } }, include: { settings: true }, orderBy: { name: "asc" } }) : [];
  const lite = (p: NonNullable<typeof project>) => ({ id: p.id, name: p.name, city: p.city, siteAddress: p.siteAddress, defaultDeadlineHours: p.settings?.defaultDeadlineHours ?? 48 });
  const scopeProject = lite(project ?? full[0]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Kpi label="Spend this month" value={inrCompact(dash.spendThisMonth)} sub="POs raised in this app" />
        <Kpi label="Pending delivery" value={dash.highrisePendingLines} sub="Open Highrise PO lines" />
        <Kpi label="Open RFQs" value={dash.openRfqs} />
        <Kpi label="Pending approvals" value={dash.pendingApprovals} tone={dash.pendingApprovals ? "warning" : undefined} />
        <Kpi label="Deliveries due (7 days)" value={dash.dueDeliveries} />
        <Kpi label="Late deliveries" value={dash.lateDeliveries} tone={dash.lateDeliveries ? "danger" : undefined} />
        <Kpi label="Reorder now" value={low} tone={low ? "danger" : undefined} sub="Low stock or cover ≤ TAT" />
      </div>
      <ProcurementTable
        rows={rows}
        categories={categories.map((c) => ({ id: c.id, name: c.name }))}
        project={scopeProject}
        allProjects={all ? full.map(lite) : null}
        summary={{ total: rows.length, low, openRfqs: dash.openRfqs, awaitingApproval: dash.pendingApprovals }}
        highriseAt={hrState.at}
        canRfq={can(user, "manageRfq")}
        canStock={can(user, "manageStock")}
        canPlan={can(user, "manageProject")}
        initialLowOnly={searchParams.lowStock === "1"}
      />
    </div>
  );
}
