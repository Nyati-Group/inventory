"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MessageSquare, ArrowRight, Send, FileCheck2, TrendingDown, TrendingUp } from "lucide-react";
import { Card, Badge, EmptyState, StatusBadge } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { sendNegotiation } from "@/server/actions/rfq";
import { cn, fmtDateTime, inr } from "@/lib/utils";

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
  events: (Offer | Round)[];
};

const STATUS_LABEL: Record<FieldStatus, string> = { ACCEPTED: "Accept", REJECTED: "Not acceptable", COUNTER: "Counter-offer" };
const STATUS_TONE: Record<FieldStatus, "success" | "danger" | "warning"> = { ACCEPTED: "success", REJECTED: "danger", COUNTER: "warning" };

function Pct({ v }: { v: number | null }) {
  if (v === null || Math.abs(v) < 0.05) return <span className="text-muted">no change</span>;
  return v < 0 ? (
    <span className="inline-flex items-center gap-0.5 font-semibold text-success"><TrendingDown className="h-3.5 w-3.5" />{Math.abs(v).toFixed(1)}% lower</span>
  ) : (
    <span className="inline-flex items-center gap-0.5 font-semibold text-danger"><TrendingUp className="h-3.5 w-3.5" />{v.toFixed(1)}% higher</span>
  );
}

export function NegotiationTab({ trails, unit, canNegotiate }: { trails: Trail[]; unit: string; canNegotiate: boolean }) {
  const [open, setOpen] = React.useState<Trail | null>(null);
  const [expanded, setExpanded] = React.useState<string | null>(trails[0]?.rfqVendorId ?? null);
  if (!trails.length) return <EmptyState title="No quotations to negotiate yet" description="Once vendors submit quotations you can accept, reject or counter each field here, and follow the trail of offers." />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Accept, reject or counter each quoted field with a comment — e.g. accept the price but not the payment terms. The vendor gets the field-wise response by email and revises through the same link. The trail shows how the offer moved from the first quote to now.</p>
      {trails.map((t) => (
        <Card key={t.rfqVendorId} bodyClassName="p-0">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <button className="text-left" onClick={() => setExpanded(expanded === t.rfqVendorId ? null : t.rfqVendorId)}>
              <div className="font-semibold text-brand-800">{t.vendor}</div>
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                <StatusBadge status={t.status} /> {t.versions} offer{t.versions > 1 ? "s" : ""} · {t.rounds} round{t.rounds === 1 ? "" : "s"}
                {t.awaitingRevision && <Badge tone="warning">Awaiting vendor revision</Badge>}
              </div>
            </button>
            <div className="text-sm">
              <div className="text-xs text-muted">Initially approached</div>
              <div className="tabular-nums">{t.first.unitRate !== null ? `${inr(t.first.unitRate)}/${unit}` : "—"} <span className="text-xs text-muted">· landed {t.first.landedCost !== null ? inr(t.first.landedCost, false) : "—"}</span></div>
            </div>
            <ArrowRight className="h-4 w-4 text-muted" />
            <div className="text-sm">
              <div className="text-xs text-muted">Now wants (v{t.latest.versionNo})</div>
              <div className="font-semibold tabular-nums">{t.latest.unitRate !== null ? `${inr(t.latest.unitRate)}/${unit}` : "—"} <span className="text-xs font-normal text-muted">· landed {t.latest.landedCost !== null ? inr(t.latest.landedCost, false) : "—"}</span></div>
            </div>
            <div className="text-sm">
              <div className="text-xs text-muted">Change</div>
              <div><Pct v={t.rateChangePct} />{t.saving !== null && t.saving > 0 && <span className="ml-1 text-xs text-success">(saves {inr(t.saving, false)})</span>}</div>
            </div>
            {canNegotiate && (
              <Button size="sm" className="ml-auto" onClick={() => setOpen(t)}><MessageSquare className="h-4 w-4" /> Negotiate</Button>
            )}
          </div>
          {expanded === t.rfqVendorId && (
            <ol className="relative space-y-3 border-t border-border px-4 py-4">
              {t.events.map((e, i) => (
                <li key={i} className="flex gap-3">
                  <div className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full", e.type === "offer" ? "bg-brand-100 text-brand-700" : "bg-amber-100 text-amber-700")}>
                    {e.type === "offer" ? <FileCheck2 className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    {e.type === "offer" ? (
                      <>
                        <div className="text-sm font-medium text-brand-800">
                          {e.versionNo === 1 ? "First offer" : `Revised offer v${e.versionNo}`} — {e.unitRate !== null ? `${inr(e.unitRate)}/${unit}` : "rate —"}, landed {e.landedCost !== null ? inr(e.landedCost, false) : "—"}
                          <span className="ml-2 text-xs font-normal text-muted">{fmtDateTime(e.at)}{e.source === "BUYER_ENTRY" ? " · entered by buyer" : ""}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
                          {e.fields.map((f) => <span key={f.key}>{f.label}: <span className="text-ink">{f.quoted}</span></span>)}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-sm font-medium text-amber-800">
                          Round {e.roundNo} — our response to v{e.versionNo ?? "?"}
                          <span className="ml-2 text-xs font-normal text-muted">{fmtDateTime(e.at)} · {e.by}{e.sent ? " · emailed" : " · email not sent"}</span>
                        </div>
                        <table className="mt-1 w-full max-w-3xl text-xs">
                          <tbody>
                            {e.fields.map((f) => (
                              <tr key={f.key} className="border-b border-border last:border-0">
                                <td className="py-1 pr-2 font-medium">{f.label}</td>
                                <td className="py-1 pr-2 text-muted">{f.quoted}</td>
                                <td className="py-1 pr-2"><Badge tone={STATUS_TONE[f.status]}>{STATUS_LABEL[f.status]}{f.status === "COUNTER" && f.counter ? `: ${f.counter}` : ""}</Badge></td>
                                <td className="py-1 text-muted">{f.comment}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {e.message && <p className="mt-1 text-xs italic text-muted">“{e.message}”</p>}
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      ))}
      <NegotiateDialog trail={open} onClose={() => setOpen(null)} />
    </div>
  );
}

export function NegotiateDialog({ trail, onClose }: { trail: Trail | null; onClose: () => void }) {
  const router = useRouter();
  const [rows, setRows] = React.useState<RoundField[]>([]);
  const [message, setMessage] = React.useState("");
  const [pending, start] = React.useTransition();
  React.useEffect(() => {
    if (!trail) return;
    setRows(trail.activeFields.map((f) => ({ ...f, status: "ACCEPTED" as FieldStatus, counter: "", comment: "" })));
    setMessage("");
  }, [trail]);
  const set = (i: number, patch: Partial<RoundField>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <Dialog open={!!trail} onOpenChange={(o) => !o && onClose()}>
      {trail && (
        <DialogContent title={`Negotiate with ${trail.vendor}`} description={`Respond to each field of quotation v${trail.latest.versionNo}. The vendor receives this table by email and can revise through the same secure link (reopened for 48 h if needed).`} wide>
          <div className="space-y-3">
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr><th className="th">Field</th><th className="th">Vendor quoted</th><th className="th w-44">Our response</th><th className="th">Counter-offer</th><th className="th">Comment to vendor</th></tr>
                </thead>
                <tbody>
                  {rows.map((f, i) => (
                    <tr key={f.key} className={cn(f.status === "REJECTED" && "bg-red-50/50", f.status === "COUNTER" && "bg-amber-50/50")}>
                      <td className="td font-medium">{f.label}</td>
                      <td className="td">{f.quoted}</td>
                      <td className="td">
                        <Select value={f.status} onChange={(e) => set(i, { status: e.target.value as FieldStatus })} aria-label={`Response for ${f.label}`}>
                          <option value="ACCEPTED">Accept</option>
                          <option value="REJECTED">Not acceptable</option>
                          <option value="COUNTER">Counter-offer</option>
                        </Select>
                      </td>
                      <td className="td"><Input value={f.counter ?? ""} onChange={(e) => set(i, { counter: e.target.value })} disabled={f.status !== "COUNTER"} placeholder={f.status === "COUNTER" ? "e.g. ₹355 / 45 days credit" : ""} aria-label={`Counter for ${f.label}`} /></td>
                      <td className="td"><Input value={f.comment ?? ""} onChange={(e) => set(i, { comment: e.target.value })} placeholder={f.status === "REJECTED" ? "Required — why not acceptable" : "Optional"} aria-label={`Comment for ${f.label}`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Field label="Message to the vendor (optional)">
              <Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. We can award the full quantity if you match the counter-offer by Friday." />
            </Field>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted">{rows.filter((r) => r.status === "ACCEPTED").length} accepted · {rows.filter((r) => r.status === "REJECTED").length} not acceptable · {rows.filter((r) => r.status === "COUNTER").length} countered</span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={onClose}>Cancel</Button>
                <Button
                  loading={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await sendNegotiation({ rfqVendorId: trail.rfqVendorId, fields: rows, message });
                      if (!r.ok) return void toast.error(r.error);
                      r.data.emailStatus === "SENT" ? toast.success(`Round ${r.data.roundNo} sent to ${trail.vendor}`) : toast.warning(`Round ${r.data.roundNo} saved, but the email was not sent (${r.data.emailStatus === "NO_EMAIL" ? "vendor has no email" : r.data.emailStatus}). Share the portal link instead.`);
                      onClose();
                      router.refresh();
                    })
                  }
                >
                  <Send className="h-4 w-4" /> Send to vendor
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
