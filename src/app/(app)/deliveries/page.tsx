import { requireUser, can } from "@/lib/auth";
import { projectScope } from "@/lib/project-context";
import { db } from "@/lib/db";
import { num } from "@/lib/utils";
import { HIGHRISE_CANCELLED } from "@/lib/planning";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { DeliveriesView, type Compare } from "./deliveries-view";

export const metadata = { title: "Deliveries & GRN" };

export default async function DeliveriesPage() {
  const user = await requireUser();
  const { ids, all, label, projects } = await projectScope(user);
  if (!ids.length) return <EmptyState title="No project selected" />;
  const projectId = { in: ids };
  const [incoming, grns, returns, hrLines, appPos, inspections] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { projectId, status: { in: ["APPROVED", "SENT", "ACCEPTED", "CHANGE_REQUESTED", "PARTIALLY_DELIVERED"] } },
      include: { vendor: { select: { name: true } }, items: true, deliveryUpdates: { orderBy: { createdAt: "desc" }, take: 1 } },
      orderBy: { expectedDeliveryDate: "asc" },
    }),
    db.gRN.findMany({ where: { projectId }, include: { po: { include: { vendor: { select: { name: true } } } }, items: { include: { material: true } }, qualityCheck: true }, orderBy: { receivedAt: "desc" } }),
    db.returnRequest.findMany({ where: { po: { projectId } }, include: { material: true, vendor: { select: { name: true } }, po: { select: { number: true, id: true } } }, orderBy: { createdAt: "desc" } }),
    db.highrisePOLine.findMany({ where: { projectId }, orderBy: { poDate: "desc" } }),
    db.purchaseOrder.findMany({
      where: { projectId, status: { notIn: ["DRAFT", "CANCELLED"] } },
      select: { id: true, number: true, projectId: true, status: true, createdAt: true, expectedDeliveryDate: true, promisedDeliveryDate: true, vendor: { select: { name: true } }, items: { select: { id: true, description: true, unit: true, quantity: true, receivedQty: true, acceptedQty: true } } },
    }),
    db.vendorInspection.findMany({ where: { projectId }, select: { highriseLineKey: true, poId: true, stars: true, receivedDate: true }, orderBy: { receivedDate: "desc" } }),
  ]);
  const pname = new Map(projects.map((p) => [p.id, p.name]));
  const starsByLine = new Map<string, number>();
  const starsByPo = new Map<string, number>();
  for (const i of inspections) {
    if (i.highriseLineKey && !starsByLine.has(i.highriseLineKey)) starsByLine.set(i.highriseLineKey, i.stars);
    if (i.poId && !starsByPo.has(i.poId)) starsByPo.set(i.poId, i.stars);
  }
  const now = new Date();

  const compare: Compare[] = [
    ...hrLines
      .filter((l) => !HIGHRISE_CANCELLED.includes(l.status.toLowerCase()))
      .map((l) => {
        const done = ["completed", "foreclosed"].includes(l.status.toLowerCase()) || l.pendingQty <= 0;
        return {
          key: `hr:${l.lineKey}`,
          source: "HIGHRISE" as const,
          poNo: l.poNo,
          poId: null,
          lineKey: l.lineKey,
          project: pname.get(l.projectId ?? "") ?? l.projectName,
          vendor: l.supplier,
          material: l.material,
          unit: l.unit,
          poDate: l.poDate?.toISOString() ?? null,
          expected: l.validTill?.toISOString() ?? null,
          ordered: l.qtyOrdered,
          delivered: l.receivedQty,
          pending: Math.max(0, l.pendingQty),
          status: l.status,
          done,
          overdue: !done && !!l.validTill && l.validTill < now,
          firstReceiptAt: l.firstReceiptAt?.toISOString() ?? null,
          stars: starsByLine.get(l.lineKey) ?? null,
          canInspect: !!l.projectId && !!l.vendorId && l.receivedQty > 0,
        };
      }),
    ...appPos.flatMap((p) =>
      p.items.map((i) => {
        const done = ["DELIVERED", "CLOSED"].includes(p.status) || num(i.acceptedQty) >= num(i.quantity);
        const expected = p.promisedDeliveryDate ?? p.expectedDeliveryDate;
        return {
          key: `app:${i.id}`,
          source: "APP" as const,
          poNo: p.number,
          poId: p.id,
          lineKey: null,
          project: pname.get(p.projectId) ?? "",
          vendor: p.vendor.name,
          material: i.description,
          unit: i.unit,
          poDate: p.createdAt.toISOString(),
          expected: expected.toISOString(),
          ordered: num(i.quantity),
          delivered: num(i.acceptedQty),
          pending: Math.max(0, num(i.quantity) - num(i.acceptedQty)),
          status: p.status,
          done,
          overdue: !done && expected < now,
          firstReceiptAt: null,
          stars: starsByPo.get(p.id) ?? null,
          canInspect: false, // app POs are checked in the GRN dialog
        };
      }),
    ),
  ];

  return (
    <div>
      <PageHeader title="Deliveries & GRN" description={`${label}: quantity to be delivered vs actually delivered (Highrise + this app), goods receipt, supervisor checks and returns.`} />
      <DeliveriesView
        showProject={all}
        canReceive={can(user, "receiveGoods")}
        canInspect={can(user, "inspect")}
        compare={compare}
        incoming={incoming.map((p) => {
          const promised = p.promisedDeliveryDate ?? p.expectedDeliveryDate;
          const last = p.deliveryUpdates[0];
          return {
            po: {
              id: p.id,
              number: p.number,
              vendor: p.vendor.name,
              freight: num(p.freight) + num(p.otherCharges),
              expectedDate: promised.toISOString(),
              items: p.items.map((i) => ({ id: i.id, description: i.description, unit: i.unit, quantity: num(i.quantity), acceptedQty: num(i.acceptedQty), receivedQty: num(i.receivedQty), unitRate: num(i.unitRate), gstPercent: num(i.gstPercent) })),
            },
            project: pname.get(p.projectId) ?? "",
            status: p.status,
            promised: promised.toISOString(),
            eta: last?.eta?.toISOString() ?? null,
            lastUpdate: last ? `${last.status.replace("_", " ").toLowerCase()}${last.vehicleNo ? ` · ${last.vehicleNo}` : ""}` : null,
            late: promised < now,
          };
        })}
        grns={grns.map((g) => ({
          id: g.id,
          number: g.number,
          poId: g.poId,
          poNumber: g.po.number,
          project: pname.get(g.projectId) ?? "",
          vendor: g.po.vendor.name,
          material: g.items[0]?.material.name ?? "",
          unit: g.items[0]?.material.unit ?? "",
          delivered: g.items.reduce((s, i) => s + num(i.deliveredQty), 0),
          accepted: g.items.reduce((s, i) => s + num(i.acceptedQty), 0),
          rejected: g.items.reduce((s, i) => s + num(i.rejectedQty), 0),
          qcOk: !!g.qualityCheck && g.qualityCheck.specMatch && g.qualityCheck.noDamage,
          receivedAt: g.receivedAt.toISOString(),
        }))}
        returns={returns.map((r) => ({ id: r.id, poId: r.po.id, poNumber: r.po.number, vendor: r.vendor.name, material: r.material.name, qty: num(r.qty), unit: r.material.unit, reason: r.reason, status: r.status, createdAt: r.createdAt.toISOString() }))}
      />
    </div>
  );
}
