"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, ExternalLink, MailPlus, Clock, MessageSquare, MessageCircle, XCircle, ClipboardEdit, CheckCircle2, KeyRound } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, Badge, StatusBadge, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Textarea, Select } from "@/components/ui/form";
import { resendRfqEmail, regenerateVendorLink, extendDeadline, cancelRfq, enterQuotationForVendor, decideApproval } from "@/server/actions/rfq";
import { fmtDateTime, inr } from "@/lib/utils";
import { Comparison, type ComparisonProps } from "./comparison";
import { QuotationsTab, type Trail } from "./quotations-tab";

export type VendorRow = {
  id: string;
  vendorId: string;
  name: string;
  email: string;
  status: string;
  sentAt: string | null;
  openedAt: string | null;
  respondedAt: string | null;
  declineReason: string | null;
  deadline: string;
  reminders: number;
  distanceKm: number | null;
  lastEmail: { status: string; error: string | null } | null;
  portalLink: string | null;
  linkExpiresAt: string;
  whatsappUrl: string | null;
  quotation: {
    referenceNo: string;
    active: {
      id: string;
      versionNo: number;
      method: string;
      parseStatus: string;
      confidence: number | null;
      parseNotes: string | null;
      unitRate: number | null;
      quantity: number | null;
      gstPercent: number | null;
      freight: number;
      landedCost: number | null;
      statedTotal: number | null;
      totalMismatch: boolean;
      deliveryDate: string | null;
      paymentTerms: string | null;
      validityDays: number | null;
      warranty: string | null;
      deviations: string[];
    } | null;
    versions: { id: string; versionNo: number; method: string; submittedAt: string; landedCost: number | null; parseStatus: string; source: string; docs: { name: string; url: string }[] }[];
  } | null;
};

export type RfqLite = { id: string; number: string; status: string; deadline: string; projectId: string; material: string; unit: string; quantity: number; deliveryAddress: string; notes: string | null; createdBy: string; createdAt: string };

export type ApprovalView = {
  id: string;
  status: string;
  amount: number;
  selected: string;
  selectedVendorId: string | null;
  recommended: string;
  isOverride: boolean;
  overrideReason: string | null;
  split: { vendorId: string; quantity: number; name: string }[] | null;
  note: string | null;
  requestedBy: string;
  createdAt: string;
  steps: { id: string; level: number; label: string; approver: string; status: string; comment: string | null; decidedAt: string | null }[];
};

const OPEN = ["SENT", "PARTIALLY_RESPONDED", "CLOSED"];
/** The vendor's link no longer accepts quotations in these states, so a negotiation round couldn't be answered. */
const CLOSED_FOR_NEGOTIATION = ["AWAITING_APPROVAL", "APPROVED", "ORDERED", "CANCELLED"];
/** Old tab names (bookmarks, email links) → current tabs. */
const TAB_ALIAS: Record<string, string> = { negotiation: "quotations" };

export function RfqDetail(p: {
  tab: string;
  rfq: RfqLite;
  vendors: VendorRow[];
  comparison: Omit<ComparisonProps, "rfq" | "vendors" | "canManage">;
  approvals: ApprovalView[];
  canManage: boolean;
  canDecide: boolean;
  audit: { id: string; at: string; actor: string; action: string; entity: string }[];
  trails: Trail[];
}) {
  const [tab, setTab] = React.useState(TAB_ALIAS[p.tab] ?? p.tab);
  const responded = p.vendors.filter((v) => v.quotation).length;
  const review = p.vendors.filter((v) => v.quotation?.active?.parseStatus === "NEEDS_REVIEW").length;
  const pendingApproval = p.approvals.some((a) => a.status === "PENDING");
  const canNegotiate = p.canManage && !CLOSED_FOR_NEGOTIATION.includes(p.rfq.status);
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList>
        <TabsTrigger value="vendors">1. Vendors ({p.vendors.length})</TabsTrigger>
        <TabsTrigger value="quotations">
          2. Quotations ({responded}){review ? <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{review} to check</span> : null}
        </TabsTrigger>
        <TabsTrigger value="comparison">3. Compare</TabsTrigger>
        <TabsTrigger value="approval">
          4. Approval{pendingApproval ? <span className="ml-1 inline-block h-2 w-2 rounded-full bg-warning align-middle" aria-label="pending" /> : null}
        </TabsTrigger>
        <TabsTrigger value="activity">Activity</TabsTrigger>
      </TabsList>
      <TabsContent value="vendors">
        <VendorsTab rfq={p.rfq} vendors={p.vendors} canManage={p.canManage} canNegotiate={canNegotiate} onRespond={() => setTab("quotations")} />
      </TabsContent>
      <TabsContent value="quotations">
        <QuotationsTab rfq={p.rfq} vendors={p.vendors} trails={p.trails} canManage={p.canManage} canNegotiate={canNegotiate} />
      </TabsContent>
      <TabsContent value="comparison">
        <Comparison {...p.comparison} rfq={p.rfq} vendors={p.vendors} canManage={p.canManage} />
      </TabsContent>
      <TabsContent value="approval">
        <ApprovalTab approvals={p.approvals} canDecide={p.canDecide} vendors={p.vendors} />
      </TabsContent>
      <TabsContent value="activity">
        <Card>
          <ul className="divide-y divide-border text-sm">
            {p.audit.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="w-40 text-xs text-muted">{fmtDateTime(a.at)}</span>
                <span className="font-medium text-brand-800">{a.actor}</span>
                <span>{a.action.replace(/_/g, " ").toLowerCase()}</span>
                <Badge>{a.entity}</Badge>
              </li>
            ))}
          </ul>
          {!p.audit.length && <EmptyState title="No activity yet" />}
        </Card>
      </TabsContent>
    </Tabs>
  );
}

function useAct() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      toast.success(msg);
      after?.();
      router.refresh();
    });
  return { pending, act };
}

/** The latest thing that happened with this vendor, in plain words. */
function progress(v: VendorRow) {
  if (v.status === "DECLINED") return v.declineReason ? `Declined: ${v.declineReason}` : "Declined";
  if (v.respondedAt) return `Quote received ${fmtDateTime(v.respondedAt)}`;
  if (v.openedAt) return `Opened the link ${fmtDateTime(v.openedAt)}`;
  if (v.sentAt) return `Email sent ${fmtDateTime(v.sentAt)}`;
  return "Not sent yet";
}

const linkBtn = "inline-flex items-center gap-1 text-muted hover:text-brand-600";

function VendorsTab({ rfq, vendors, canManage, canNegotiate, onRespond }: { rfq: RfqLite; vendors: VendorRow[]; canManage: boolean; canNegotiate: boolean; onRespond: () => void }) {
  const { pending, act } = useAct();
  const [regen, setRegen] = React.useState<VendorRow | null>(null);
  const [regenResend, setRegenResend] = React.useState(true);
  const [extend, setExtend] = React.useState(false);
  const [enter, setEnter] = React.useState<VendorRow | null>(null);
  const [cancel, setCancel] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const open = OPEN.includes(rfq.status);
  const quoted = vendors.filter((v) => v.quotation).length;
  return (
    <Card
      title={
        <div>
          <div className="font-semibold text-brand-800">{quoted} of {vendors.length} vendors have sent a quote</div>
          <div className="text-xs font-normal text-muted">Quotes due by {fmtDateTime(rfq.deadline)}</div>
        </div>
      }
      actions={
        canManage &&
        open && (
          <>
            <Button size="sm" variant="secondary" onClick={() => setExtend(true)}><Clock className="h-4 w-4" /> Extend deadline</Button>
            <Button size="sm" variant="ghost" onClick={() => setCancel(true)}><XCircle className="h-4 w-4" /> Cancel RFQ</Button>
          </>
        )
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="th">Vendor</th>
              <th className="th">Progress</th>
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {vendors.map((v) => (
              <tr key={v.id} className="align-top">
                <td className="td">
                  <Link href={`/vendors/${v.vendorId}`} className="font-medium text-brand-800 hover:underline">{v.name}</Link>
                  <div className="text-xs text-muted">{v.email || "no email"}{v.distanceKm !== null ? ` · ${Math.round(v.distanceKm)} km away` : ""}</div>
                  {v.portalLink && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" title={`Link valid till ${fmtDateTime(v.linkExpiresAt)}`}>
                      <span className="text-muted">Vendor link:</span>
                      <a href={v.portalLink} target="_blank" rel="noreferrer" className={linkBtn}><ExternalLink className="h-3 w-3" /> Open</a>
                      <button onClick={() => { navigator.clipboard.writeText(v.portalLink!); toast.success("Vendor link copied"); }} className={linkBtn}><Copy className="h-3 w-3" /> Copy</button>
                      {v.whatsappUrl && <a href={v.whatsappUrl} target="_blank" rel="noreferrer" className={linkBtn}><MessageCircle className="h-3 w-3" /> WhatsApp</a>}
                      {canManage && v.status !== "DECLINED" && <button onClick={() => setRegen(v)} className={linkBtn}><KeyRound className="h-3 w-3" /> New link</button>}
                    </div>
                  )}
                </td>
                <td className="td">
                  <StatusBadge status={v.status} />
                  <div className="mt-0.5 text-xs text-muted">
                    {progress(v)}
                    {v.reminders > 0 && !v.respondedAt && ` · ${v.reminders} reminder${v.reminders > 1 ? "s" : ""} sent`}
                    {v.deadline !== rfq.deadline && ` · due ${fmtDateTime(v.deadline)}`}
                  </div>
                  {v.lastEmail?.status === "FAILED" && <div className="text-xs text-danger">Email failed: {v.lastEmail.error}</div>}
                </td>
                <td className="td">
                  {canManage && (
                    <div className="flex flex-wrap justify-end gap-1">
                      {v.quotation && canNegotiate && v.status === "RESPONDED" && (
                        <Button size="sm" variant="secondary" onClick={onRespond}><MessageSquare className="h-4 w-4" /> Respond to quote</Button>
                      )}
                      {["QUEUED", "FAILED", "SENT", "OPENED", "NO_RESPONSE"].includes(v.status) && (
                        <Button size="sm" variant="ghost" loading={pending} onClick={() => act(() => resendRfqEmail(v.id), `Email re-sent to ${v.name}`)}><MailPlus className="h-4 w-4" /> Resend email</Button>
                      )}
                      {open && v.status !== "DECLINED" && (
                        <Button size="sm" variant="ghost" onClick={() => setEnter(v)} title="Record a quotation received by email or phone"><ClipboardEdit className="h-4 w-4" /> Enter quote</Button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={!!regen}
        onOpenChange={(o) => !o && setRegen(null)}
        title={`Issue a new link for ${regen?.name}?`}
        description="The current link stops working immediately (use this if it was forwarded to the wrong person). Quotations already submitted are kept."
        confirmLabel="Issue new link"
        loading={pending}
        onConfirm={() =>
          act(async () => {
            const r = await regenerateVendorLink(regen!.id, regenResend);
            if (r.ok) await navigator.clipboard.writeText(r.data.link).catch(() => undefined);
            return r;
          }, regenResend ? "New link issued, emailed and copied" : "New link issued and copied", () => setRegen(null))
        }
      >
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={regenResend} onChange={(e) => setRegenResend(e.target.checked)} className="h-4 w-4 accent-brand-600" /> Email the new link to the vendor</label>
      </ConfirmDialog>
      <Dialog open={extend} onOpenChange={setExtend}>
        <DialogContent title="Extend quotation deadline" description="All vendors who have not declined are emailed the new deadline; reminders restart.">
          <form action={(fd) => act(() => extendDeadline(rfq.id, new Date(String(fd.get("deadline"))).toISOString()), "Deadline extended", () => setExtend(false))} className="space-y-3">
            <Field label="New deadline"><Input type="datetime-local" name="deadline" required /></Field>
            <div className="flex justify-end"><Button type="submit" loading={pending}>Extend & notify</Button></div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={!!enter} onOpenChange={(o) => !o && setEnter(null)}>
        <DialogContent title={`Enter quotation for ${enter?.name}`} description="Paste the quotation received by email or phone. It is read and compared like a portal submission (marked as entered by buyer).">
          <form action={(fd) => { fd.set("rfqVendorId", enter!.id); act(() => enterQuotationForVendor(fd), "Quotation recorded and read", () => setEnter(null)); }} className="space-y-3">
            <Textarea name="text" rows={8} placeholder={"Rate: Rs. 372 per bag\nGST @ 28%\nFreight: Rs. 8,000\nDelivery within 3 days\nPayment: 30 days credit\nValidity: 15 days"} required />
            <div className="flex justify-end"><Button type="submit" loading={pending}>Save quotation</Button></div>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={cancel} onOpenChange={setCancel} title="Cancel this RFQ?" description="Vendors can no longer submit quotations. Pending approvals are cancelled." confirmLabel="Cancel RFQ" danger loading={pending} onConfirm={() => act(() => cancelRfq(rfq.id, reason), "RFQ cancelled", () => setCancel(false))}>
        <Field label="Reason"><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </ConfirmDialog>
    </Card>
  );
}

function ApprovalTab({ approvals, canDecide, vendors }: { approvals: ApprovalView[]; canDecide: boolean; vendors: VendorRow[] }) {
  const { pending, act } = useAct();
  const [mode, setMode] = React.useState<"APPROVE" | "CHOOSE_OTHER" | "REJECT" | "RE_RFQ" | null>(null);
  const [comment, setComment] = React.useState("");
  const [vendorId, setVendorId] = React.useState("");
  if (!approvals.length) return <Card><EmptyState title="Not sent for approval yet" description="Use “Send for approval” on the Compare tab once you are happy with the recommendation." /></Card>;
  return (
    <div className="space-y-4">
      {approvals.map((a) => (
        <Card key={a.id} title={<div className="flex items-center gap-2"><span className="font-semibold">Approval request</span><StatusBadge status={a.status} /></div>} actions={<span className="text-xs text-muted">Requested by {a.requestedBy} · {fmtDateTime(a.createdAt)}</span>}>
          <div className="grid gap-4 lg:grid-cols-2">
            <dl className="grid grid-cols-[150px_1fr] gap-y-2 text-sm">
              <dt className="text-muted">Selected vendor</dt>
              <dd className="font-semibold text-brand-800">{a.split ? a.split.map((s) => `${s.name} (${s.quantity})`).join(" + ") : a.selected} {a.isOverride && !a.split ? <Badge tone="warning">differs from recommendation</Badge> : <Badge tone="success">recommended</Badge>}</dd>
              <dt className="text-muted">Recommended</dt>
              <dd>{a.recommended}</dd>
              <dt className="text-muted">Amount (landed)</dt>
              <dd className="font-semibold">{inr(a.amount)}</dd>
              {a.overrideReason && (<><dt className="text-muted">Override reason</dt><dd>{a.overrideReason}</dd></>)}
              {a.note && (<><dt className="text-muted">Note</dt><dd>{a.note}</dd></>)}
            </dl>
            <ol className="space-y-2">
              {a.steps.map((s) => (
                <li key={s.id} className="flex items-start gap-3 rounded-lg border border-border p-2 text-sm">
                  {s.status === "APPROVED" ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-success" /> : s.status === "PENDING" ? <Clock className="mt-0.5 h-4 w-4 text-warning" /> : <XCircle className="mt-0.5 h-4 w-4 text-danger" />}
                  <div>
                    <div className="font-medium">L{s.level} · {s.label} — {s.approver}</div>
                    <div className="text-xs text-muted"><StatusBadge status={s.status} /> {s.decidedAt && fmtDateTime(s.decidedAt)} {s.comment && `· “${s.comment}”`}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          {a.status === "PENDING" && canDecide && (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
              <Button onClick={() => setMode("APPROVE")}><CheckCircle2 className="h-4 w-4" /> Approve {a.isOverride ? "selection" : "recommended"}</Button>
              <Button variant="secondary" onClick={() => setMode("CHOOSE_OTHER")}>Choose another vendor</Button>
              <Button variant="secondary" onClick={() => setMode("RE_RFQ")}>Re-RFQ</Button>
              <Button variant="danger" onClick={() => setMode("REJECT")}>Reject</Button>
            </div>
          )}
          <ConfirmDialog
            open={!!mode}
            onOpenChange={(o) => !o && setMode(null)}
            title={mode === "APPROVE" ? "Approve and create the PO?" : mode === "CHOOSE_OTHER" ? "Approve a different vendor" : mode === "REJECT" ? "Reject this request?" : "Send back for a new RFQ?"}
            description={mode === "APPROVE" ? "If this is the final approval level, a purchase order is generated automatically." : "A reason is mandatory and is recorded in the audit trail."}
            confirmLabel={mode === "REJECT" ? "Reject" : mode === "RE_RFQ" ? "Re-RFQ" : "Approve"}
            danger={mode === "REJECT"}
            loading={pending}
            onConfirm={() => act(() => decideApproval({ requestId: a.id, decision: mode!, vendorId: vendorId || undefined, comment }), "Decision recorded", () => { setMode(null); setComment(""); })}
          >
            {mode === "CHOOSE_OTHER" && (
              <Field label="Vendor" className="mb-3">
                <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                  <option value="">Choose…</option>
                  {vendors.filter((v) => v.quotation?.active?.landedCost && v.vendorId !== a.selectedVendorId).map((v) => <option key={v.vendorId} value={v.vendorId}>{v.name} — {inr(v.quotation!.active!.landedCost, false)}</option>)}
                </Select>
              </Field>
            )}
            <Field label={mode === "APPROVE" ? "Comment (optional)" : "Reason (required)"}>
              <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
          </ConfirmDialog>
        </Card>
      ))}
    </div>
  );
}
