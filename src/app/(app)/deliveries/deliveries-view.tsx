"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { PackageCheck, ShieldCheck } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge, Kpi, Stars, StatusBadge } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Select, Field, Input } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { GrnDialog, type PoForForms } from "@/components/order-forms";
import { SupervisorChecklist, emptyInspection, type InspectionValue } from "@/components/inspection-form";
import { resolveReturn } from "@/server/actions/orders";
import { inspectHighriseDelivery } from "@/server/actions/ratings";
import { cn, fmtDate, fmtDateTime, qty } from "@/lib/utils";

export type Compare = {
  key: string;
  source: "HIGHRISE" | "APP";
  poNo: string;
  poId: string | null;
  lineKey: string | null;
  project: string;
  vendor: string;
  material: string;
  unit: string;
  poDate: string | null;
  expected: string | null;
  ordered: number;
  delivered: number;
  pending: number;
  status: string;
  done: boolean;
  overdue: boolean;
  firstReceiptAt: string | null;
  stars: number | null;
  canInspect: boolean;
};
type Incoming = { po: PoForForms; project: string; status: string; promised: string; eta: string | null; lastUpdate: string | null; late: boolean };
type Grn = { id: string; number: string; poId: string; poNumber: string; project: string; vendor: string; material: string; unit: string; delivered: number; accepted: number; rejected: number; qcOk: boolean; receivedAt: string };
type Ret = { id: string; poId: string; poNumber: string; vendor: string; material: string; qty: number; unit: string; reason: string; status: string; createdAt: string };
type ByMaterial = { key: string; material: string; unit: string; lines: number; ordered: number; delivered: number; pending: number; overdue: number };

const pctOf = (d: number, o: number) => (o > 0 ? Math.min(100, (d / o) * 100) : 0);

function Progress({ delivered, ordered, overdue }: { delivered: number; ordered: number; overdue?: boolean }) {
  const p = pctOf(delivered, ordered);
  return (
    <div className="min-w-[120px]">
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <div className={cn("h-full rounded-full", p >= 99.9 ? "bg-success" : overdue ? "bg-danger" : "bg-brand-600")} style={{ width: `${p}%` }} />
      </div>
      <div className="mt-0.5 text-xs tabular-nums text-muted">{Math.round(p)}% delivered</div>
    </div>
  );
}

export function DeliveriesView({
  compare,
  incoming,
  grns,
  returns,
  canReceive,
  canInspect,
  showProject,
}: {
  compare: Compare[];
  incoming: Incoming[];
  grns: Grn[];
  returns: Ret[];
  canReceive: boolean;
  canInspect: boolean;
  showProject: boolean;
}) {
  const router = useRouter();
  const [grnPo, setGrnPo] = React.useState<PoForForms | null>(null);
  const [inspectRow, setInspectRow] = React.useState<Compare | null>(null);
  const [pending, start] = React.useTransition();
  const [view, setView] = React.useState<"lines" | "material">("lines");
  const [filter, setFilter] = React.useState<"open" | "overdue" | "done" | "all">("open");
  const [source, setSource] = React.useState<"" | "HIGHRISE" | "APP">("");

  const rows = compare.filter(
    (r) => (!source || r.source === source) && (filter === "all" || (filter === "open" && !r.done) || (filter === "overdue" && r.overdue) || (filter === "done" && r.done)),
  );
  const byMaterial: ByMaterial[] = React.useMemo(() => {
    const m = new Map<string, ByMaterial>();
    for (const r of rows) {
      const k = `${r.material.toLowerCase()}|${r.unit.toLowerCase()}`;
      const x = m.get(k) ?? { key: k, material: r.material, unit: r.unit, lines: 0, ordered: 0, delivered: 0, pending: 0, overdue: 0 };
      x.lines++;
      x.ordered += r.ordered;
      x.delivered += r.delivered;
      x.pending += r.pending;
      x.overdue += r.overdue ? 1 : 0;
      m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.pending - a.pending);
  }, [rows]);

  const open = compare.filter((r) => !r.done);
  const kpi = {
    lines: compare.length,
    full: compare.filter((r) => r.done).length,
    partial: open.filter((r) => r.delivered > 0).length,
    notStarted: open.filter((r) => r.delivered <= 0).length,
    overdue: compare.filter((r) => r.overdue).length,
  };

  const cmpCols: ColumnDef<Compare, unknown>[] = [
    {
      accessorKey: "poNo",
      header: "PO",
      cell: ({ row: { original: r } }) => (
        <div className="whitespace-nowrap">
          {r.poId ? <Link href={`/purchase-orders/${r.poId}`} className="link">{r.poNo}</Link> : <span className="font-medium text-brand-800">{r.poNo}</span>}
          <div className="text-xs text-muted">{r.source === "HIGHRISE" ? "Highrise" : "This app"}{r.poDate ? ` · ${fmtDate(r.poDate)}` : ""}</div>
        </div>
      ),
    },
    ...(showProject ? [{ accessorKey: "project", header: "Project" } as ColumnDef<Compare, unknown>] : []),
    { accessorKey: "vendor", header: "Vendor", cell: ({ getValue }) => <div className="max-w-[200px] truncate" title={getValue() as string}>{getValue() as string}</div> },
    { accessorKey: "material", header: "Material", cell: ({ getValue }) => <div className="max-w-[240px]">{getValue() as string}</div> },
    { accessorKey: "ordered", header: "To be delivered", cell: ({ row: { original: r } }) => <span className="tabular-nums">{qty(r.ordered, r.unit)}</span> },
    { accessorKey: "delivered", header: "Actually delivered", cell: ({ row: { original: r } }) => <span className="font-medium tabular-nums">{qty(r.delivered, r.unit)}</span> },
    { accessorKey: "pending", header: "Short by", cell: ({ row: { original: r } }) => (r.pending > 0 ? <span className={cn("tabular-nums", r.overdue && "font-semibold text-danger")}>{qty(r.pending, r.unit)}</span> : <span className="text-success">—</span>) },
    { id: "progress", header: "Delivered %", accessorFn: (r) => pctOf(r.delivered, r.ordered), cell: ({ row: { original: r } }) => <Progress delivered={r.delivered} ordered={r.ordered} overdue={r.overdue} /> },
    {
      accessorKey: "expected",
      header: "Expected by",
      cell: ({ row: { original: r } }) => (r.expected ? <span className={cn("whitespace-nowrap", r.overdue && "font-semibold text-danger")}>{fmtDate(r.expected)}{r.overdue && <Badge tone="danger" className="ml-1">Overdue</Badge>}</span> : "—"),
    },
    { accessorKey: "status", header: "Status", cell: ({ row: { original: r } }) => (r.source === "APP" ? <StatusBadge status={r.status} /> : <Badge tone={r.done ? "success" : r.status === "UnApproved" ? "warning" : "brand"}>{r.status}</Badge>) },
    {
      id: "rating",
      header: "Supervisor check",
      accessorFn: (r) => r.stars ?? -1,
      cell: ({ row: { original: r } }) =>
        r.stars !== null ? (
          <Stars value={r.stars} />
        ) : canInspect && r.canInspect ? (
          <Button size="sm" variant="secondary" onClick={() => setInspectRow(r)}><ShieldCheck className="h-4 w-4" /> Check</Button>
        ) : (
          <span className="text-xs text-muted">{r.source === "APP" ? "at GRN" : r.delivered > 0 ? "—" : "after delivery"}</span>
        ),
    },
  ];
  const matCols: ColumnDef<ByMaterial, unknown>[] = [
    { accessorKey: "material", header: "Material" },
    { accessorKey: "lines", header: "PO lines" },
    { accessorKey: "ordered", header: "To be delivered", cell: ({ row: { original: r } }) => qty(r.ordered, r.unit) },
    { accessorKey: "delivered", header: "Actually delivered", cell: ({ row: { original: r } }) => <strong className="tabular-nums">{qty(r.delivered, r.unit)}</strong> },
    { accessorKey: "pending", header: "Short by", cell: ({ row: { original: r } }) => (r.pending > 0 ? qty(r.pending, r.unit) : "—") },
    { id: "progress", header: "Delivered %", accessorFn: (r) => pctOf(r.delivered, r.ordered), cell: ({ row: { original: r } }) => <Progress delivered={r.delivered} ordered={r.ordered} overdue={r.overdue > 0} /> },
    { accessorKey: "overdue", header: "Overdue lines", cell: ({ getValue }) => ((getValue() as number) ? <Badge tone="danger">{getValue() as number}</Badge> : "—") },
  ];

  const inCols: ColumnDef<Incoming, unknown>[] = [
    { id: "po", header: "PO", accessorFn: (r) => r.po.number, cell: ({ row: { original: r } }) => <Link href={`/purchase-orders/${r.po.id}`} className="link">{r.po.number}</Link> },
    ...(showProject ? [{ accessorKey: "project", header: "Project" } as ColumnDef<Incoming, unknown>] : []),
    { id: "vendor", header: "Vendor", accessorFn: (r) => r.po.vendor },
    { id: "material", header: "Material", accessorFn: (r) => r.po.items[0]?.description, cell: ({ row: { original: r } }) => <div className="max-w-xs">{r.po.items[0]?.description}<div className="text-xs text-muted">{qty(r.po.items[0]?.acceptedQty, r.po.items[0]?.unit)} of {qty(r.po.items[0]?.quantity, r.po.items[0]?.unit)} received</div></div> },
    { accessorKey: "status", header: "PO status", cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: "promised", header: "Expected", cell: ({ row: { original: r } }) => <span className={r.late ? "font-semibold text-danger" : ""}>{fmtDate(r.promised)}{r.late && <Badge tone="danger" className="ml-1">Late</Badge>}</span> },
    { accessorKey: "eta", header: "Vendor ETA", cell: ({ row: { original: r } }) => <div>{r.eta ? fmtDateTime(r.eta) : "—"}<div className="text-xs text-muted">{r.lastUpdate}</div></div> },
    { id: "act", header: "", enableSorting: false, cell: ({ row: { original: r } }) => canReceive && <Button size="sm" onClick={() => setGrnPo(r.po)}><PackageCheck className="h-4 w-4" /> Record GRN</Button> },
  ];
  const grnCols: ColumnDef<Grn, unknown>[] = [
    { accessorKey: "number", header: "GRN", cell: ({ row: { original: g } }) => <Link href={`/purchase-orders/${g.poId}`} className="link">{g.number}</Link> },
    { accessorKey: "receivedAt", header: "Received", cell: ({ getValue }) => fmtDateTime(getValue() as string) },
    { accessorKey: "poNumber", header: "PO" },
    ...(showProject ? [{ accessorKey: "project", header: "Project" } as ColumnDef<Grn, unknown>] : []),
    { accessorKey: "vendor", header: "Vendor" },
    { accessorKey: "material", header: "Material" },
    { accessorKey: "delivered", header: "Delivered", cell: ({ row: { original: g } }) => qty(g.delivered, g.unit) },
    { accessorKey: "accepted", header: "Accepted", cell: ({ row: { original: g } }) => qty(g.accepted, g.unit) },
    { accessorKey: "rejected", header: "Rejected", cell: ({ row: { original: g } }) => (g.rejected ? <span className="text-danger">{qty(g.rejected, g.unit)}</span> : "—") },
    { accessorKey: "qcOk", header: "Inspection", cell: ({ getValue }) => <Badge tone={getValue() ? "success" : "warning"}>{getValue() ? "Passed" : "Issues"}</Badge> },
  ];
  const retCols: ColumnDef<Ret, unknown>[] = [
    { accessorKey: "poNumber", header: "PO", cell: ({ row: { original: r } }) => <Link href={`/purchase-orders/${r.poId}`} className="link">{r.poNumber}</Link> },
    { accessorKey: "vendor", header: "Vendor" },
    { accessorKey: "material", header: "Material", cell: ({ row: { original: r } }) => `${qty(r.qty, r.unit)} ${r.material}` },
    { accessorKey: "reason", header: "Reason" },
    { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: "createdAt", header: "Raised", cell: ({ getValue }) => fmtDate(getValue() as string) },
    {
      id: "act",
      header: "",
      cell: ({ row: { original: r } }) =>
        canReceive && r.status === "OPEN" && (
          <div className="flex gap-1">
            <Button size="sm" variant="secondary" loading={pending} onClick={() => start(async () => { const x = await resolveReturn(r.id, "REPLACED"); x.ok ? toast.success("Marked replaced") : toast.error(x.error); router.refresh(); })}>Replaced</Button>
            <Button size="sm" variant="ghost" loading={pending} onClick={() => start(async () => { const x = await resolveReturn(r.id, "CREDITED"); x.ok ? toast.success("Marked credited") : toast.error(x.error); router.refresh(); })}>Credit note</Button>
          </div>
        ),
    },
  ];

  return (
    <>
      <Tabs defaultValue="compare">
        <TabsList>
          <TabsTrigger value="compare">Ordered vs delivered ({open.length} open)</TabsTrigger>
          <TabsTrigger value="incoming">Expected (app POs) ({incoming.length})</TabsTrigger>
          <TabsTrigger value="grns">GRN register ({grns.length})</TabsTrigger>
          <TabsTrigger value="returns">Returns ({returns.filter((r) => r.status === "OPEN").length} open)</TabsTrigger>
        </TabsList>
        <TabsContent value="compare">
          <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-5">
            <Kpi label="PO lines" value={kpi.lines} sub="Highrise + this app" />
            <Kpi label="Fully delivered" value={kpi.full} tone="success" sub={kpi.lines ? `${Math.round((kpi.full / kpi.lines) * 100)}% of lines` : undefined} />
            <Kpi label="Partly delivered" value={kpi.partial} />
            <Kpi label="Not delivered yet" value={kpi.notStarted} />
            <Kpi label="Overdue" value={kpi.overdue} tone={kpi.overdue ? "danger" : undefined} sub="Past expected / PO valid-till date" />
          </div>
          {view === "lines" ? (
            <DataTable
              key="lines"
              data={rows}
              columns={cmpCols}
              searchPlaceholder="Search PO, vendor, material…"
              csvName="ordered-vs-delivered"
              csvRow={(r) => ({ Source: r.source === "HIGHRISE" ? "Highrise" : "App", PO: r.poNo, Project: r.project, Vendor: r.vendor, Material: r.material, Unit: r.unit, "PO date": r.poDate ? fmtDate(r.poDate) : "", "Expected by": r.expected ? fmtDate(r.expected) : "", "To be delivered": r.ordered, "Actually delivered": r.delivered, "Short by": r.pending, "Delivered %": Math.round(pctOf(r.delivered, r.ordered)), Status: r.status, Overdue: r.overdue ? "Yes" : "" })}
              rowClassName={(r) => (r.overdue ? "bg-red-50/60" : undefined)}
              emptyTitle="Nothing here"
              emptyDescription="Change the filter to see other lines."
              pageSize={25}
              filters={<CompareFilters view={view} setView={setView} filter={filter} setFilter={setFilter} source={source} setSource={setSource} />}
            />
          ) : (
            <DataTable
              key="material"
              data={byMaterial}
              columns={matCols}
              searchPlaceholder="Search material…"
              csvName="ordered-vs-delivered-by-material"
              emptyTitle="Nothing here"
              pageSize={25}
              filters={<CompareFilters view={view} setView={setView} filter={filter} setFilter={setFilter} source={source} setSource={setSource} />}
            />
          )}
        </TabsContent>
        <TabsContent value="incoming">
          <DataTable data={incoming} columns={inCols} csvName="expected-deliveries" rowClassName={(r) => (r.late ? "bg-red-50/60" : undefined)} emptyTitle="No deliveries expected" />
        </TabsContent>
        <TabsContent value="grns">
          <DataTable data={grns} columns={grnCols} csvName="grn-register" emptyTitle="No goods received yet" />
        </TabsContent>
        <TabsContent value="returns">
          <DataTable data={returns} columns={retCols} csvName="returns" emptyTitle="No returns" />
        </TabsContent>
      </Tabs>
      <GrnDialog po={grnPo} open={!!grnPo} onOpenChange={(o) => !o && setGrnPo(null)} />
      <HighriseInspectDialog row={inspectRow} onClose={() => setInspectRow(null)} />
    </>
  );
}

function CompareFilters(p: {
  view: "lines" | "material";
  setView: (v: "lines" | "material") => void;
  filter: "open" | "overdue" | "done" | "all";
  setFilter: (v: "open" | "overdue" | "done" | "all") => void;
  source: "" | "HIGHRISE" | "APP";
  setSource: (v: "" | "HIGHRISE" | "APP") => void;
}) {
  return (
    <>
      <Select value={p.view} onChange={(e) => p.setView(e.target.value as "lines" | "material")} className="w-auto" aria-label="Group by">
        <option value="lines">By PO line</option>
        <option value="material">By material</option>
      </Select>
      <Select value={p.filter} onChange={(e) => p.setFilter(e.target.value as "open")} className="w-auto" aria-label="Status filter">
        <option value="open">Pending delivery</option>
        <option value="overdue">Overdue</option>
        <option value="done">Fully delivered</option>
        <option value="all">All</option>
      </Select>
      <Select value={p.source} onChange={(e) => p.setSource(e.target.value as "")} className="w-auto" aria-label="Source">
        <option value="">Highrise + app</option>
        <option value="HIGHRISE">Highrise POs</option>
        <option value="APP">App POs</option>
      </Select>
    </>
  );
}

function HighriseInspectDialog({ row, onClose }: { row: Compare | null; onClose: () => void }) {
  const router = useRouter();
  const [check, setCheck] = React.useState<InspectionValue>(emptyInspection());
  const [received, setReceived] = React.useState("");
  const [pending, start] = React.useTransition();
  React.useEffect(() => {
    if (!row) return;
    setCheck(emptyInspection());
    setReceived((row.firstReceiptAt ?? new Date().toISOString()).slice(0, 10));
  }, [row]);
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      {row && (
        <DialogContent title={`Supervisor check — ${row.poNo}`} description={`${row.vendor} · ${row.material} · ${qty(row.delivered, row.unit)} of ${qty(row.ordered, row.unit)} delivered`} wide>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Delivered on"><Input type="date" value={received} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setReceived(e.target.value)} /></Field>
              <Field label="Expected by (PO valid till)"><Input value={row.expected ? fmtDate(row.expected) : "—"} readOnly className="bg-slate-50" /></Field>
            </div>
            <SupervisorChecklist value={check} onChange={setCheck} expectedDate={row.expected} receivedDate={received} />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>Cancel</Button>
              <Button
                loading={pending}
                disabled={!received}
                onClick={() =>
                  start(async () => {
                    const r = await inspectHighriseDelivery({ lineKey: row.lineKey!, receivedDate: received, expectedDate: row.expected, check });
                    if (!r.ok) return void toast.error(r.error);
                    toast.success("Vendor check saved — rating updated");
                    onClose();
                    router.refresh();
                  })
                }
              >
                <ShieldCheck className="h-4 w-4" /> Save check
              </Button>
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
