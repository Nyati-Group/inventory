"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, X, ArrowLeftRight, Send, FileText, RotateCw, ChevronDown, TrendingDown, TrendingUp, AlertTriangle, Hourglass } from "lucide-react";
import { Card, Badge, EmptyState, StatusBadge } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { sendNegotiation, reparseQuotation } from "@/server/actions/rfq";
import { cn, fmtDate, fmtDateTime, inr } from "@/lib/utils";
import type { RfqLite, VendorRow } from "./rfq-detail";
import { FieldTrailTable, TrailSteps } from "@/components/field-trail-table";
import type { FieldTrailRow } from "@/lib/field-trail";

export type FieldStatus = "ACCEPTED" | "REJECTED" | "COUNTER";
export type RoundField = { key: string; label: string; quoted: string; status: FieldStatus; counter?: string | null; comment?: string | null };
type Offer = { type: "offer"; at: string; versionNo: number; source: string; unitRate: number | null; landedCost: number | null; fields: { key: string; label: string; quoted: string }[] };
type Round = { type: "round"; at: string; roundNo: number; versionNo: number | null; by: string; message: string | null; fields: RoundField[]; sent: boolean };
export type Trail = {
  rfqVendorId: string;
  vendorId: string;
  vendor: string;
  status: string;
  deadline: string;
  rounds: number;
  versions: number;
  first: { unitRate: number | null; landedCost: number | null; at: string };
  latest: { unitRate: number | null; landedCost: number | null; at: string; versionNo: number };
  rateChangePct: number | null;
  landedChangePct: number | null;
  saving: number | null;
  activeFields: { key: string; label: string; quoted: string }[];
  awaitingRevision: boolean;
  fieldTrail: FieldTrailRow[];
  events: (Offer | Round)[];
};

const CHOICES: { status: FieldStatus; label: string; icon: typeof Check; on: string }[] = [
  { status: "ACCEPTED", label: "Accept", icon: Check, on: "border-emerald-600 bg-emerald-50 text-emerald-800" },
  { status: "REJECTED", label: "Not OK", icon: X, on: "border-red-600 bg-red-50 text-red-800" },
  { status: "COUNTER", label: "Counter", icon: ArrowLeftRight, on: "border-amber-500 bg-amber-50 text-amber-800" },
];
const RESPONSE_TEXT: Record<FieldStatus, string> = { ACCEPTED: "Accepted", REJECTED: "Not OK", COUNTER: "Countered" };

/**
 * One card per vendor quotation: what they quoted, field by field, with Accept / Not OK / Counter and a
 * comment on each field — sent to the vendor as one response. History and AI details are folded away.
 */
export function QuotationsTab({ rfq, vendors, trails, canManage, canNegotiate }: { rfq: RfqLite; vendors: VendorRow[]; trails: Trail[]; canManage: boolean; canNegotiate: boolean }) {
  const withQuotes = vendors.filter((v) => v.quotation);
  if (!withQuotes.length)
    return <Card><EmptyState title="No quotations yet" description="Quotations appear here as vendors submit them through their links. You can also use “Enter quote” on the Vendors tab for a quote received by email or phone." /></Card>;
  const order = (v: VendorRow) => v.quotation?.active?.landedCost ?? Infinity;
  return (
    <div className="space-y-4">
      {canNegotiate && (
        <p className="text-sm text-muted">
          For each field choose <strong className="text-emerald-700">Accept</strong>, <strong className="text-red-700">Not OK</strong> or <strong className="text-amber-700">Counter</strong> and add a comment if needed, then press <strong>Send response to vendor</strong>. The vendor gets it by email and revises through the same link.
        </p>
      )}
      {[...withQuotes].sort((a, b) => order(a) - order(b)).map((v) => (
        <QuoteCard key={v.id} rfq={rfq} v={v} trail={trails.find((t) => t.rfqVendorId === v.id)} canManage={canManage} canNegotiate={canNegotiate && v.status === "RESPONDED"} />
      ))}
    </div>
  );
}

function QuoteCard({ rfq, v, trail, canManage, canNegotiate }: { rfq: RfqLite; v: VendorRow; trail?: Trail; canManage: boolean; canNegotiate: boolean }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const a = v.quotation!.active;
  const fields = trail?.activeFields ?? [];
  const rounds = (trail?.events.filter((e) => e.type === "round") ?? []) as Round[];
  const lastRound = rounds[rounds.length - 1];
  const editable = canNegotiate && !!fields.length;
  const ft = new Map((trail?.fieldTrail ?? []).map((r) => [r.key, r]));
  // Items already agreed (accepted, and the vendor hasn't changed them since) fold into one line — reopen on click.
  const [reopened, setReopened] = React.useState<Set<string>>(new Set());
  const isAgreed = (key: string) => ft.get(key)?.state === "AGREED" && !reopened.has(key);
  const agreedFields = fields.filter((f) => isAgreed(f.key));

  const fresh = React.useCallback(() => fields.map((f) => ({ ...f, status: "ACCEPTED" as FieldStatus, counter: "", comment: "" })), [fields]);
  const [rows, setRows] = React.useState<RoundField[]>(fresh);
  const [message, setMessage] = React.useState("");
  const resetKey = `${trail?.latest.versionNo}-${trail?.rounds}`;
  React.useEffect(() => {
    setRows(fresh());
    setMessage("");
    setReopened(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);
  const set = (i: number, patch: Partial<RoundField>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const warnings = [
    a?.totalMismatch && "The vendor's total doesn't match our calculation — check the figures.",
    a?.quantity !== null && a?.quantity !== undefined && a.quantity < rfq.quantity && `Can supply only ${a.quantity} of ${rfq.quantity} ${rfq.unit}.`,
    ...(a?.deviations ?? []),
  ].filter(Boolean) as string[];
  const needsReview = a?.parseStatus === "NEEDS_REVIEW";
  const counts = { ACCEPTED: 0, REJECTED: 0, COUNTER: 0, ...Object.fromEntries((["ACCEPTED", "REJECTED", "COUNTER"] as const).map((s) => [s, rows.filter((r) => r.status === s).length])) };

  function send() {
    const missing = rows.find((r) => (r.status === "REJECTED" && !r.comment?.trim()) || (r.status === "COUNTER" && !r.counter?.trim()));
    if (missing) return void toast.error(missing.status === "COUNTER" ? `Type your counter-offer for "${missing.label}"` : `Add a comment explaining why "${missing.label}" is not OK`);
    start(async () => {
      const r = await sendNegotiation({ rfqVendorId: v.id, fields: rows, message });
      if (!r.ok) return void toast.error(r.error);
      r.data.emailStatus === "SENT"
        ? toast.success(`Response sent to ${v.name}`)
        : toast.warning(`Response saved, but the email was not sent (${r.data.emailStatus === "NO_EMAIL" ? "vendor has no email" : r.data.emailStatus}). Share the vendor link instead.`);
      router.refresh();
    });
  }

  return (
    <Card bodyClassName="p-0">
      {/* Header: who, how much, what needs attention */}
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <Link href={`/vendors/${v.vendorId}`} className="font-semibold text-brand-800 hover:underline">{v.name}</Link>
          <div className="text-xs text-muted">
            Quote {a ? `v${a.versionNo}` : ""} · {v.quotation!.versions[0] ? `received ${fmtDateTime(v.quotation!.versions[0].submittedAt)}` : ""}
          </div>
        </div>
        {trail && trail.versions > 1 && (
          <div className="text-sm">
            <div className="text-xs text-muted">Rate change since first offer</div>
            <div className="flex items-center gap-1 tabular-nums">
              {trail.first.unitRate !== null ? inr(trail.first.unitRate) : "—"} → <strong>{trail.latest.unitRate !== null ? inr(trail.latest.unitRate) : "—"}</strong>
              <Change v={trail.rateChangePct} />
            </div>
          </div>
        )}
        <div className="text-right">
          <div className="text-xs text-muted">Landed cost</div>
          <div className="text-lg font-semibold tabular-nums text-brand-800">{a?.landedCost !== null && a?.landedCost !== undefined ? inr(a.landedCost, false) : "—"}</div>
        </div>
      </div>

      {(needsReview || trail?.awaitingRevision) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {needsReview ? (
            <>
              <AlertTriangle className="h-4 w-4" /> Some figures couldn't be read with confidence — please check them.
              {canManage && a && <Button size="sm" className="ml-auto" asChild><Link href={`/rfqs/${rfq.id}/review/${a.id}`}>Check figures</Link></Button>}
            </>
          ) : (
            <><Hourglass className="h-4 w-4" /> Response sent {lastRound ? fmtDateTime(lastRound.at) : ""} — waiting for the vendor&apos;s revised quote.</>
          )}
        </div>
      )}

      {warnings.length > 0 && (
        <ul className="space-y-0.5 border-t border-border px-4 py-2 text-xs text-amber-800">
          {warnings.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}</li>)}
        </ul>
      )}

      {/* Field-by-field: how each item moved, plus Accept / Not OK / Counter and a comment for the open ones */}
      {fields.length === 0 ? (
        <p className="border-t border-border px-4 py-3 text-sm text-muted">{a ? "Reading the quotation…" : "Processing…"}</p>
      ) : !editable ? (
        <div className="border-t border-border">
          {trail && trail.rounds > 0 ? (
            <FieldTrailTable rows={trail.fieldTrail} viewer="buyer" />
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {fields.map((f) => (
                  <tr key={f.key}>
                    <td className="td w-48 font-medium">{f.label}</td>
                    <td className={cn("td", f.quoted === "—" && "text-muted")}>{f.quoted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <>
          {agreedFields.length < fields.length ? (
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="th w-44">Field</th>
                    <th className="th">{trail && trail.rounds > 0 ? "Vendor quoted · how it moved" : "Vendor quoted"}</th>
                    <th className="th w-[280px]">Your response</th>
                    <th className="th">Comment to vendor</th>
                  </tr>
                </thead>
                <tbody>
                  {fields.map((f, i) => {
                    const row = rows[i];
                    if (!row || isAgreed(f.key)) return null;
                    const steps = ft.get(f.key)?.steps ?? [];
                    return (
                      <tr key={f.key} className={cn("align-top", row.status === "REJECTED" && "bg-red-50/40", row.status === "COUNTER" && "bg-amber-50/40")}>
                        <td className="td font-medium">
                          {f.label}
                          {ft.get(f.key)?.state === "NEW" && steps.some((s) => s.kind === "response") && <div className="text-[11px] font-normal text-brand-600">Revised by vendor</div>}
                        </td>
                        <td className="td">{steps.length > 1 ? <TrailSteps steps={steps} viewer="buyer" /> : <span className={cn(f.quoted === "—" && "text-muted")}>{f.quoted}</span>}</td>
                        <td className="td">
                          <div className="inline-flex gap-1" role="radiogroup" aria-label={`Response for ${f.label}`}>
                            {CHOICES.map((c) => (
                              <button
                                key={c.status}
                                type="button"
                                role="radio"
                                aria-checked={row.status === c.status}
                                onClick={() => set(i, { status: c.status })}
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                                  row.status === c.status ? c.on : "border-border bg-white text-muted hover:text-ink",
                                )}
                              >
                                <c.icon className="h-3.5 w-3.5" /> {c.label}
                              </button>
                            ))}
                          </div>
                          {row.status === "COUNTER" && (
                            <Input className="mt-1.5" value={row.counter ?? ""} onChange={(e) => set(i, { counter: e.target.value })} placeholder="Your counter, e.g. ₹1,150 / 45 days credit" aria-label={`Counter-offer for ${f.label}`} />
                          )}
                        </td>
                        <td className="td">
                          <Input value={row.comment ?? ""} onChange={(e) => set(i, { comment: e.target.value })} placeholder={row.status === "REJECTED" ? "Required — why is this not OK?" : "Optional comment"} aria-label={`Comment for ${f.label}`} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 border-t border-border px-4 py-3 text-sm font-medium text-emerald-700"><Check className="h-4 w-4" /> Everything is agreed with this vendor.</p>
          )}
          {agreedFields.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-4 py-2 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700"><Check className="h-3.5 w-3.5" /> Agreed:</span>
              {agreedFields.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  title={`Agreed in round ${ft.get(f.key)?.agreedInRound ?? "?"} — click to reopen`}
                  onClick={() => setReopened((s) => new Set(s).add(f.key))}
                  className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-emerald-800 ring-1 ring-inset ring-emerald-200 hover:ring-emerald-500"
                >
                  {f.label}: {f.quoted}
                </button>
              ))}
              <span className="text-muted">· click one to reopen it</span>
            </div>
          )}
        </>
      )}

      {editable && agreedFields.length < fields.length && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
          <Input className="min-w-[240px] flex-1" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Overall message to the vendor (optional), e.g. we can award the full quantity if you match our counter" aria-label="Message to the vendor" />
          <span className="text-xs text-muted">{counts.ACCEPTED} accepted · {counts.REJECTED} not OK · {counts.COUNTER} countered</span>
          <Button loading={pending} onClick={send}>
            {counts.REJECTED + counts.COUNTER === 0 ? <><Check className="h-4 w-4" /> Accept all &amp; confirm to vendor</> : <><Send className="h-4 w-4" /> Send response to vendor</>}
          </Button>
        </div>
      )}

      {/* Everything secondary */}
      <details className="group border-t border-border">
        <summary className="flex cursor-pointer list-none items-center gap-1 px-4 py-2 text-xs font-medium text-brand-600 hover:bg-brand-100/40">
          <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" /> Details &amp; history
          <span className="font-normal text-muted">· {v.quotation!.versions.length} version{v.quotation!.versions.length > 1 ? "s" : ""}{rounds.length ? ` · ${rounds.length} response${rounds.length > 1 ? "s" : ""} sent` : ""}</span>
        </summary>
        <div className="space-y-4 px-4 pb-4 text-sm">
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Timeline</div>
            <ol className="space-y-1.5">
              {(trail?.events ?? []).map((e, i) =>
                e.type === "offer" ? (
                  <li key={i} className="text-xs">
                    <span className="font-medium text-brand-800">{e.versionNo === 1 ? "First quote" : `Revised quote v${e.versionNo}`}</span> — {e.unitRate !== null ? `${inr(e.unitRate)}/${rfq.unit}` : "rate —"}, landed {e.landedCost !== null ? inr(e.landedCost, false) : "—"}
                    <span className="text-muted"> · {fmtDateTime(e.at)}{e.source === "BUYER_ENTRY" ? " · entered by buyer" : ""}</span>
                  </li>
                ) : (
                  <li key={i} className="text-xs">
                    <span className="font-medium text-amber-800">Our response #{e.roundNo}</span>
                    <span className="text-muted"> · {e.by} · {fmtDateTime(e.at)}{e.sent ? " · emailed" : " · email not sent"}</span>
                    <div className="ml-3 text-muted">
                      {e.fields.filter((f) => f.status !== "ACCEPTED" || f.comment).map((f) => `${f.label}: ${RESPONSE_TEXT[f.status]}${f.counter ? ` ${f.counter}` : ""}${f.comment ? ` (“${f.comment}”)` : ""}`).join(" · ") || "Everything accepted"}
                      {e.message ? ` — “${e.message}”` : ""}
                    </div>
                  </li>
                ),
              )}
            </ol>
          </div>
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Documents</div>
            <ul className="space-y-1">
              {v.quotation!.versions.map((ver) => (
                <li key={ver.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <strong>v{ver.versionNo}</strong> {fmtDate(ver.submittedAt)} · {ver.method.toLowerCase()}
                  {ver.id === a?.id && <Badge tone="brand">current</Badge>}
                  {ver.docs.length ? ver.docs.map((d) => <a key={d.url} href={d.url} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1"><FileText className="h-3 w-3" />{d.name}</a>) : <span className="text-muted">typed in the form</span>}
                </li>
              ))}
            </ul>
          </div>
          {a && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>AI reading: <StatusBadge status={a.parseStatus} />{a.confidence !== null && ` · ${(a.confidence * 100).toFixed(0)}% confident`}</span>
              {a.parseNotes && <span>· {a.parseNotes}</span>}
              {canManage && (
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" asChild><Link href={`/rfqs/${rfq.id}/review/${a.id}`}>Edit figures</Link></Button>
                  <Button size="sm" variant="ghost" loading={pending} onClick={() => start(async () => { const r = await reparseQuotation(a.id); if (!r.ok) return void toast.error(r.error); toast.success("Quotation read again"); router.refresh(); })}>
                    <RotateCw className="h-3.5 w-3.5" /> Read again
                  </Button>
                </span>
              )}
            </div>
          )}
        </div>
      </details>
    </Card>
  );
}

function Change({ v }: { v: number | null }) {
  if (v === null || Math.abs(v) < 0.05) return <span className="text-xs text-muted">(no change)</span>;
  return v < 0 ? (
    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-success"><TrendingDown className="h-3.5 w-3.5" />{Math.abs(v).toFixed(1)}% lower</span>
  ) : (
    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-danger"><TrendingUp className="h-3.5 w-3.5" />{v.toFixed(1)}% higher</span>
  );
}
