import { Check, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FieldStep, FieldTrailRow } from "@/lib/field-trail";

/**
 * Field-wise negotiation trail: one line per field showing how it moved, e.g.
 *   Rate   v1 ₹1,200 › Counter ₹1,000 › v2 ₹1,100 › Counter ₹1,050 › v3 ₹1,050 › ✓ Accepted      Agreed (round 3)
 * Repeats are already collapsed by buildFieldTrail, so it stays one short line even after many rounds.
 */
export function FieldTrailTable({ rows, viewer }: { rows: FieldTrailRow[]; viewer: "buyer" | "vendor" }) {
  const us = viewer === "buyer" ? "You" : "NYATI";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="th w-44">Item</th>
            <th className="th">How it moved</th>
            <th className="th w-44">Now</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const lastComment = [...r.steps].reverse().find((s): s is Extract<FieldStep, { kind: "response" }> => s.kind === "response" && !!s.comment);
            return (
              <tr key={r.key} className={cn(r.state === "AGREED" && "text-muted")}>
                <td className="td font-medium text-ink">{r.label}</td>
                <td className="td">
                  <TrailSteps steps={r.steps} viewer={viewer} />
                  {r.state !== "AGREED" && lastComment && <div className="mt-1 text-xs italic text-muted">{us}: “{lastComment.comment}”</div>}
                </td>
                <td className="td">
                  <State r={r} viewer={viewer} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The chips for one field: v1 ₹1,200 › Counter ₹1,000 › v2 ₹1,100 › … */
export function TrailSteps({ steps, viewer }: { steps: FieldStep[]; viewer: "buyer" | "vendor" }) {
  const us = viewer === "buyer" ? "You" : "NYATI";
  if (!steps.length) return <span className="text-muted">—</span>;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {steps.map((s, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <ChevronRight className="h-3 w-3 text-slate-300" />}
          <Step s={s} us={us} />
        </span>
      ))}
    </div>
  );
}

function Step({ s, us }: { s: FieldStep; us: string }) {
  if (s.kind === "quote")
    return (
      <span className="rounded-md border border-border bg-white px-1.5 py-0.5 text-xs text-ink" title={`Quote version ${s.versionNo}`}>
        <span className="mr-1 text-[10px] font-semibold text-muted">v{s.versionNo}</span>
        {s.text}
      </span>
    );
  const cls = { ACCEPTED: "bg-emerald-50 text-emerald-800 ring-emerald-200", REJECTED: "bg-red-50 text-red-800 ring-red-200", COUNTER: "bg-amber-50 text-amber-800 ring-amber-200" }[s.status];
  const text = s.status === "ACCEPTED" ? "Accepted" : s.status === "REJECTED" ? "Not OK" : `Counter ${s.counter ?? ""}`;
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset", cls)} title={`${us}, round ${s.roundNo}${s.comment ? ` — “${s.comment}”` : ""}`}>
      {s.status === "ACCEPTED" && <Check className="h-3 w-3" />}
      {text}
    </span>
  );
}

function State({ r, viewer }: { r: FieldTrailRow; viewer: "buyer" | "vendor" }) {
  if (r.state === "AGREED")
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
        <Check className="h-3.5 w-3.5" /> Agreed{r.agreedInRound ? ` (round ${r.agreedInRound})` : ""}
      </span>
    );
  if (r.state === "OPEN") return <span className="text-xs font-medium text-amber-700">{viewer === "vendor" ? "Please revise" : "Waiting for vendor"}</span>;
  return <span className="text-xs font-medium text-brand-600">{viewer === "vendor" ? "With NYATI" : r.steps.some((s) => s.kind === "response") ? "Revised — your turn" : "Not answered yet"}</span>;
}
