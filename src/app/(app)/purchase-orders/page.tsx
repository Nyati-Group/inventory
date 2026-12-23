import { requireUser, can } from "@/lib/auth";
import { projectScope } from "@/lib/project-context";
import { db } from "@/lib/db";
import { num } from "@/lib/utils";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { PoList } from "./po-list";
import { NewPoButton } from "./new-po-dialog";
import HighrisePurchaseOrders from "@/components/highrise/HighrisePurchaseOrders";
import { highriseEnabled } from "@/lib/highrise/service";

export const metadata = { title: "Purchase Orders" };

export default async function PurchaseOrdersPage() {
  const user = await requireUser();
  const { project, projects, ids, all, label } = await projectScope(user);
  if (!ids.length) return <EmptyState title="No project selected" />;
  const pos = await db.purchaseOrder.findMany({
    where: { projectId: { in: ids } },
    include: { vendor: { select: { name: true } }, project: { select: { name: true } }, items: { include: { material: { select: { name: true } } } }, rfq: { select: { number: true } } },
    orderBy: { createdAt: "desc" },
  });
  const rows = pos.map((p) => ({
    id: p.id,
    number: p.number,
    vendor: p.vendor.name,
    project: p.project.name,
    material: p.items[0]?.material.name ?? "",
    quantity: num(p.items[0]?.quantity),
    received: num(p.items[0]?.acceptedQty),
    unit: p.items[0]?.unit ?? "",
    total: num(p.total),
    status: p.status,
    expected: (p.promisedDeliveryDate ?? p.expectedDeliveryDate).toISOString(),
    late: !["DELIVERED", "CLOSED", "CANCELLED"].includes(p.status) && (p.promisedDeliveryDate ?? p.expectedDeliveryDate) < new Date(),
    rfq: p.rfq?.number ?? (p.source === "MANUAL" ? "Direct PO" : null),
    createdAt: p.createdAt.toISOString(),
  }));
  const drafts = rows.filter((r) => r.status === "DRAFT").length;
  // Integration off: the Highrise table still shows lines stored earlier (or none → hidden).
  const highrise = (await highriseEnabled()) || (await db.highrisePOLine.count()) > 0;
  return (
    <div>
      <PageHeader
        title="Purchase Orders"
        description={highrise ? `${label}: live from Highrise ERP, plus POs raised in this app.` : `${label}: POs raised in this app.`}
        actions={can(user, "createPo") && <NewPoButton projects={projects.map((p) => ({ id: p.id, name: p.name }))} defaultProjectId={project?.id ?? null} />}
      />
      {highrise && <HighrisePurchaseOrders defaultProject={all ? undefined : project?.name} />}
      <div className={highrise ? "mt-8" : undefined}>
        <h2 className="mb-1 text-base font-semibold text-ink">Created in this app{drafts ? ` · ${drafts} awaiting approval` : ""}</h2>
        <p className="mb-3 text-sm text-muted">From approved quotations or raised directly with New PO. Draft → Approved → Sent → Accepted → Delivered → Closed.</p>
        <PoList rows={rows} showProject={all} />
      </div>
    </div>
  );
}
