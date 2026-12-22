"use client";

import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { LineChart, Send, Plus, Upload, AlertTriangle, CalendarClock, Layers } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { Select, Checkbox } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn, inr, qty, fmtDate, fmtDateTime } from "@/lib/utils";
import { MaterialDrawer } from "./material-drawer";
import { RateGraphModal } from "./rate-graph-modal";
import { RfqModal } from "./rfq-modal";
import { AddMaterialDialog, ImportCsvDialog } from "./material-dialogs";
import { PlanImportDialog } from "./plan-import";

export type Horizon = 30 | 60 | 90;

export interface PerProject {
  projectId: string;
  projectName: string;
  stock: number;
  pending: number;
  forecast: Record<Horizon, number>;
  recommended: Record<Horizon, number>;
  daysOfCover: number | null;
  status: "low" | "soon" | "ok";
}

export interface MaterialRow {
  sr: number;
  materialId: string;
  name: string;
  code: string;
  spec: string | null;
  category: string;
  categoryId: string;
  unit: string;
  currentQty: number;
  reorderLevel: number;
  pending: number;
  pendingHighrise: number;
  ordered90: number;
  forecast: Record<Horizon, number>;
  recommended: Record<Horizon, number>;
  demandSource: "plan" | "issues" | "orders" | "none";
  tat: { days: number; source: "actual" | "lead-time" | "default"; samples: number };
  daysOfCover: number | null;
  reorderBy: string | null;
  estimatedQty: number | null;
  estimatedRate: number | null;
  rate: number | null;
  rateAt: string | null;
  status: "low" | "soon" | "ok";
  openRfq: { id: string; number: string } | null;
  request: { id: string; qty: number; source: string; projectId: string } | null;
  perProject: PerProject[];
}

export interface ProjectLite {
  id: string;
  name: string;
  city: string;
  siteAddress: string;
  defaultDeadlineHours: number;
}

const SOURCE_LABEL: Record<MaterialRow["demandSource"], string> = {
  plan: "from project plan",
  issues: "from stock issued (last 90 days)",
  orders: "from quantity ordered (last 90 days)",
  none: "no plan or recent usage",
};

export function ProcurementTable({
  rows,
  categories,
  project,
  allProjects,
  summary,
  highriseAt,
  canRfq,
  canStock,
  canPlan,
  initialLowOnly,
}: {
  rows: MaterialRow[];
  categories: { id: string; name: string }[];
  project: ProjectLite;
  allProjects: ProjectLite[] | null;
  summary: { total: number; low: number; openRfqs: number; awaitingApproval: number };
  highriseAt: string | null;
  canRfq: boolean;
  canStock: boolean;
  canPlan: boolean;
  initialLowOnly: boolean;
}) {
  const [category, setCategory] = React.useState("");
  const [lowOnly, setLowOnly] = React.useState(initialLowOnly);
  const [activeOnly, setActiveOnly] = React.useState(true);
  const [horizon, setHorizon] = React.useState<Horizon>(30);
  const [drawer, setDrawer] = React.useState<{ row: MaterialRow; projectId: string } | null>(null);
  const [breakdown, setBreakdown] = React.useState<MaterialRow | null>(null);
  const [graph, setGraph] = React.useState<MaterialRow | null>(null);
  const [rfq, setRfq] = React.useState<MaterialRow | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const [planOpen, setPlanOpen] = React.useState(false);
  const all = !!allProjects;

  const active = (r: MaterialRow) => r.currentQty > 0 || r.pending > 0 || r.ordered90 > 0 || r.forecast[90] > 0 || r.reorderLevel > 0;
  const data = rows.filter((r) => (!category || r.categoryId === category) && (!lowOnly || r.status !== "ok") && (!activeOnly || active(r)));
  const needReorder = rows.filter((r) => r.status === "low" && !r.openRfq);
  const openMaterial = (r: MaterialRow) => (all ? setBreakdown(r) : setDrawer({ row: r, projectId: project.id }));

  const columns: ColumnDef<MaterialRow, unknown>[] = [
    { accessorKey: "sr", header: "Sr. No", cell: ({ row }) => <span className="text-muted">{row.index + 1}</span>, enableHiding: false },
    {
      accessorKey: "name",
      header: "Material Name",
      cell: ({ row: { original: r } }) => (
        <div className="min-w-[220px]">
          <button onClick={() => openMaterial(r)} className="link text-left">
            {r.name}
          </button>
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
            {r.code}
            {all && r.perProject.length > 1 && <Badge>{r.perProject.length} projects</Badge>}
            {r.status === "low" && <Badge tone="danger">Reorder now</Badge>}
            {r.status === "soon" && <Badge tone="warning">Reorder soon</Badge>}
            {r.openRfq && (
              <Link href={`/rfqs/${r.openRfq.id}`} className="hover:underline">
                <Badge tone="brand">{r.openRfq.number}</Badge>
              </Link>
            )}
          </div>
        </div>
      ),
    },
    { accessorKey: "category", header: "Category" },
    {
      accessorKey: "currentQty",
      header: all ? "Stock (all projects)" : "Current Quantity",
      cell: ({ row: { original: r } }) => <span className={cn("font-medium tabular-nums", r.status === "low" && "text-danger", r.status === "soon" && "text-warning")}>{qty(r.currentQty, r.unit)}</span>,
    },
    {
      accessorKey: "pending",
      header: "Pending delivery",
      cell: ({ row: { original: r } }) => (r.pending ? <span className="tabular-nums" title={`Highrise ${qty(r.pendingHighrise, r.unit)} · app POs ${qty(r.pending - r.pendingHighrise, r.unit)}`}>{qty(r.pending, r.unit)}</span> : <span className="text-muted">—</span>),
    },
    {
      id: "tat",
      header: "TAT",
      accessorFn: (r) => r.tat.days,
      cell: ({ row: { original: r } }) => (
        <span className="whitespace-nowrap tabular-nums" title={r.tat.source === "actual" ? `Average of ${r.tat.samples} deliveries (PO → first receipt)` : r.tat.source === "lead-time" ? "Vendors' stated lead time (no deliveries observed yet)" : "Default — no deliveries observed yet"}>
          {r.tat.days} d{r.tat.source !== "actual" && <span className="text-xs text-muted"> {r.tat.source === "default" ? "(default)" : "(lead time)"}</span>}
        </span>
      ),
    },
    {
      id: "forecast",
      header: `Need next ${horizon} d`,
      accessorFn: (r) => r.forecast[horizon],
      cell: ({ row: { original: r } }) => (r.forecast[horizon] ? <span className="tabular-nums" title={SOURCE_LABEL[r.demandSource]}>{qty(Math.round(r.forecast[horizon]), r.unit)}{r.demandSource === "plan" && <Badge className="ml-1">plan</Badge>}</span> : <span className="text-muted">—</span>),
    },
    {
      id: "recommended",
      header: "Recommended order",
      accessorFn: (r) => r.recommended[horizon],
      cell: ({ row: { original: r } }) => (r.recommended[horizon] ? <strong className="tabular-nums text-brand-800">{qty(r.recommended[horizon], r.unit)}</strong> : <span className="text-muted">—</span>),
    },
    {
      accessorKey: "reorderBy",
      header: "Order by",
      cell: ({ row: { original: r } }) => {
        if (!r.reorderBy) return <span className="text-muted">—</span>;
        const due = new Date(r.reorderBy).getTime() <= Date.now() + 86_400_000;
        return <span className={cn("whitespace-nowrap", due && "font-semibold text-danger")}>{due ? "Now" : fmtDate(r.reorderBy)}</span>;
      },
    },
    {
      accessorKey: "rate",
      header: "Rate",
      cell: ({ row: { original: r } }) => (
        <div className="tabular-nums">
          {r.rate !== null ? `${inr(r.rate)}/${r.unit}` : r.estimatedRate ? <span className="text-muted" title="Estimate rate (no purchase rate recorded yet)">est. {inr(r.estimatedRate)}</span> : <span className="text-muted">—</span>}
          {r.rateAt && <div className="text-xs text-muted">{fmtDate(r.rateAt)}</div>}
        </div>
      ),
    },
    {
      id: "graph",
      header: "Rate Graph",
      enableSorting: false,
      cell: ({ row: { original: r } }) => (
        <Button variant="secondary" size="sm" onClick={() => setGraph(r)} aria-label={`View rate graph for ${r.name}`}>
          <LineChart className="h-4 w-4" />
        </Button>
      ),
    },
    {
      id: "rfq",
      header: "RFQ",
      enableSorting: false,
      cell: ({ row: { original: r } }) =>
        canRfq ? (
          <Button size="sm" variant={r.status === "low" ? "primary" : "secondary"} onClick={() => setRfq(r)} aria-label={`Create RFQ for ${r.name}`}>
            <Send className="h-4 w-4" /> RFQ
          </Button>
        ) : (
          <span className="text-xs text-muted">—</span>
        ),
    },
  ];

  return (
    <>
      <div className="card flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-sm">
        <span>
          <strong className="text-brand-800">{summary.total}</strong> <span className="text-muted">materials</span>
        </span>
        <button onClick={() => setLowOnly(true)} className="hover:underline">
          <strong className="text-danger">{summary.low}</strong> <span className="text-muted">to reorder</span>
        </button>
        <Link href="/rfqs" className="hover:underline">
          <strong className="text-brand-800">{summary.openRfqs}</strong> <span className="text-muted">open RFQs</span>
        </Link>
        <Link href="/rfqs?tab=approvals" className="hover:underline">
          <strong className="text-warning">{summary.awaitingApproval}</strong> <span className="text-muted">awaiting approval</span>
        </Link>
        <span className="ml-auto flex items-center gap-2 text-xs text-muted">
          {all ? <><Layers className="h-3.5 w-3.5" /> All projects combined</> : `${project.name} · ${project.city}`}
          {highriseAt && <span>· Highrise data imported {fmtDateTime(highriseAt)}</span>}
        </span>
      </div>

      {canRfq && needReorder.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="status">
          <AlertTriangle className="h-4 w-4" />
          <span>
            <strong>{needReorder.length}</strong> material{needReorder.length > 1 ? "s need" : " needs"} reordering (stock at reorder level, or stock cover shorter than the delivery TAT) without an open RFQ:
          </span>
          {needReorder.slice(0, 4).map((r) => (
            <button key={r.materialId} onClick={() => setRfq(r)} className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-100">
              Create RFQ · {r.name}
            </button>
          ))}
        </div>
      )}

      <DataTable
        data={data}
        columns={columns}
        searchPlaceholder="Search materials…"
        csvName={all ? "planning-all-projects" : "planning"}
        csvRow={(r) => ({
          "Sr. No": r.sr,
          Material: r.name,
          Code: r.code,
          Category: r.category,
          Unit: r.unit,
          Stock: r.currentQty,
          "Pending delivery": r.pending,
          "TAT (days)": r.tat.days,
          "Need 30 d": Math.round(r.forecast[30]),
          "Need 60 d": Math.round(r.forecast[60]),
          "Need 90 d": Math.round(r.forecast[90]),
          [`Recommended order (${horizon} d)`]: r.recommended[horizon],
          "Order by": r.reorderBy ? fmtDate(r.reorderBy) : "",
          "Rate (INR)": r.rate ?? "",
          "Estimate rate (INR)": r.estimatedRate ?? "",
          Status: r.status,
        })}
        rowClassName={(r) => (r.status === "low" ? "bg-red-50/60" : undefined)}
        emptyTitle="No materials"
        emptyDescription="Materials appear here from Highrise purchase orders, or add / import them."
        pageSize={25}
        filters={
          <>
            <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-auto" aria-label="Filter by category">
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select value={String(horizon)} onChange={(e) => setHorizon(Number(e.target.value) as Horizon)} className="w-auto" aria-label="Planning horizon">
              <option value="30">Next 30 days</option>
              <option value="60">Next 60 days</option>
              <option value="90">Next 90 days</option>
            </Select>
            <label className="flex items-center gap-2 text-sm text-brand-800">
              <Checkbox checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} /> To reorder only
            </label>
            <label className="flex items-center gap-2 text-sm text-brand-800" title="Hide materials with no stock, no pending delivery, no plan and no orders in the last 90 days">
              <Checkbox checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> Active only
            </label>
          </>
        }
        toolbar={
          <>
            {canPlan && (
              <Button variant="secondary" size="sm" onClick={() => setPlanOpen(true)}>
                <CalendarClock className="h-4 w-4" /> Estimates & plan
              </Button>
            )}
            {canStock && !all && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                  <Upload className="h-4 w-4" /> Import CSV
                </Button>
                <Button size="sm" onClick={() => setAddOpen(true)}>
                  <Plus className="h-4 w-4" /> Add Material
                </Button>
              </>
            )}
          </>
        }
      />
      <p className="text-xs text-muted">
        TAT = average days from purchase order to first delivery (Highrise receipts seen by the sync and GRNs in this app). “Need” comes from the project plan when one is imported, otherwise from recent usage. Recommended order = need + safety stock − stock − pending deliveries.
      </p>

      <BreakdownDialog
        row={breakdown}
        horizon={horizon}
        onClose={() => setBreakdown(null)}
        onOpen={(r, projectId) => {
          setBreakdown(null);
          setDrawer({ row: r, projectId });
        }}
      />
      <MaterialDrawer row={drawer?.row ?? null} projectId={drawer?.projectId ?? project.id} canStock={canStock} onClose={() => setDrawer(null)} onRfq={canRfq ? (r) => { setDrawer(null); setRfq(r as MaterialRow); } : undefined} />
      <RateGraphModal row={graph} project={project} canRfq={canRfq} onClose={() => setGraph(null)} />
      <RfqModal row={rfq} project={project} projects={allProjects} horizon={horizon} onClose={() => setRfq(null)} />
      {!all && <AddMaterialDialog open={addOpen} onOpenChange={setAddOpen} projectId={project.id} categories={categories} />}
      {!all && <ImportCsvDialog open={importOpen} onOpenChange={setImportOpen} projectId={project.id} />}
      <PlanImportDialog open={planOpen} onOpenChange={setPlanOpen} project={all ? null : { id: project.id, name: project.name }} />
    </>
  );
}

function BreakdownDialog({ row, horizon, onClose, onOpen }: { row: MaterialRow | null; horizon: Horizon; onClose: () => void; onOpen: (r: MaterialRow, projectId: string) => void }) {
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      {row && (
        <DialogContent title={`${row.name} — all projects`} description={`${row.code} · ${row.category} · TAT ${row.tat.days} days`} wide>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th">Project</th>
                <th className="th text-right">Stock</th>
                <th className="th text-right">Pending delivery</th>
                <th className="th text-right">Need 30 d</th>
                <th className="th text-right">Need 60 d</th>
                <th className="th text-right">Need 90 d</th>
                <th className="th text-right">Recommended ({horizon} d)</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody>
              {row.perProject.map((p) => (
                <tr key={p.projectId} className={cn(p.status === "low" && "bg-red-50/60")}>
                  <td className="td font-medium">{p.projectName}</td>
                  <td className="td text-right tabular-nums">{qty(p.stock, row.unit)}</td>
                  <td className="td text-right tabular-nums">{qty(p.pending, row.unit)}</td>
                  {([30, 60, 90] as const).map((h) => <td key={h} className="td text-right tabular-nums">{qty(Math.round(p.forecast[h]))}</td>)}
                  <td className="td text-right font-semibold tabular-nums">{qty(p.recommended[horizon], row.unit)}</td>
                  <td className="td"><Button size="sm" variant="ghost" onClick={() => onOpen(row, p.projectId)}>Open</Button></td>
                </tr>
              ))}
              <tr className="bg-brand-100/50 font-semibold">
                <td className="td">Total</td>
                <td className="td text-right tabular-nums">{qty(row.currentQty, row.unit)}</td>
                <td className="td text-right tabular-nums">{qty(row.pending, row.unit)}</td>
                {([30, 60, 90] as const).map((h) => <td key={h} className="td text-right tabular-nums">{qty(Math.round(row.forecast[h]))}</td>)}
                <td className="td text-right tabular-nums text-brand-800">{qty(row.recommended[horizon], row.unit)}</td>
                <td className="td" />
              </tr>
            </tbody>
          </table>
        </DialogContent>
      )}
    </Dialog>
  );
}
