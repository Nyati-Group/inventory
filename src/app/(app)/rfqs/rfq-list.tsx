"use client";

import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
import { Badge, StatusBadge } from "@/components/ui/misc";
import { Select } from "@/components/ui/form";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { cn, fmtDate, fmtDateTime, inr, qty } from "@/lib/utils";

type Row = {
  id: string;
  number: string;
  material: string;
  quantity: number;
  unit: string;
  status: string;
  invited: number;
  responded: number;
  declined: number;
  needsReview: number;
  deadline: string;
  expected: string;
  createdAt: string;
  recommended: string | null;
  bestLanded: number | null;
};
type Approval = { id: string; rfqId: string; number: string; material: string; amount: number; vendor: string; isRecommended: boolean; step: string; mine: boolean; requestedBy: string; createdAt: string };

/** What the buyer should do next with this RFQ, in plain words. */
function nextStep(r: Row): { text: string; urgent?: boolean } | null {
  if (r.needsReview > 0) return { text: `Check ${r.needsReview} quotation${r.needsReview > 1 ? "s" : ""}`, urgent: true };
  switch (r.status) {
    case "SENT":
    case "PARTIALLY_RESPONDED":
      return new Date(r.deadline) < new Date() ? { text: "Deadline passed — compare & send for approval", urgent: true } : { text: "Waiting for vendor quotes" };
    case "CLOSED":
      return { text: "Compare quotes & send for approval", urgent: true };
    case "AWAITING_APPROVAL":
      return { text: "Waiting for approval" };
    case "APPROVED":
      return { text: "Purchase order being created" };
    case "ORDERED":
      return { text: "Purchase order sent" };
    default:
      return null;
  }
}

export function RfqList({ rows, approvals, tab }: { rows: Row[]; approvals: Approval[]; tab: string }) {
  const [status, setStatus] = React.useState("");
  const columns: ColumnDef<Row, unknown>[] = [
    {
      id: "rfq",
      accessorFn: (r) => `${r.material} ${r.number}`,
      header: "RFQ",
      cell: ({ row: { original: r } }) => (
        <Link href={`/rfqs/${r.id}`} className="group block">
          <div className="font-medium text-brand-800 group-hover:underline">{r.material}</div>
          <div className="text-xs text-muted">{r.number} · {qty(r.quantity, r.unit)} · need by {fmtDate(r.expected)}</div>
        </Link>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row: { original: r } }) => {
        const n = nextStep(r);
        return (
          <div>
            <StatusBadge status={r.status} />
            {n && <div className={cn("mt-0.5 text-xs", n.urgent ? "font-medium text-amber-700" : "text-muted")}>{n.text}</div>}
          </div>
        );
      },
    },
    {
      id: "responses",
      header: "Quotes",
      accessorFn: (r) => r.responded,
      cell: ({ row: { original: r } }) => (
        <span className="whitespace-nowrap tabular-nums">
          {r.responded} of {r.invited}
          {r.declined ? <span className="text-xs text-muted"> · {r.declined} declined</span> : null}
        </span>
      ),
    },
    { accessorKey: "recommended", header: "Best offer", cell: ({ row: { original: r } }) => (r.recommended ? <div>{inr(r.bestLanded, false)}<div className="text-xs text-muted">{r.recommended}</div></div> : <span className="text-muted">—</span>) },
    { accessorKey: "deadline", header: "Quotes due", cell: ({ getValue }) => <span className="whitespace-nowrap">{fmtDateTime(getValue() as string)}</span> },
  ];
  const aCols: ColumnDef<Approval, unknown>[] = [
    { accessorKey: "number", header: "RFQ", cell: ({ row: { original: a } }) => <Link href={`/rfqs/${a.rfqId}?tab=approval`} className="link">{a.number}</Link> },
    { accessorKey: "material", header: "Material" },
    { accessorKey: "vendor", header: "Vendor", cell: ({ row: { original: a } }) => <div>{a.vendor} {a.isRecommended ? <Badge tone="success">Recommended</Badge> : <Badge tone="warning">Override</Badge>}</div> },
    { accessorKey: "amount", header: "Amount", cell: ({ getValue }) => inr(getValue() as number, false) },
    { accessorKey: "step", header: "Waiting on", cell: ({ row: { original: a } }) => <div>{a.step}{a.mine && <Badge tone="brand" className="ml-1">You</Badge>}</div> },
    { accessorKey: "requestedBy", header: "Requested by" },
    { accessorKey: "createdAt", header: "Requested", cell: ({ getValue }) => fmtDateTime(getValue() as string) },
  ];
  return (
    <Tabs defaultValue={tab}>
      <TabsList>
        <TabsTrigger value="all">All RFQs ({rows.length})</TabsTrigger>
        <TabsTrigger value="approvals">Pending approvals ({approvals.length})</TabsTrigger>
      </TabsList>
      <TabsContent value="all">
        <DataTable
          data={rows.filter((r) => !status || r.status === status)}
          columns={columns}
          csvName="rfqs"
          searchPlaceholder="Search RFQs…"
          emptyTitle="No RFQs yet"
          emptyDescription="Create an RFQ from the Planning tab using the RFQ button on any material."
          emptyAction={<Link href="/procurement" className="link">Go to Planning</Link>}
          filters={
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto" aria-label="Status">
              <option value="">All statuses</option>
              {["SENT", "PARTIALLY_RESPONDED", "CLOSED", "AWAITING_APPROVAL", "APPROVED", "ORDERED", "CANCELLED"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ").toLowerCase()}</option>)}
            </Select>
          }
        />
      </TabsContent>
      <TabsContent value="approvals">
        <DataTable data={approvals} columns={aCols} csvName="pending-approvals" emptyTitle="Nothing awaiting approval" />
      </TabsContent>
    </Tabs>
  );
}
