"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Check, Send, Upload } from "lucide-react";
import { Card, Badge } from "@/components/ui/misc";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Button } from "@/components/ui/button";

export type RevisionRow = {
  key: string;
  label: string;
  /** The vendor's current value, formatted. */
  quoted: string;
  status: "REJECTED" | "COUNTER";
  counter: string | null;
  comment: string | null;
  input: "number" | "date" | "text";
  /** The vendor's current value in input form (pre-filled). */
  current: string;
  /** NYATI's counter in input form, for "Accept counter" (null if it can't be converted). */
  counterValue: string | null;
  hint?: string;
};

/**
 * After a negotiation round: the vendor only answers the items NYATI did not accept. Agreed items are carried over
 * unchanged. A full new quotation can still be uploaded instead (children).
 */
export function RevisionForm({ token, roundNo, rows, agreed, message, children }: { token: string; roundNo: number; rows: RevisionRow[]; agreed: { label: string; quoted: string }[]; message: string | null; children: React.ReactNode }) {
  const router = useRouter();
  const [values, setValues] = React.useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.key, r.current])));
  const [remarks, setRemarks] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [done, setDone] = React.useState<{ referenceNo: string; versionNo: number } | null>(null);
  const [full, setFull] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const empty = rows.find((r) => !values[r.key]?.trim());
    if (empty) return setError(`Please enter your revised value for "${empty.label}".`);
    setSubmitting(true);
    const fd = new FormData();
    fd.set("action", "revise");
    fd.set("values", JSON.stringify(values));
    fd.set("remarks", remarks);
    const res = await fetch(`/api/vendor/rfq/${token}`, { method: "POST", body: fd }).catch(() => null);
    const j = await res?.json().catch(() => null);
    setSubmitting(false);
    if (!res?.ok) return setError(j?.error ?? "Submission failed — please try again.");
    setDone({ referenceNo: j.referenceNo, versionNo: j.versionNo });
    router.refresh();
  }

  if (done)
    return (
      <Card>
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <CheckCircle2 className="h-10 w-10 text-success" />
          <div className="text-lg font-semibold text-brand-800">Revised quotation submitted</div>
          <p className="text-sm">Reference <strong>{done.referenceNo}</strong> · version {done.versionNo}</p>
          <p className="max-w-md text-sm text-muted">Thank you. The NYATI team has been notified and will get back to you.</p>
        </div>
      </Card>
    );

  if (full)
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => setFull(false)} className="link text-sm">← Back to revising only the items above</button>
        {children}
      </div>
    );

  return (
    <Card title={`Revise ${rows.length === 1 ? "1 item" : `${rows.length} items`} — NYATI's response, round ${roundNo}`}>
      <form onSubmit={submit} className="space-y-4">
        {message && <p className="rounded-lg bg-brand-100 px-3 py-2 text-sm text-brand-800">NYATI: “{message}”</p>}
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th w-44">Item</th>
                <th className="th">Your quote</th>
                <th className="th">NYATI&apos;s response</th>
                <th className="th w-64">Your revised value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="align-top">
                  <td className="td font-medium">{r.label}</td>
                  <td className="td">{r.quoted}</td>
                  <td className="td">
                    <Badge tone={r.status === "COUNTER" ? "warning" : "danger"}>{r.status === "COUNTER" ? `Counter-offer: ${r.counter ?? ""}` : "Not acceptable"}</Badge>
                    {r.comment && <div className="mt-1 text-xs text-muted">“{r.comment}”</div>}
                  </td>
                  <td className="td">
                    <Input
                      type={r.input}
                      step={r.input === "number" ? "any" : undefined}
                      min={r.input === "number" ? "0" : undefined}
                      inputMode={r.input === "number" ? "decimal" : undefined}
                      value={values[r.key] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [r.key]: e.target.value }))}
                      aria-label={`Revised ${r.label}`}
                    />
                    {r.hint && <div className="mt-0.5 text-[11px] text-muted">{r.hint}</div>}
                    {r.status === "COUNTER" && r.counterValue !== null && (
                      <button
                        type="button"
                        onClick={() => setValues((v) => ({ ...v, [r.key]: r.counterValue! }))}
                        className={
                          values[r.key] === r.counterValue
                            ? "mt-1 inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800"
                            : "mt-1 inline-flex items-center gap-1 rounded-md border border-emerald-600 px-2 py-0.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                        }
                      >
                        <Check className="h-3 w-3" /> {values[r.key] === r.counterValue ? "Counter-offer accepted" : `Accept ${r.counter}`}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {agreed.length > 0 && (
          <p className="flex flex-wrap items-start gap-1 text-xs text-emerald-800">
            <Check className="mt-0.5 h-3.5 w-3.5" />
            <span><strong>Already agreed — kept as is:</strong> {agreed.map((a) => `${a.label} ${a.quoted}`).join(" · ")}</span>
          </p>
        )}
        <Field label="Remarks (optional)">
          <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Anything you'd like NYATI to know about this revision" />
        </Field>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-danger" role="alert">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={() => setFull(true)} className="inline-flex items-center gap-1 text-sm text-muted hover:text-brand-600">
            <Upload className="h-4 w-4" /> Upload a complete new quotation instead
          </button>
          <Button type="submit" size="lg" loading={submitting}><Send className="h-4 w-4" /> Submit revised quotation</Button>
        </div>
      </form>
    </Card>
  );
}
