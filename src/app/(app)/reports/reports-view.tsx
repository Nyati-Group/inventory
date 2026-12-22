"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Printer } from "lucide-react";
import Link from "next/link";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, LineChart, Line } from "recharts";
import { DataTable } from "@/components/data-table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, Kpi, Badge } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { SERIES, BRAND } from "@/lib/chart-colors";
import { cn, fmtDate, inr, inrCompact, pct } from "@/lib/utils";

type NV = { name: string; value: number };
type Saving = { po: string; rfq: string; vendor: string; awarded: number; highest: number; average: number; savingVsHighest: number; savingVsAverage: number; savingPct: number };
export type StatusRow = { key: string; kind: "RFQ" | "Highrise PO" | "App PO"; number: string; href: string | null; project: string; party: string; material: string; qty: string; date: string | null; status: string; group: "PENDING_RFQ" | "APPROVED" | "UNAPPROVED"; ageDays: number | null };
export type EstimateRow = { key: string; project: string; material: string; unit: string; estimatedQty: number | null; actualQty: number; qtyVariancePct: number | null; estimatedRate: number | null; actualRate: number | null; rateVariancePct: number | null; estimatedValue: number | null; savedVsEstimate: number | null };
const GROUP_LABEL: Record<StatusRow["group"], string> = { PENDING_RFQ: "Pending RFQ", APPROVED: "Approved", UNAPPROVED: "Un-approved" };
const Var = ({ v, invert = false }: { v: number | null; invert?: boolean }) => (v === null ? <span className="text-muted">—</span> : <span className={cn("tabular-nums font-medium", Math.abs(v) < 0.5 ? "text-muted" : (v > 0) !== invert ? "text-danger" : "text-success")}>{v > 0 ? "+" : ""}{v.toFixed(1)}%</span>);
type Resp = { vendor: string; invited: number; responded: number; declined: number; rate: number; avgHours: number | null };
type Delay = { grn: string; po: string; vendor: string; promised: string; received: string; daysLate: number };

export function ReportsView(p: {
  showProject: boolean;
  status: StatusRow[];
  estimates: EstimateRow[];
  months: number;
  spendByVendor: NV[];
  spendByMaterial: NV[];
  spendByCategory: NV[];
  spendByProject: NV[];
  spendByMonth: { month: string; value: number }[];
  savings: Saving[];
  response: Resp[];
  delays: Delay[];
  materials: { id: string; name: string; unit: string }[];
  trend: Record<string, { month: string; avg: number }[]>;
}) {
  const router = useRouter();
  const [spendDim, setSpendDim] = React.useState<"vendor" | "material" | "category" | "project">("vendor");
  const [material, setMaterial] = React.useState(p.materials[0]?.id ?? "");
  const spend = { vendor: p.spendByVendor, material: p.spendByMaterial, category: p.spendByCategory, project: p.spendByProject }[spendDim];
  const totalSpend = p.spendByVendor.reduce((s, x) => s + x.value, 0);
  const totalSavingHigh = p.savings.reduce((s, x) => s + x.savingVsHighest, 0);
  const totalSavingAvg = p.savings.reduce((s, x) => s + x.savingVsAverage, 0);
  const avgSaved = p.savings.length ? totalSavingAvg / p.savings.length : null;
  const avgSavedPct = p.savings.length ? p.savings.reduce((s, x) => s + x.savingPct, 0) / p.savings.length : null;
  const savedVsEstimate = p.estimates.reduce((s, e) => s + (e.savedVsEstimate ?? 0), 0);
  const [group, setGroup] = React.useState<"" | StatusRow["group"]>("");
  const counts = { PENDING_RFQ: p.status.filter((s) => s.group === "PENDING_RFQ").length, APPROVED: p.status.filter((s) => s.group === "APPROVED").length, UNAPPROVED: p.status.filter((s) => s.group === "UNAPPROVED").length };
  const late = p.delays.filter((d) => d.daysLate > 0);
  const setParam = (k: string, v: string) => {
    const u = new URL(window.location.href);
    u.searchParams.set(k, v);
    router.push(u.pathname + u.search);
  };
  const nvCols: ColumnDef<NV, unknown>[] = [
    { accessorKey: "name", header: spendDim[0].toUpperCase() + spendDim.slice(1) },
    { accessorKey: "value", header: "Spend (₹)", cell: ({ getValue }) => inr(getValue() as number, false) },
    { id: "share", header: "Share", accessorFn: (r) => (totalSpend ? (r.value / totalSpend) * 100 : 0), cell: ({ getValue }) => pct(getValue() as number) },
  ];
  const sCols: ColumnDef<Saving, unknown>[] = [
    { accessorKey: "rfq", header: "RFQ" },
    { accessorKey: "po", header: "PO" },
    { accessorKey: "vendor", header: "Awarded to" },
    { accessorKey: "awarded", header: "Awarded (landed)", cell: ({ getValue }) => inr(getValue() as number, false) },
    { accessorKey: "highest", header: "Highest quote", cell: ({ getValue }) => inr(getValue() as number, false) },
    { accessorKey: "savingVsHighest", header: "Saving vs highest", cell: ({ getValue }) => <span className="text-success">{inr(getValue() as number, false)}</span> },
    { accessorKey: "savingVsAverage", header: "Saving vs average", cell: ({ getValue }) => inr(getValue() as number, false) },
    { accessorKey: "savingPct", header: "Saved %", cell: ({ getValue }) => pct(getValue() as number) },
  ];
  const stCols: ColumnDef<StatusRow, unknown>[] = [
    { accessorKey: "group", header: "Status group", cell: ({ getValue }) => { const g = getValue() as StatusRow["group"]; return <Badge tone={g === "APPROVED" ? "success" : g === "UNAPPROVED" ? "warning" : "brand"}>{GROUP_LABEL[g]}</Badge>; } },
    { accessorKey: "kind", header: "Type" },
    { accessorKey: "number", header: "Number", cell: ({ row: { original: s } }) => (s.href ? <Link href={s.href} className="link">{s.number}</Link> : <span className="font-medium">{s.number}</span>) },
    ...(p.showProject ? [{ accessorKey: "project", header: "Project" } as ColumnDef<StatusRow, unknown>] : []),
    { accessorKey: "party", header: "Vendor / responses" },
    { accessorKey: "material", header: "Material", cell: ({ row: { original: s } }) => <div className="max-w-[240px]">{s.material}<div className="text-xs text-muted">{s.qty}</div></div> },
    { accessorKey: "date", header: "Date", cell: ({ getValue }) => ((getValue() as string | null) ? fmtDate(getValue() as string) : "—") },
    { accessorKey: "ageDays", header: "Age", cell: ({ getValue }) => ((getValue() as number | null) === null ? "—" : `${getValue() as number} d`) },
    { accessorKey: "status", header: "Status" },
  ];
  const eCols: ColumnDef<EstimateRow, unknown>[] = [
    ...(p.showProject ? [{ accessorKey: "project", header: "Project" } as ColumnDef<EstimateRow, unknown>] : []),
    { accessorKey: "material", header: "Material" },
    { accessorKey: "estimatedQty", header: "Estimated qty", cell: ({ row: { original: e } }) => (e.estimatedQty === null ? "—" : `${e.estimatedQty.toLocaleString("en-IN")} ${e.unit}`) },
    { accessorKey: "actualQty", header: "Actual ordered", cell: ({ row: { original: e } }) => `${Math.round(e.actualQty).toLocaleString("en-IN")} ${e.unit}` },
    { accessorKey: "qtyVariancePct", header: "Qty vs estimate", cell: ({ getValue }) => <Var v={getValue() as number | null} /> },
    { accessorKey: "estimatedRate", header: "Estimated rate", cell: ({ getValue }) => ((getValue() as number | null) === null ? "—" : inr(getValue() as number)) },
    { accessorKey: "actualRate", header: "Actual avg rate", cell: ({ getValue }) => ((getValue() as number | null) === null ? <span className="text-xs text-muted">no priced PO</span> : inr(getValue() as number)) },
    { accessorKey: "rateVariancePct", header: "Rate vs estimate", cell: ({ getValue }) => <Var v={getValue() as number | null} /> },
    { accessorKey: "savedVsEstimate", header: "Saved vs estimate", cell: ({ getValue }) => { const v = getValue() as number | null; return v === null ? "—" : <span className={v >= 0 ? "text-success" : "text-danger"}>{inr(v, false)}</span>; } },
  ];
  const rCols: ColumnDef<Resp, unknown>[] = [
    { accessorKey: "vendor", header: "Vendor" },
    { accessorKey: "invited", header: "Invited" },
    { accessorKey: "responded", header: "Responded" },
    { accessorKey: "declined", header: "Declined" },
    { accessorKey: "rate", header: "Response rate", cell: ({ getValue }) => pct(getValue() as number, 0) },
    { accessorKey: "avgHours", header: "Avg. turnaround", cell: ({ getValue }) => ((getValue() as number | null) === null ? "—" : `${(getValue() as number).toFixed(1)} h`) },
  ];
  const dCols: ColumnDef<Delay, unknown>[] = [
    { accessorKey: "grn", header: "GRN" },
    { accessorKey: "po", header: "PO" },
    { accessorKey: "vendor", header: "Vendor" },
    { accessorKey: "promised", header: "Promised", cell: ({ getValue }) => fmtDate(getValue() as string) },
    { accessorKey: "received", header: "Received", cell: ({ getValue }) => fmtDate(getValue() as string) },
    { accessorKey: "daysLate", header: "Days late", cell: ({ getValue }) => ((getValue() as number) > 0 ? <span className="font-semibold text-danger">{getValue() as number}</span> : <span className="text-success">On time</span>) },
  ];
  const m = p.materials.find((x) => x.id === material);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Select value={String(p.months)} onChange={(e) => setParam("months", e.target.value)} className="w-auto" aria-label="Period"><option value="3">Last 3 months</option><option value="6">Last 6 months</option><option value="12">Last 12 months</option><option value="24">Last 24 months</option></Select>
        <Button variant="secondary" size="sm" className="ml-auto" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print / PDF</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Total spend" value={inrCompact(totalSpend)} />
        <Kpi label="Savings vs highest quote" value={inrCompact(totalSavingHigh)} tone="success" sub={`${inrCompact(totalSavingAvg)} vs average`} />
        <Kpi label="Avg. cost saved per award" value={avgSaved === null ? "—" : inrCompact(avgSaved)} tone="success" sub={avgSavedPct === null ? "No awards with 2+ quotes" : `${pct(avgSavedPct)} below the average quote · ${p.savings.length} awards`} />
        <Kpi label="Pending RFQs" value={counts.PENDING_RFQ} sub={`${counts.APPROVED} approved · ${counts.UNAPPROVED} un-approved`} tone={counts.UNAPPROVED ? "warning" : undefined} />
        <Kpi label="Late deliveries" value={late.length} sub={p.delays.length ? `${pct((late.length / p.delays.length) * 100, 0)} of receipts` : undefined} tone={late.length ? "warning" : undefined} />
      </div>
      <Tabs defaultValue="status">
        <TabsList>
          <TabsTrigger value="status">RFQ & PO status</TabsTrigger>
          <TabsTrigger value="spend">Spend</TabsTrigger>
          <TabsTrigger value="savings">Savings</TabsTrigger>
          <TabsTrigger value="estimate">Actual vs estimate</TabsTrigger>
          <TabsTrigger value="response">RFQ response</TabsTrigger>
          <TabsTrigger value="prices">Price trends</TabsTrigger>
          <TabsTrigger value="delays">Delivery delays</TabsTrigger>
        </TabsList>
        <TabsContent value="status">
          <div className="mb-3 grid grid-cols-3 gap-3">
            {(["PENDING_RFQ", "APPROVED", "UNAPPROVED"] as const).map((g) => (
              <button key={g} onClick={() => setGroup(group === g ? "" : g)} className={cn("rounded-card border bg-white p-3 text-left transition", group === g ? "border-brand-600 ring-2 ring-brand-100" : "border-border hover:border-brand-300")}>
                <div className="text-xs text-muted">{GROUP_LABEL[g]}</div>
                <div className={cn("text-2xl font-semibold tabular-nums", g === "APPROVED" ? "text-success" : g === "UNAPPROVED" ? "text-warning" : "text-brand-800")}>{counts[g]}</div>
                <div className="text-xs text-muted">{g === "PENDING_RFQ" ? "RFQs sent, collecting or comparing quotes" : g === "APPROVED" ? "Approved RFQs + approved Highrise / app POs" : "Awaiting approval, rejected, Highrise UnApproved, draft POs"}</div>
              </button>
            ))}
          </div>
          <DataTable data={p.status.filter((s) => !group || s.group === group)} columns={stCols} csvName="rfq-po-status" searchPlaceholder="Search number, vendor, material…" emptyTitle="Nothing in this period" pageSize={25} />
        </TabsContent>
        <TabsContent value="estimate">
          <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-3">
            <Kpi label="Materials with estimates" value={p.estimates.length} />
            <Kpi label="Over estimated quantity" value={p.estimates.filter((e) => (e.qtyVariancePct ?? 0) > 0).length} tone={p.estimates.some((e) => (e.qtyVariancePct ?? 0) > 0) ? "warning" : undefined} />
            <Kpi label="Saved vs estimate rate" value={inrCompact(savedVsEstimate)} tone={savedVsEstimate >= 0 ? "success" : "danger"} sub="On quantities bought at a recorded rate" />
          </div>
          <DataTable data={p.estimates} columns={eCols} csvName="actual-vs-estimate" emptyTitle="No estimates imported" emptyDescription="Import estimates (BOQ quantity and rate per material) from Planning → Estimates & plan. Highrise does not provide estimates." />
          <p className="mt-2 text-xs text-muted">Actual ordered = Highrise PO quantity (excluding cancelled; foreclosed counts what was received) + POs raised in this app. Actual rate = weighted average of priced POs in this app (Highrise does not share rates).</p>
        </TabsContent>
        <TabsContent value="spend">
          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Monthly spend">
              <div className="h-64">
                <ResponsiveContainer>
                  <BarChart data={p.spendByMonth} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
                    <CartesianGrid stroke={BRAND.grid} vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} />
                    <YAxis tickFormatter={(v) => inrCompact(v)} tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} width={70} />
                    <Tooltip formatter={(v: number) => [inr(v, false), "Spend"]} cursor={{ fill: BRAND.tint }} />
                    <Bar dataKey="value" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Spend breakdown" actions={<Select value={spendDim} onChange={(e) => setSpendDim(e.target.value as "vendor")} className="w-auto" aria-label="Breakdown"><option value="vendor">By vendor</option><option value="material">By material</option><option value="category">By category</option><option value="project">By project</option></Select>}>
              <div className="h-64">
                <ResponsiveContainer>
                  <BarChart data={spend.slice(0, 8)} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 8 }}>
                    <CartesianGrid stroke={BRAND.grid} horizontal={false} />
                    <XAxis type="number" tickFormatter={(v) => inrCompact(v)} tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} />
                    <YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} />
                    <Tooltip formatter={(v: number) => [inr(v, false), "Spend"]} cursor={{ fill: BRAND.tint }} />
                    <Bar dataKey="value" fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
          <div className="mt-4"><DataTable data={spend} columns={nvCols} csvName={`spend-by-${spendDim}`} /></div>
        </TabsContent>
        <TabsContent value="savings">
          <DataTable data={p.savings} columns={sCols} csvName="savings" emptyTitle="No awarded RFQs with 2+ quotes in this period" />
        </TabsContent>
        <TabsContent value="response">
          <DataTable data={p.response} columns={rCols} csvName="rfq-response" emptyTitle="No RFQs in this period" />
        </TabsContent>
        <TabsContent value="prices">
          <Card title={m ? `${m.name} — average purchase rate per month (₹/${m.unit})` : "Price trend"} actions={<Select value={material} onChange={(e) => setMaterial(e.target.value)} className="w-auto" aria-label="Material">{p.materials.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}>
            <div className="h-72">
              <ResponsiveContainer>
                <LineChart data={p.trend[material] ?? []} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
                  <CartesianGrid stroke={BRAND.grid} vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} />
                  <YAxis domain={["auto", "auto"]} tickFormatter={(v) => `₹${Number(v).toLocaleString("en-IN")}`} tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} width={80} />
                  <Tooltip formatter={(v: number) => [inr(v), "Avg rate"]} />
                  <Line dataKey="avg" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4, fill: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </TabsContent>
        <TabsContent value="delays">
          <DataTable data={p.delays} columns={dCols} csvName="delivery-delays" rowClassName={(d) => (d.daysLate > 0 ? "bg-amber-50/60" : undefined)} emptyTitle="No receipts in this period" />
        </TabsContent>
      </Tabs>
    </div>
  );
}
