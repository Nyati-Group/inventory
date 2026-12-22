"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/form";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { importEstimatesCsv, importPlanCsv } from "@/server/actions/planning";

const KINDS = {
  plan: {
    label: "Project plan (monthly need)",
    help: "Monthly material requirement from project management planning. Drives the 30 / 60 / 90-day forecast and the recommended order quantity.",
    cols: (single: boolean) => (single ? "material,month,qty" : "project,material,month,qty"),
    sample: (single: boolean) => (single ? "material,month,qty\nHR-00012,2027-01,450\nHR-00012,2027-02,600" : "project,material,month,qty\nEVOQUE,HR-00012,2027-01,450\nEVOQUE,HR-00012,2027-02,600"),
    action: importPlanCsv,
  },
  estimates: {
    label: "Estimates (BOQ)",
    help: "Estimated quantity and rate per material per project. Used for actual-vs-estimate in Reports and shown while creating a PO.",
    cols: (single: boolean) => (single ? "material,estimated_qty,estimated_rate,note" : "project,material,estimated_qty,estimated_rate,note"),
    sample: (single: boolean) => (single ? "material,estimated_qty,estimated_rate,note\nHR-00012,5200,365,Tower A+B" : "project,material,estimated_qty,estimated_rate,note\nEVOQUE,HR-00012,5200,365,Tower A+B"),
    action: importEstimatesCsv,
  },
} as const;

export function PlanImportDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: { id: string; name: string } | null }) {
  const router = useRouter();
  const [kind, setKind] = React.useState<keyof typeof KINDS>("plan");
  const [csv, setCsv] = React.useState("");
  const [result, setResult] = React.useState<{ saved: number; errors: string[]; errorCount: number } | null>(null);
  const [pending, start] = React.useTransition();
  const single = !!project;
  const k = KINDS[kind];

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setResult(null); setCsv(""); } }}>
      <DialogContent
        title="Import estimates & project plan"
        description={`${project ? `For ${project.name}.` : "For any project — add a project column (code or name)."} Material = material code (e.g. HR-00012) or exact name. Highrise does not provide estimates or the plan, so import them here.`}
        wide
      >
        <Tabs value={kind} onValueChange={(v) => { setKind(v as keyof typeof KINDS); setResult(null); }}>
          <TabsList>
            {Object.entries(KINDS).map(([key, v]) => <TabsTrigger key={key} value={key}>{v.label}</TabsTrigger>)}
          </TabsList>
          {Object.keys(KINDS).map((key) => (
            <TabsContent key={key} value={key}>
              <div className="space-y-3">
                <p className="text-sm text-muted">{k.help}</p>
                <p className="text-xs text-muted">Columns: <code className="rounded bg-slate-100 px-1">{k.cols(single)}</code></p>
                <Input type="file" accept=".csv,text/csv" className="py-1.5" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
                <Textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={8} placeholder={k.sample(single)} className="font-mono text-xs" />
                {result && (
                  <div className="rounded-lg border border-border bg-slate-50 p-3 text-sm">
                    <strong>{result.saved}</strong> rows saved{result.errorCount ? `, ${result.errorCount} skipped:` : "."}
                    {result.errors.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-danger">{result.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
                  </div>
                )}
                <div className="flex justify-end">
                  <Button
                    loading={pending}
                    disabled={!csv.trim()}
                    onClick={() =>
                      start(async () => {
                        const r = await k.action(csv, project?.id ?? null);
                        if (!r.ok) return void toast.error(r.error);
                        setResult(r.data);
                        if (r.data.saved) { toast.success(`${r.data.saved} rows imported`); router.refresh(); }
                      })
                    }
                  >
                    Import
                  </Button>
                </div>
              </div>
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
