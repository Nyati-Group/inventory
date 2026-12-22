"use client";

import { History, Calculator, Database } from "lucide-react";
import { cn, fmtDate, inr, qty as fmtQty } from "@/lib/utils";

export interface RateContext {
  material: { name: string; unit: string; gstPercent: number };
  lastSameProject: { rate: number; date: string; vendor: string; poNumber: string | null; qty: number } | null;
  lastAnyProject: { rate: number; date: string; vendor: string; poNumber: string | null; project: string } | null;
  estimate: { rate: number | null; qty: number | null; note: string | null } | null;
  lastHighrise: { poNo: string; date: string | null; supplier: string; qty: number; status: string } | null;
  orderedToDate: number;
}

function Delta({ rate, base, label }: { rate: number | null; base: number | null | undefined; label: string }) {
  if (!rate || !base) return null;
  const d = ((rate - base) / base) * 100;
  if (Math.abs(d) < 0.05) return <div className="text-xs text-muted">Same as {label}</div>;
  return <div className={cn("text-xs font-semibold", d > 0 ? "text-danger" : "text-success")}>Your rate is {Math.abs(d).toFixed(1)}% {d > 0 ? "higher" : "lower"} than {label}</div>;
}

/** Last PO rate (same project + material), estimate rate and Highrise history — shown while raising / approving a PO. */
export function PoRateContextPanel({ ctx, rate, qty }: { ctx: RateContext; rate: number | null; qty: number | null }) {
  const u = ctx.material.unit;
  const est = ctx.estimate;
  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-lg border border-border p-3">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-brand-800"><History className="h-3.5 w-3.5" /> Last PO rate — same project & material</div>
        {ctx.lastSameProject ? (
          <>
            <div className="text-lg font-semibold tabular-nums text-brand-800">{inr(ctx.lastSameProject.rate)}<span className="text-xs font-normal text-muted">/{u}</span></div>
            <div className="text-xs text-muted">{ctx.lastSameProject.poNumber ?? "PO"} · {ctx.lastSameProject.vendor} · {fmtDate(ctx.lastSameProject.date)} · {fmtQty(ctx.lastSameProject.qty, u)}</div>
            <Delta rate={rate} base={ctx.lastSameProject.rate} label="the last PO" />
          </>
        ) : (
          <div className="text-xs text-muted">No priced PO for this material on this project yet.</div>
        )}
        {ctx.lastAnyProject && (
          <div className="mt-2 border-t border-border pt-2 text-xs text-muted">
            Other projects: <strong className="text-ink">{inr(ctx.lastAnyProject.rate)}/{u}</strong> · {ctx.lastAnyProject.project} · {ctx.lastAnyProject.vendor} · {fmtDate(ctx.lastAnyProject.date)}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-border p-3">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-brand-800"><Calculator className="h-3.5 w-3.5" /> Estimate — same project & material</div>
        {est && (est.rate || est.qty) ? (
          <>
            {est.rate ? <div className="text-lg font-semibold tabular-nums text-brand-800">{inr(est.rate)}<span className="text-xs font-normal text-muted">/{u}</span></div> : <div className="text-xs text-muted">No estimate rate</div>}
            {est.qty ? (
              <div className="text-xs text-muted">
                Estimated qty {fmtQty(est.qty, u)} · ordered so far {fmtQty(ctx.orderedToDate, u)}
                {qty ? ` · after this PO ${fmtQty(ctx.orderedToDate + qty, u)}` : ""}
                {ctx.orderedToDate + (qty ?? 0) > est.qty && <span className="font-semibold text-danger"> (over estimate)</span>}
              </div>
            ) : null}
            {est.note && <div className="text-xs text-muted">{est.note}</div>}
            <Delta rate={rate} base={est.rate} label="the estimate" />
          </>
        ) : (
          <div className="text-xs text-muted">No estimate imported. Add it from Planning → Estimates & plan.</div>
        )}
      </div>

      <div className="rounded-lg border border-border p-3">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-brand-800"><Database className="h-3.5 w-3.5" /> Last Highrise PO — same project & material</div>
        {ctx.lastHighrise ? (
          <div className="text-xs text-muted">
            <strong className="text-ink">{ctx.lastHighrise.poNo}</strong> · {ctx.lastHighrise.supplier} · {ctx.lastHighrise.date ? fmtDate(ctx.lastHighrise.date) : "—"} · {fmtQty(ctx.lastHighrise.qty, u)} · {ctx.lastHighrise.status}
            <div className="mt-1">Highrise shares quantities but not rates.</div>
          </div>
        ) : (
          <div className="text-xs text-muted">No Highrise PO for this material on this project.</div>
        )}
      </div>
    </div>
  );
}
