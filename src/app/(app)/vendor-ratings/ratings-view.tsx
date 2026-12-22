"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { Mail, Check, X } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { DataTable } from "@/components/data-table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge, Card, Kpi, Stars, StatusBadge } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { RatingBreakdown, RatingSparkline } from "@/components/rating-widgets";
import { emailQuarterlyReport } from "@/server/actions/ratings";
import { QUALITY_LABELS, type PointerKey, type QualityResult } from "@/lib/engine/rating";
import { SERIES, BRAND } from "@/lib/chart-colors";
import { cn, fmtDate, pct } from "@/lib/utils";

type Scores = Record<PointerKey, number>;
type League = {
  vendorId: string;
  name: string;
  status: string;
  stars: number;
  overall: number | null;
  inspections: number;
  grade: { label: string; tone: "neutral" | "brand" | "success" | "warning" | "danger" };
  scores: Scores;
  total: number;
  onTime: number | null;
  lastChecked: string;
  trend: { label: string; stars: number | null }[];
};
type ReportRow = { vendorId: string; vendorName: string; city: string; inspections: number; quality: number; environmental: number; legal: number; delivery: number; total: number; stars: number; prevStars: number | null; change: number | null };
type Trend = { quarters: { key: string; short: string; label: string }[]; vendors: { vendorId: string; vendorName: string; points: (number | null)[]; inspections: number }[]; overall: (number | null)[] };
type Insp = {
  id: string;
  vendorId: string;
  vendor: string;
  project: string;
  po: string | null;
  poId: string | null;
  material: string | null;
  gtnNo: string | null;
  vehicleNo: string | null;
  qualityResult: string;
  checks: { puc: boolean; fitness: boolean; licence: boolean; eway: boolean; fastag: boolean };
  scores: Scores;
  total: number;
  stars: number;
  receivedDate: string;
  expectedDate: string | null;
  checkedBy: string;
  remarks: string | null;
};

const Tick = ({ ok, label }: { ok: boolean; label: string }) => (
  <span className={cn("inline-flex items-center gap-0.5 text-xs", ok ? "text-success" : "text-danger")} title={`${label}: ${ok ? "valid" : "missing / invalid"}`}>
    {ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
    {label}
  </span>
);
const Change = ({ c }: { c: number | null }) =>
  c === null ? <Badge>new</Badge> : c > 0.05 ? <span className="font-semibold text-success">▲ {c.toFixed(2)}</span> : c < -0.05 ? <span className="font-semibold text-danger">▼ {Math.abs(c).toFixed(2)}</span> : <span className="text-muted">—</span>;

export function RatingsView(p: {
  showProject: boolean;
  canEmail: boolean;
  league: League[];
  quarters: { key: string; label: string; start: string }[];
  quarter: { key: string; label: string; start: string };
  report: ReportRow[];
  trend: Trend;
  inspections: Insp[];
}) {
  const router = useRouter();
  const [selected, setSelected] = React.useState<string | null>(p.league[0]?.vendorId ?? null);
  const [sending, start] = React.useTransition();
  const [trendVendors, setTrendVendors] = React.useState<string[]>(() => p.trend.vendors.slice(0, 4).map((v) => v.vendorId));
  const sel = p.league.find((l) => l.vendorId === selected);
  const avgStars = p.league.length ? p.league.reduce((s, l) => s + l.stars, 0) / p.league.length : null;

  const lCols: ColumnDef<League, unknown>[] = [
    { id: "rank", header: "#", cell: ({ row }) => <span className="text-muted">{row.index + 1}</span> },
    {
      accessorKey: "name",
      header: "Vendor",
      cell: ({ row: { original: l } }) => (
        <div>
          <button className="link text-left" onClick={() => setSelected(l.vendorId)}>{l.name}</button>
          <div className="flex gap-1"><Badge tone={l.grade.tone}>{l.grade.label}</Badge>{l.status !== "ACTIVE" && <StatusBadge status={l.status} />}</div>
        </div>
      ),
    },
    { accessorKey: "stars", header: "Rating", cell: ({ row: { original: l } }) => <div><Stars value={l.stars} /><div className="text-xs text-muted">{l.total} / 100 · {l.inspections} checks</div></div> },
    ...(["QUALITY", "ENVIRONMENTAL", "LEGAL", "DELIVERY"] as PointerKey[]).map(
      (k) =>
        ({
          id: k,
          header: { QUALITY: "Quality", ENVIRONMENTAL: "Environmental", LEGAL: "Legal", DELIVERY: "Delivery" }[k],
          accessorFn: (l: League) => l.scores[k],
          cell: ({ row: { original: l } }: { row: { original: League } }) => <span className={cn("tabular-nums", l.scores[k] < 15 && "text-danger", l.scores[k] >= 24 && "text-success")}>{l.scores[k].toFixed(1)}<span className="text-xs text-muted">/25</span></span>,
        }) as ColumnDef<League, unknown>,
    ),
    { accessorKey: "onTime", header: "On-time", cell: ({ getValue }) => ((getValue() as number | null) === null ? "—" : pct(getValue() as number, 0)) },
    { id: "trend", header: "Quarterly trend", enableSorting: false, cell: ({ row: { original: l } }) => <RatingSparkline points={l.trend} /> },
    { accessorKey: "lastChecked", header: "Last check", cell: ({ getValue }) => fmtDate(getValue() as string) },
  ];

  const rCols: ColumnDef<ReportRow, unknown>[] = [
    { id: "rank", header: "#", cell: ({ row }) => <span className="text-muted">{row.index + 1}</span> },
    { accessorKey: "vendorName", header: "Vendor", cell: ({ row: { original: r } }) => <Link href={`/vendors/${r.vendorId}`} className="link">{r.vendorName}</Link> },
    { accessorKey: "inspections", header: "Checks" },
    { accessorKey: "quality", header: "Quality /25" },
    { accessorKey: "environmental", header: "Environmental /25" },
    { accessorKey: "legal", header: "Legal /25" },
    { accessorKey: "delivery", header: "Delivery /25" },
    { accessorKey: "total", header: "Total /100", cell: ({ getValue }) => <strong>{getValue() as number}</strong> },
    { accessorKey: "stars", header: "Stars", cell: ({ getValue }) => <Stars value={getValue() as number} /> },
    { accessorKey: "change", header: "vs previous quarter", cell: ({ row: { original: r } }) => <Change c={r.change} /> },
  ];

  const iCols: ColumnDef<Insp, unknown>[] = [
    { accessorKey: "receivedDate", header: "Delivered", cell: ({ row: { original: i } }) => <div className="whitespace-nowrap">{fmtDate(i.receivedDate)}{i.expectedDate && <div className="text-xs text-muted">exp. {fmtDate(i.expectedDate)}</div>}</div> },
    { accessorKey: "vendor", header: "Vendor" },
    ...(p.showProject ? [{ accessorKey: "project", header: "Project" } as ColumnDef<Insp, unknown>] : []),
    { id: "po", header: "PO / material", accessorFn: (i) => `${i.po ?? ""} ${i.material ?? ""}`, cell: ({ row: { original: i } }) => <div className="max-w-[220px]">{i.poId ? <Link href={`/purchase-orders/${i.poId}`} className="link">PO</Link> : i.po}<div className="truncate text-xs text-muted" title={i.material ?? ""}>{i.material}</div></div> },
    { id: "quality", header: "Quality (GTN)", accessorFn: (i) => i.scores.QUALITY, cell: ({ row: { original: i } }) => <div><Badge tone={i.qualityResult === "PASS" ? "success" : i.qualityResult === "MINOR" ? "warning" : "danger"}>{QUALITY_LABELS[i.qualityResult as QualityResult] ?? i.qualityResult}</Badge>{i.gtnNo && <div className="text-xs text-muted">GTN {i.gtnNo}</div>}</div> },
    { id: "env", header: "Environmental", accessorFn: (i) => i.scores.ENVIRONMENTAL, cell: ({ row: { original: i } }) => <div className="flex flex-col"><Tick ok={i.checks.puc} label="PUC" /><Tick ok={i.checks.fitness} label="Fitness" />{i.vehicleNo && <span className="text-xs text-muted">{i.vehicleNo}</span>}</div> },
    { id: "legal", header: "Legal", accessorFn: (i) => i.scores.LEGAL, cell: ({ row: { original: i } }) => <div className="flex flex-col"><Tick ok={i.checks.licence} label="Licence" /><Tick ok={i.checks.eway} label="E-way bill" /><Tick ok={i.checks.fastag} label="FASTag" /></div> },
    { id: "delivery", header: "Delivery", accessorFn: (i) => i.scores.DELIVERY, cell: ({ row: { original: i } }) => <span className={cn("tabular-nums", i.scores.DELIVERY < 25 && "text-warning")}>{i.scores.DELIVERY}/25</span> },
    { accessorKey: "total", header: "Score", cell: ({ row: { original: i } }) => <div><strong className="tabular-nums">{i.total}</strong><div><Stars value={i.stars} /></div></div> },
    { accessorKey: "checkedBy", header: "Checked by", cell: ({ row: { original: i } }) => <div>{i.checkedBy}{i.remarks && <div className="max-w-[200px] text-xs text-muted">{i.remarks}</div>}</div> },
  ];

  const trendData = p.trend.quarters.map((q, idx) => ({
    quarter: q.short,
    Overall: p.trend.overall[idx],
    ...Object.fromEntries(p.trend.vendors.filter((v) => trendVendors.includes(v.vendorId)).map((v) => [v.vendorName, v.points[idx]])),
  }));
  const shown = p.trend.vendors.filter((v) => trendVendors.includes(v.vendorId));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Vendors rated" value={p.league.length} />
        <Kpi label="Supervisor checks" value={p.inspections.length} />
        <Kpi label="Average rating" value={avgStars === null ? "—" : `${avgStars.toFixed(2)}★`} />
        <Kpi label={`Checked in ${p.quarter.label.split(" (")[0]}`} value={p.report.reduce((s, r) => s + r.inspections, 0)} sub={`${p.report.length} vendors`} />
      </div>
      <Tabs defaultValue="league">
        <TabsList>
          <TabsTrigger value="league">League table</TabsTrigger>
          <TabsTrigger value="quarterly">Quarterly report</TabsTrigger>
          <TabsTrigger value="trend">Quarter-to-quarter trend</TabsTrigger>
          <TabsTrigger value="checks">Supervisor checks ({p.inspections.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="league">
          <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
            <DataTable data={p.league} columns={lCols} csvName="vendor-ratings" emptyTitle="No vendor checks yet" emptyDescription="Supervisors rate vendors when recording a GRN, or from Deliveries → Ordered vs delivered → Check (Highrise POs)." />
            {sel && (
              <Card title={sel.name}>
                <div className="mb-3 flex items-center gap-2"><Stars value={sel.stars} /><span className="text-sm text-muted">{sel.total} / 100 · {sel.inspections} checks</span></div>
                <RatingBreakdown scores={sel.scores} />
                <Link href={`/vendors/${sel.vendorId}`} className="link mt-3 inline-block text-sm">Vendor profile →</Link>
              </Card>
            )}
          </div>
        </TabsContent>

        <TabsContent value="quarterly">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Select value={p.quarter.key} onChange={(e) => router.push(`/vendor-ratings?q=${e.target.value}`)} className="w-auto" aria-label="Quarter">
              {p.quarters.map((q) => <option key={q.key} value={q.key}>{q.label}</option>)}
            </Select>
            <span className="text-sm text-muted">Sent automatically to all admins at the start of every quarter (all projects).</span>
            {p.canEmail && (
              <Button
                size="sm"
                className="ml-auto"
                loading={sending}
                onClick={() =>
                  start(async () => {
                    const r = await emailQuarterlyReport(p.quarter.start);
                    r.ok ? toast.success(`${r.data.quarter} report emailed to ${r.data.to} admin${r.data.to > 1 ? "s" : ""}`) : toast.error(r.error);
                  })
                }
              >
                <Mail className="h-4 w-4" /> Email report to admins
              </Button>
            )}
          </div>
          <DataTable data={p.report} columns={rCols} csvName={`vendor-report-${p.quarter.key}`} emptyTitle={`No checks in ${p.quarter.label}`} />
        </TabsContent>

        <TabsContent value="trend">
          <Card
            title="Average rating per quarter (★)"
            actions={
              <Select
                value=""
                onChange={(e) => e.target.value && setTrendVendors((v) => (v.includes(e.target.value) ? v.filter((x) => x !== e.target.value) : [...v, e.target.value].slice(-6)))}
                className="w-auto"
                aria-label="Add or remove vendor"
              >
                <option value="">Add / remove vendor…</option>
                {p.trend.vendors.map((v) => <option key={v.vendorId} value={v.vendorId}>{trendVendors.includes(v.vendorId) ? "✓ " : ""}{v.vendorName}</option>)}
              </Select>
            }
          >
            {p.trend.vendors.length ? (
              <div className="h-80">
                <ResponsiveContainer>
                  <LineChart data={trendData} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={BRAND.grid} vertical={false} />
                    <XAxis dataKey="quarter" tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} />
                    <YAxis domain={[0, 5]} ticks={[0, 1, 2, 3, 4, 5]} tick={{ fontSize: 11, fill: BRAND.muted }} stroke={BRAND.grid} width={30} />
                    <Tooltip formatter={(v: number) => `${v.toFixed(2)}★`} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line dataKey="Overall" stroke={BRAND.navy} strokeWidth={3} strokeDasharray="5 3" dot={{ r: 3 }} connectNulls isAnimationActive={false} />
                    {shown.map((v, i) => <Line key={v.vendorId} dataKey={v.vendorName} stroke={SERIES[i % SERIES.length]} strokeWidth={2} dot={{ r: 3 }} connectNulls isAnimationActive={false} />)}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-muted">No supervisor checks in the last 6 quarters yet.</p>
            )}
          </Card>
          <div className="mt-4 overflow-x-auto rounded-card border border-border bg-white">
            <table className="w-full text-sm">
              <thead><tr><th className="th">Vendor</th>{p.trend.quarters.map((q) => <th key={q.key} className="th text-right">{q.short}</th>)}</tr></thead>
              <tbody>
                {p.trend.vendors.map((v) => (
                  <tr key={v.vendorId}>
                    <td className="td font-medium">{v.vendorName}</td>
                    {v.points.map((s, i) => {
                      const prev = v.points.slice(0, i).reverse().find((x) => x !== null) ?? null;
                      return <td key={i} className={cn("td text-right tabular-nums", s !== null && prev !== null && s > prev + 0.05 && "text-success", s !== null && prev !== null && s < prev - 0.05 && "text-danger")}>{s === null ? "—" : `${s.toFixed(2)}★`}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        <TabsContent value="checks">
          <DataTable
            data={p.inspections}
            columns={iCols}
            csvName="supervisor-checks"
            csvRow={(i) => ({ Delivered: fmtDate(i.receivedDate), Expected: i.expectedDate ? fmtDate(i.expectedDate) : "", Vendor: i.vendor, Project: i.project, PO: i.po ?? "", Material: i.material ?? "", GTN: i.gtnNo ?? "", Quality: i.qualityResult, PUC: i.checks.puc ? "Y" : "N", Fitness: i.checks.fitness ? "Y" : "N", Licence: i.checks.licence ? "Y" : "N", "E-way bill": i.checks.eway ? "Y" : "N", FASTag: i.checks.fastag ? "Y" : "N", "Quality /25": i.scores.QUALITY, "Environmental /25": i.scores.ENVIRONMENTAL, "Legal /25": i.scores.LEGAL, "Delivery /25": i.scores.DELIVERY, Total: i.total, Stars: i.stars, "Checked by": i.checkedBy, Remarks: i.remarks ?? "" })}
            emptyTitle="No supervisor checks yet"
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
