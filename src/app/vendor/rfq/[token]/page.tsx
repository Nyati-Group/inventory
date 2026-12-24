import { headers } from "next/headers";
import { rfqVendorByToken, portalState, recordOpen } from "@/lib/services/vendor-portal";
import { latestRoundForVendor, negotiationTrail, type RoundField } from "@/lib/services/negotiation";
import { REVISABLE_KEYS } from "@/lib/services/vendor-portal";
import { signedUrl } from "@/lib/storage";
import { num, qty, fmtDate, fmtDateTime } from "@/lib/utils";
import { Card, StatusBadge, Badge } from "@/components/ui/misc";
import { FieldTrailTable } from "@/components/field-trail-table";
import { VendorQuoteForm } from "./quote-form";
import { RevisionForm, type RevisionRow } from "./revision-form";

const numIn = (s: string | null | undefined) => s?.replace(/,/g, "").match(/\d+(?:\.\d+)?/)?.[0] ?? null;
const dateIn = (s: string | null | undefined) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString().slice(0, 10) : null);

type ActiveVersion = { unitRate: number | null; quantity: number | null; gstPercent: number | null; freight: number | null; loading: number | null; otherCharges: number | null; deliveryDate: Date | null; paymentTerms: string | null; validityDays: number | null; warranty: string | null };

/** One "revise this item" row: the vendor's current value pre-filled, and NYATI's counter ready to accept. */
function revisionRow(f: RoundField, v: ActiveVersion, unit: string): RevisionRow {
  const base = { key: f.key, label: f.label, quoted: f.quoted, status: f.status as "REJECTED" | "COUNTER", counter: f.counter ?? null, comment: f.comment ?? null };
  const s = (x: number | null | undefined) => (x === null || x === undefined ? "" : String(x));
  switch (f.key) {
    case "unitRate":
      return { ...base, input: "number", current: s(v.unitRate), counterValue: numIn(f.counter), hint: `₹ per ${unit}, excl. GST` };
    case "quantity":
      return { ...base, input: "number", current: s(v.quantity), counterValue: numIn(f.counter), hint: unit };
    case "gstPercent":
      return { ...base, input: "number", current: s(v.gstPercent), counterValue: numIn(f.counter), hint: "%" };
    case "freight":
      return { ...base, input: "number", current: s((v.freight ?? 0) + (v.loading ?? 0) + (v.otherCharges ?? 0)), counterValue: numIn(f.counter), hint: "₹ total — freight, loading & other charges" };
    case "validityDays":
      return { ...base, input: "number", current: s(v.validityDays), counterValue: numIn(f.counter), hint: "days" };
    case "delivery":
      return { ...base, input: "date", current: v.deliveryDate ? v.deliveryDate.toISOString().slice(0, 10) : "", counterValue: dateIn(f.counter) };
    case "paymentTerms":
      return { ...base, input: "text", current: v.paymentTerms ?? "", counterValue: f.counter ?? null };
    default:
      return { ...base, input: "text", current: v.warranty ?? "", counterValue: f.counter ?? null };
  }
}

export const dynamic = "force-dynamic";

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div className="card mx-auto max-w-lg p-8 text-center">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted">{body}</p>
    </div>
  );
}

export default async function VendorRfqPage({ params }: { params: { token: string } }) {
  const rv = await rfqVendorByToken(params.token);
  if (!rv) return <Notice title="Link not valid" body="This quotation link is not valid. Please use the exact link from the RFQ email, or contact the NYATI procurement team." />;
  const h = headers();
  await recordOpen(rv.id, h.get("x-forwarded-for")?.split(",")[0] ?? null, h.get("user-agent"));
  const state = portalState(rv);
  const item = rv.rfq.items[0];
  const attachments = (rv.rfq.attachments as { name: string; key: string }[]) ?? [];
  const round = await latestRoundForVendor(rv.id);
  const latestVersion = rv.quotation?.versions[0]?.versionNo ?? 0;
  const roundPending = !!round && (round.versionNo ?? 0) >= latestVersion;
  const trail = rv.quotation ? (await negotiationTrail(rv.rfqId)).find((t) => t.rfqVendorId === rv.id) : undefined;
  const active = rv.quotation?.versions.find((v) => v.id === rv.quotation!.activeVersionId) ?? rv.quotation?.versions[0];
  const revisionRows = roundPending && active ? round!.fields.filter((f) => f.status !== "ACCEPTED" && (REVISABLE_KEYS as readonly string[]).includes(f.key)).map((f) => revisionRow(f, active, item.unit)) : [];
  const agreed = roundPending ? round!.fields.filter((f) => f.status === "ACCEPTED" && f.quoted !== "—").map((f) => ({ label: f.label, quoted: f.quoted })) : [];
  const revise = revisionRows.length > 0;

  return (
    <div className="space-y-4">
      <div>
        <div className="text-xs font-medium uppercase tracking-wide text-muted">Request for quotation</div>
        <h1 className="text-xl font-semibold">{rv.rfq.number}</h1>
        <p className="text-sm text-muted">For {rv.vendor.name}</p>
      </div>
      <Card title="Requirement">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-muted">Material</dt><dd className="font-semibold text-brand-800">{item.material.name}</dd></div>
          <div><dt className="text-xs text-muted">Specification</dt><dd>{item.spec ?? item.material.spec ?? "—"}</dd></div>
          <div><dt className="text-xs text-muted">Quantity</dt><dd className="font-semibold">{qty(num(item.quantity), item.unit)}</dd></div>
          <div><dt className="text-xs text-muted">Required delivery date</dt><dd>{fmtDate(rv.rfq.expectedDeliveryDate)}</dd></div>
          <div className="sm:col-span-2"><dt className="text-xs text-muted">Delivery address</dt><dd>{rv.rfq.deliveryAddress}</dd></div>
          {rv.rfq.project.receivingHours && <div><dt className="text-xs text-muted">Receiving hours</dt><dd>{rv.rfq.project.receivingHours}</dd></div>}
          {rv.rfq.project.unloadingConstraints && <div><dt className="text-xs text-muted">Unloading constraints</dt><dd>{rv.rfq.project.unloadingConstraints}</dd></div>}
          {rv.rfq.paymentTermsPref && <div><dt className="text-xs text-muted">Preferred payment terms</dt><dd>{rv.rfq.paymentTermsPref}</dd></div>}
          {rv.rfq.notes && <div className="sm:col-span-2"><dt className="text-xs text-muted">Notes</dt><dd>{rv.rfq.notes}</dd></div>}
        </dl>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-3 text-sm">
          <span>Deadline: <strong>{fmtDateTime(rv.deadline)}</strong></span>
          {state === "open" && <Countdown deadline={rv.deadline.toISOString()} />}
          {rv.rfq.pdfKey && <a className="link" href={signedUrl(rv.rfq.pdfKey, 7 * 86400, `${rv.rfq.number}.pdf`)} target="_blank" rel="noreferrer">Download RFQ PDF</a>}
          {attachments.map((a) => <a key={a.key} className="link" href={signedUrl(a.key, 7 * 86400, a.name)} target="_blank" rel="noreferrer">{a.name}</a>)}
        </div>
      </Card>

      {rv.quotation && rv.quotation.versions.length > 0 && (
        <Card title={`Your submissions — reference ${rv.quotation.referenceNo}`}>
          <ul className="space-y-1 text-sm">
            {rv.quotation.versions.map((v, i) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2">
                <strong>Version {v.versionNo}</strong> · {fmtDateTime(v.submittedAt)} · {v.method.toLowerCase()} {i === 0 && <Badge tone="success">active</Badge>}
                {v.documents.map((d) => <span key={d.id} className="text-xs text-muted">{d.fileName}</span>)}
              </li>
            ))}
          </ul>
          {state === "open" && <p className="mt-2 text-xs text-muted">You can submit a revised quotation below until the deadline. The latest version is the one evaluated.</p>}
        </Card>
      )}

      {/* Field-wise trail once there is something to trace (after the first round it would only repeat the form). */}
      {trail && (trail.rounds > 1 || (trail.rounds === 1 && !revise)) && (
        <Card title="Negotiation so far" bodyClassName="p-0">
          <FieldTrailTable rows={trail.fieldTrail} viewer="vendor" />
          {!roundPending ? (
            <p className="border-t border-border px-4 py-2 text-xs text-muted">NYATI is reviewing your latest quotation. You&apos;ll get an email if anything else needs to change.</p>
          ) : trail.fieldTrail.every((r) => r.state === "AGREED") ? (
            <p className="border-t border-border px-4 py-2 text-sm font-medium text-emerald-700">All items are agreed — no further revision is needed. NYATI will contact you with the purchase order if it is awarded to you.</p>
          ) : null}
        </Card>
      )}

      {state === "open" && revise ? (
        <RevisionForm token={params.token} roundNo={round!.roundNo} rows={revisionRows} agreed={agreed} message={round!.message}>
          <VendorQuoteForm token={params.token} unit={item.unit} quantity={num(item.quantity)} isRevision />
        </RevisionForm>
      ) : state === "open" ? (
        <VendorQuoteForm token={params.token} unit={item.unit} quantity={num(item.quantity)} isRevision={!!rv.quotation?.versions.length} />
      ) : state === "declined" ? (
        <Notice title="You declined this RFQ" body={`Reason: ${rv.declineReason ?? "—"}. Thank you for letting us know.`} />
      ) : state === "expired" ? (
        <Notice title="The deadline has passed" body="This RFQ is no longer accepting quotations. If you need more time, please contact the NYATI procurement team." />
      ) : (
        <Notice title="This RFQ is closed" body="Quotation collection for this request has ended. Thank you for your interest." />
      )}
      <p className="text-center text-xs text-muted">Status: <StatusBadge status={rv.status} /></p>
    </div>
  );
}

function Countdown({ deadline }: { deadline: string }) {
  const ms = new Date(deadline).getTime() - Date.now();
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  return <Badge tone={h < 6 ? "warning" : "brand"}>{h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h left` : `${h} h ${m} min left`}</Badge>;
}
