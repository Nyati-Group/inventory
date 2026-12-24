// Field-wise negotiation with vendors on a quotation: the buyer accepts, rejects or counters each quoted field
// (rate, freight, GST, delivery, payment terms…) with a comment. Each round is stored and emailed to the vendor;
// the vendor answers with a revised quotation through the same portal link. The trail = versions + rounds.

import { db } from "../db";
import { num, inr, fmtDate } from "../utils";
import { rfqLinkExpiry } from "../vendor-links";
import { audit } from "../audit";
import { esc } from "../email/templates";
import { emailRfqVendor } from "./rfq";
import type { SessionUser } from "../auth";
import { buildFieldTrail } from "../field-trail";

export type FieldStatus = "ACCEPTED" | "REJECTED" | "COUNTER";
export interface RoundField {
  key: string;
  label: string;
  quoted: string;
  status: FieldStatus;
  counter?: string | null;
  comment?: string | null;
}

type Version = {
  unitRate: number | null;
  quantity: number | null;
  gstPercent: number | null;
  freight: number;
  loading: number;
  otherCharges: number;
  deliveryDate: Date | null;
  deliveryDays: number | null;
  paymentTerms: string | null;
  creditDays: number | null;
  validityDays: number | null;
  warranty: string | null;
  landedCost: number | null;
};

/** The negotiable fields of a quotation version, formatted for display. */
export function quotedFields(v: Version, unit: string) {
  const charges = num(v.freight) + num(v.loading) + num(v.otherCharges);
  return [
    { key: "unitRate", label: `Rate (₹/${unit})`, quoted: v.unitRate !== null ? inr(num(v.unitRate)) : "—", raw: v.unitRate },
    { key: "quantity", label: "Quantity", quoted: v.quantity !== null ? `${num(v.quantity)} ${unit}` : "—", raw: v.quantity },
    { key: "gstPercent", label: "GST %", quoted: v.gstPercent !== null ? `${num(v.gstPercent)}%` : "—", raw: v.gstPercent },
    { key: "freight", label: "Freight / loading / other charges", quoted: inr(charges, false), raw: charges },
    { key: "delivery", label: "Delivery", quoted: v.deliveryDate ? fmtDate(v.deliveryDate) : v.deliveryDays ? `${v.deliveryDays} days` : "—", raw: v.deliveryDate?.toISOString() ?? v.deliveryDays },
    {
      key: "paymentTerms",
      label: "Payment terms",
      // Don't repeat "30 days credit" when the terms already say it.
      quoted: [v.paymentTerms, v.creditDays && !new RegExp(`\\b${v.creditDays}\\s*days?`, "i").test(v.paymentTerms ?? "") ? `${v.creditDays} days credit` : null].filter(Boolean).join(" · ") || "—",
      raw: v.paymentTerms,
    },
    { key: "validityDays", label: "Validity", quoted: v.validityDays ? `${v.validityDays} days` : "—", raw: v.validityDays },
    { key: "warranty", label: "Warranty / guarantee", quoted: v.warranty || "—", raw: v.warranty },
  ];
}

/** Email body: only the items the vendor has to revise in a table; agreed items in one line. */
function fieldsTable(fields: RoundField[]) {
  const td = "padding:8px 10px;border:1px solid #E2E8F0;font-size:13px;vertical-align:top";
  const th = `${td};background:#E6EEF5;color:#112C49;text-align:left`;
  const tone: Record<FieldStatus, [string, string]> = { ACCEPTED: ["Accepted", "#15803D"], REJECTED: ["Not acceptable", "#B91C1C"], COUNTER: ["Our counter-offer", "#B45309"] };
  const open = fields.filter((f) => f.status !== "ACCEPTED");
  const agreed = fields.filter((f) => f.status === "ACCEPTED" && f.quoted !== "—");
  const table = open.length
    ? `<p style="margin:8px 0 4px;font-weight:600">Please revise ${open.length === 1 ? "this item" : `these ${open.length} items`}:</p>
<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 12px">
<tr><th style="${th}">Item</th><th style="${th}">Your quote</th><th style="${th}">Our response</th><th style="${th}">Comment</th></tr>
${open
  .map(
    (f) =>
      `<tr><td style="${td};font-weight:600">${esc(f.label)}</td><td style="${td}">${esc(f.quoted)}</td><td style="${td};color:${tone[f.status][1]};font-weight:600">${tone[f.status][0]}${f.status === "COUNTER" && f.counter ? `: ${esc(f.counter)}` : ""}</td><td style="${td}">${esc(f.comment ?? "")}</td></tr>`,
  )
  .join("")}
</table>`
    : "";
  const ok = agreed.length
    ? `<p style="margin:0 0 16px;font-size:13px;color:#15803D"><strong>Agreed — no change needed:</strong> ${agreed.map((f) => `${esc(f.label)} ${esc(f.quoted)}`).join(" · ")}</p>`
    : "";
  return table + ok + (open.length ? `<p style="margin:0 0 16px;font-size:13px">Open the link below — you only need to fill in the items above.</p>` : "");
}

/** Record a negotiation round and email it to the vendor (reopens the vendor's link for 48 h if the deadline passed). */
export async function sendNegotiationRound(user: SessionUser, rfqVendorId: string, fields: RoundField[], message: string) {
  const rv = await db.rFQVendor.findUniqueOrThrow({ where: { id: rfqVendorId }, include: { quotation: { include: { activeVersion: true } }, rfq: true } });
  const active = rv.quotation?.activeVersion;
  if (!active) throw new Error("This vendor has not submitted a quotation yet");
  if (["AWAITING_APPROVAL", "APPROVED", "ORDERED", "CANCELLED"].includes(rv.rfq.status))
    throw new Error("This RFQ is past negotiation — the vendor can no longer revise. Reject the approval (Re-RFQ) to negotiate again.");
  // Accepting everything is allowed: it closes the negotiation and tells the vendor the terms are agreed.
  const changed = fields.filter((f) => f.status !== "ACCEPTED");
  for (const f of fields) {
    if (f.status === "COUNTER" && !f.counter?.trim()) throw new Error(`Enter your counter-offer for "${f.label}"`);
    if (f.status === "REJECTED" && !f.comment?.trim()) throw new Error(`Add a comment explaining why "${f.label}" is not acceptable`);
  }
  const roundNo = (await db.negotiationRound.count({ where: { rfqVendorId } })) + 1;
  const round = await db.negotiationRound.create({
    data: {
      rfqId: rv.rfqId,
      rfqVendorId,
      vendorId: rv.vendorId,
      roundNo,
      versionId: active.id,
      versionNo: active.versionNo,
      fields: fields.map((f) => ({ key: f.key, label: f.label, quoted: f.quoted, status: f.status, counter: f.counter?.trim() || null, comment: f.comment?.trim() || null })) as never,
      message: message.trim() || null,
      createdById: user.id,
      createdByName: user.name,
    },
  });
  if (rv.deadline < new Date(Date.now() + 24 * 3600_000)) {
    const d = new Date(Date.now() + 48 * 3600_000);
    await db.rFQVendor.update({ where: { id: rv.id }, data: { deadline: d, tokenExpiresAt: rfqLinkExpiry(d) } });
  }
  const log = await emailRfqVendor(rv.id, "negotiation", undefined, {
    message: message.trim() || undefined,
    html: fieldsTable(fields),
    discriminator: `round-${round.id}`,
    agreed: !changed.length,
  });
  await db.negotiationRound.update({ where: { id: round.id }, data: { sentToVendor: !!log && log.status === "SENT" } });
  await audit(user, "RFQVendor", rv.id, "NEGOTIATION_SENT", { after: { roundNo, fields: changed.map((f) => `${f.label}: ${f.status}${f.counter ? ` ${f.counter}` : ""}`), message }, projectId: rv.rfq.projectId });
  return { round, emailed: !!log, emailStatus: log?.status ?? "NO_EMAIL" };
}

/** Latest round's field responses for the vendor portal (so the vendor sees what to revise). */
export async function latestRoundForVendor(rfqVendorId: string) {
  const r = await db.negotiationRound.findFirst({ where: { rfqVendorId }, orderBy: { createdAt: "desc" } });
  return r ? { roundNo: r.roundNo, versionNo: r.versionNo, createdAt: r.createdAt.toISOString(), message: r.message, fields: r.fields as unknown as RoundField[] } : null;
}

export type TrailEvent =
  | { type: "offer"; at: string; versionNo: number; source: string; unitRate: number | null; landedCost: number | null; fields: { key: string; label: string; quoted: string }[] }
  | { type: "round"; at: string; roundNo: number; versionNo: number | null; by: string; message: string | null; fields: RoundField[]; sent: boolean };

/** Negotiation trail per vendor: first offer → buyer's rounds → vendor's revisions, and the change from first to latest offer. */
export async function negotiationTrail(rfqId: string) {
  const [rvs, rounds, item] = await Promise.all([
    db.rFQVendor.findMany({
      where: { rfqId, quotation: { isNot: null } },
      include: { vendor: { select: { name: true } }, quotation: { include: { versions: { orderBy: { versionNo: "asc" } } } } },
    }),
    db.negotiationRound.findMany({ where: { rfqId }, orderBy: { createdAt: "asc" } }),
    db.rFQItem.findFirst({ where: { rfqId }, select: { unit: true, quantity: true } }),
  ]);
  const unit = item?.unit ?? "unit";
  return rvs
    .filter((rv) => rv.quotation?.versions.length)
    .map((rv) => {
      const versions = rv.quotation!.versions;
      const events: TrailEvent[] = [
        ...versions.map((v) => ({
          type: "offer" as const,
          at: v.submittedAt.toISOString(),
          versionNo: v.versionNo,
          source: v.source,
          unitRate: v.unitRate,
          landedCost: v.landedCost,
          fields: quotedFields(v, unit).map(({ key, label, quoted }) => ({ key, label, quoted })),
        })),
        ...rounds
          .filter((r) => r.rfqVendorId === rv.id)
          .map((r) => ({ type: "round" as const, at: r.createdAt.toISOString(), roundNo: r.roundNo, versionNo: r.versionNo, by: r.createdByName ?? "Buyer", message: r.message, fields: r.fields as unknown as RoundField[], sent: r.sentToVendor })),
      ].sort((a, b) => a.at.localeCompare(b.at));
      const first = versions[0];
      const last = versions[versions.length - 1];
      const pctChange = (a: number | null, b: number | null) => (a && b ? ((b - a) / a) * 100 : null);
      const active = versions.find((v) => v.id === rv.quotation!.activeVersionId) ?? last;
      return {
        rfqVendorId: rv.id,
        vendorId: rv.vendorId,
        vendor: rv.vendor.name,
        status: rv.status,
        deadline: rv.deadline.toISOString(),
        rounds: rounds.filter((r) => r.rfqVendorId === rv.id).length,
        versions: versions.length,
        first: { unitRate: first.unitRate, landedCost: first.landedCost, at: first.submittedAt.toISOString() },
        latest: { unitRate: last.unitRate, landedCost: last.landedCost, at: last.submittedAt.toISOString(), versionNo: last.versionNo },
        rateChangePct: pctChange(first.unitRate, last.unitRate),
        landedChangePct: pctChange(first.landedCost, last.landedCost),
        saving: first.landedCost && last.landedCost ? first.landedCost - last.landedCost : null,
        activeFields: quotedFields(active, unit),
        fieldTrail: buildFieldTrail(events),
        // Only when we asked for a change — an "everything accepted" round needs nothing from the vendor.
        awaitingRevision: rounds.some((r) => r.rfqVendorId === rv.id && r.createdAt > last.submittedAt && (r.fields as unknown as RoundField[]).some((f) => f.status !== "ACCEPTED")),
        events,
      };
    })
    .sort((a, b) => (a.latest.landedCost ?? Infinity) - (b.latest.landedCost ?? Infinity));
}
