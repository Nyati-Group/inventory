"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FilePlus2 } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/misc";
import { getPoFormOptions, getPoRateContext, createManualPurchaseOrder } from "@/server/actions/orders";
import { inr, round2 } from "@/lib/utils";
import { PoRateContextPanel, type RateContext } from "./rate-context";

type Options = Extract<Awaited<ReturnType<typeof getPoFormOptions>>, { ok: true }>["data"];
const today = () => new Date().toISOString().slice(0, 10);

export function NewPoButton({ projects, defaultProjectId }: { projects: { id: string; name: string }[]; defaultProjectId: string | null }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}><FilePlus2 className="h-4 w-4" /> New PO</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <DialogContent title="New purchase order" description="Raise a PO directly (without an RFQ). It is saved as a draft and must be approved by an approver before it can be sent to the vendor." wide>
            <NewPoForm projects={projects} defaultProjectId={defaultProjectId ?? projects[0]?.id ?? ""} onDone={() => setOpen(false)} />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function NewPoForm({ projects, defaultProjectId, onDone }: { projects: { id: string; name: string }[]; defaultProjectId: string; onDone: () => void }) {
  const router = useRouter();
  const [projectId, setProjectId] = React.useState(defaultProjectId);
  const [opts, setOpts] = React.useState<Options | null>(null);
  const [ctx, setCtx] = React.useState<RateContext | null>(null);
  const [ctxLoading, setCtxLoading] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [f, setF] = React.useState({ vendorId: "", materialId: "", quantity: "", unitRate: "", gstPercent: "18", freight: "0", expected: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), address: "", paymentTerms: "", creditDays: "0", notes: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  React.useEffect(() => {
    setOpts(null);
    setCtx(null);
    getPoFormOptions(projectId).then((r) => {
      if (!r.ok) return void toast.error(r.error);
      setOpts(r.data);
      setF((x) => ({ ...x, vendorId: "", materialId: "", address: r.data.project.siteAddress }));
    });
  }, [projectId]);

  React.useEffect(() => {
    if (!f.materialId) return setCtx(null);
    setCtxLoading(true);
    getPoRateContext(projectId, f.materialId).then((r) => {
      setCtxLoading(false);
      if (!r.ok) return void toast.error(r.error);
      setCtx(r.data);
      setF((x) => ({ ...x, gstPercent: String(r.data.material.gstPercent), unitRate: x.unitRate || String(r.data.lastSameProject?.rate ?? r.data.estimate?.rate ?? "") }));
    });
  }, [projectId, f.materialId]);

  const material = opts?.materials.find((m) => m.id === f.materialId);
  const subtotal = round2(Number(f.quantity || 0) * Number(f.unitRate || 0));
  const gst = round2((subtotal * Number(f.gstPercent || 0)) / 100);
  const total = round2(subtotal + gst + Number(f.freight || 0));

  const submit = () =>
    start(async () => {
      const r = await createManualPurchaseOrder({
        projectId,
        vendorId: f.vendorId,
        materialId: f.materialId,
        quantity: Number(f.quantity),
        unitRate: Number(f.unitRate),
        gstPercent: Number(f.gstPercent),
        freight: Number(f.freight || 0),
        expectedDeliveryDate: new Date(`${f.expected}T00:00:00`),
        deliveryAddress: f.address,
        paymentTerms: f.paymentTerms,
        creditDays: Number(f.creditDays || 0),
        notes: f.notes || undefined,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${r.data.number} saved as draft — sent for approval`);
      onDone();
      router.push(`/purchase-orders/${r.data.id}`);
    });

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="grid gap-3 sm:grid-cols-2">
        {projects.length > 1 && (
          <Field label="Project" className="sm:col-span-2">
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        )}
        {!opts ? (
          <Skeleton className="h-60 sm:col-span-2" />
        ) : (
          <>
            <Field label="Material" className="sm:col-span-2">
              <Select value={f.materialId} onChange={(e) => setF((x) => ({ ...x, materialId: e.target.value, unitRate: "" }))}>
                <option value="">Choose material…</option>
                {opts.materials.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit}) · {m.code}</option>)}
              </Select>
            </Field>
            <Field label="Vendor" className="sm:col-span-2">
              <Select
                value={f.vendorId}
                onChange={(e) => {
                  const v = opts.vendors.find((x) => x.id === e.target.value);
                  setF((x) => ({ ...x, vendorId: e.target.value, paymentTerms: x.paymentTerms || v?.paymentTerms || "", creditDays: v ? String(v.creditDays) : x.creditDays }));
                }}
              >
                <option value="">Choose vendor…</option>
                {opts.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{v.city ? ` · ${v.city}` : ""}{v.inProject ? "" : " (not in project vendor book)"}</option>)}
              </Select>
            </Field>
            <Field label={`Quantity${material ? ` (${material.unit})` : ""}`}><Input type="number" step="any" min="0" value={f.quantity} onChange={set("quantity")} /></Field>
            <Field label={`Rate (₹${material ? `/${material.unit}` : ""}, excl. GST)`}><Input type="number" step="any" min="0" value={f.unitRate} onChange={set("unitRate")} /></Field>
            <Field label="GST %"><Input type="number" step="any" min="0" max="28" value={f.gstPercent} onChange={set("gstPercent")} /></Field>
            <Field label="Freight & other charges (₹)"><Input type="number" step="any" min="0" value={f.freight} onChange={set("freight")} /></Field>
            <Field label="Delivery by"><Input type="date" min={today()} value={f.expected} onChange={set("expected")} /></Field>
            <Field label="Payment terms"><Input value={f.paymentTerms} onChange={set("paymentTerms")} placeholder="e.g. 30 days credit" /></Field>
            <Field label="Credit days"><Input type="number" min="0" value={f.creditDays} onChange={set("creditDays")} /></Field>
            <Field label="Delivery address" className="sm:col-span-2"><Textarea rows={2} value={f.address} onChange={set("address")} /></Field>
            <Field label="Notes / reason for direct PO" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} placeholder="e.g. rate contract, urgent requirement" /></Field>
            <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm sm:col-span-2">
              <span className="text-muted">Subtotal {inr(subtotal, false)} + GST {inr(gst, false)} + freight {inr(Number(f.freight || 0), false)}</span>
              <strong className="text-brand-800">Total {inr(total, false)}</strong>
            </div>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button variant="secondary" onClick={onDone}>Cancel</Button>
              <Button loading={pending} disabled={!f.vendorId || !f.materialId || !(Number(f.quantity) > 0) || !(Number(f.unitRate) > 0)} onClick={submit}>Save draft & send for approval</Button>
            </div>
          </>
        )}
      </div>
      <div>
        {ctxLoading ? <Skeleton className="h-60" /> : ctx ? <PoRateContextPanel ctx={ctx} rate={Number(f.unitRate) || null} qty={Number(f.quantity) || null} /> : <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted">Choose a material to see the last PO rate for this project, the estimate rate and the last Highrise PO.</p>}
      </div>
    </div>
  );
}
