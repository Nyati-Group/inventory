"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { Field, Input, Checkbox, Select } from "./ui/form";
import { scoreInspection, QUALITY_LABELS, POINTER_LABELS, type QualityResult } from "@/lib/engine/rating";
import { cn } from "@/lib/utils";

export interface InspectionValue {
  qualityResult: QualityResult;
  gtnNo: string;
  vehicleNo: string;
  pucValid: boolean;
  vehicleFitnessValid: boolean;
  drivingLicenceValid: boolean;
  ewayBillValid: boolean;
  fastagValid: boolean;
  remarks: string;
}

export const emptyInspection = (gtnNo = ""): InspectionValue => ({
  qualityResult: "PASS",
  gtnNo,
  vehicleNo: "",
  pucValid: true,
  vehicleFitnessValid: true,
  drivingLicenceValid: true,
  ewayBillValid: true,
  fastagValid: true,
  remarks: "",
});

/** Site supervisor's 4-pointer vendor check (25 % each), with the live score. */
export function SupervisorChecklist({
  value,
  onChange,
  expectedDate,
  receivedDate,
  showRemarks = true,
}: {
  value: InspectionValue;
  onChange: (v: InspectionValue) => void;
  expectedDate: string | Date | null;
  receivedDate: string | Date;
  showRemarks?: boolean;
}) {
  const s = scoreInspection({ ...value, expectedDate, receivedDate: receivedDate || new Date() });
  const set = <K extends keyof InspectionValue>(k: K, v: InspectionValue[K]) => onChange({ ...value, [k]: v });
  const box = (k: "pucValid" | "vehicleFitnessValid" | "drivingLicenceValid" | "ewayBillValid" | "fastagValid", label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={value[k]} onChange={(e) => set(k, e.target.checked)} /> {label}
    </label>
  );
  const pts = (n: number) => <span className={cn("ml-auto text-xs font-semibold tabular-nums", n >= 25 ? "text-success" : n > 0 ? "text-warning" : "text-danger")}>{Math.round(n * 10) / 10} / 25</span>;

  return (
    <fieldset className="rounded-lg border border-border p-3">
      <legend className="flex items-center gap-1 px-1 text-xs font-semibold text-brand-800">
        <ShieldCheck className="h-3.5 w-3.5" /> Supervisor vendor check — 4 pointers, 25 % each
      </legend>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2 rounded-md bg-slate-50 p-2">
          <div className="flex items-center text-xs font-semibold text-brand-800">1. {POINTER_LABELS.QUALITY}{pts(s.qualityScore)}</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="GTN number"><Input value={value.gtnNo} onChange={(e) => set("gtnNo", e.target.value)} placeholder="From Highrise" /></Field>
            <Field label="Material vs GTN">
              <Select value={value.qualityResult} onChange={(e) => set("qualityResult", e.target.value as QualityResult)}>
                {(Object.keys(QUALITY_LABELS) as QualityResult[]).map((k) => <option key={k} value={k}>{QUALITY_LABELS[k]}</option>)}
              </Select>
            </Field>
          </div>
        </div>
        <div className="space-y-2 rounded-md bg-slate-50 p-2">
          <div className="flex items-center text-xs font-semibold text-brand-800">2. {POINTER_LABELS.ENVIRONMENTAL}{pts(s.environmentalScore)}</div>
          <Field label="Vehicle no."><Input value={value.vehicleNo} onChange={(e) => set("vehicleNo", e.target.value)} placeholder="MH12AB1234" className="uppercase" /></Field>
          <div className="flex flex-wrap gap-4">{box("pucValid", "PUC valid")}{box("vehicleFitnessValid", "Vehicle fitness valid")}</div>
        </div>
        <div className="space-y-2 rounded-md bg-slate-50 p-2">
          <div className="flex items-center text-xs font-semibold text-brand-800">3. {POINTER_LABELS.LEGAL}{pts(s.legalScore)}</div>
          <div className="flex flex-wrap gap-4">{box("drivingLicenceValid", "Driving licence")}{box("ewayBillValid", "E-way bill")}{box("fastagValid", "FASTag")}</div>
        </div>
        <div className="space-y-1 rounded-md bg-slate-50 p-2">
          <div className="flex items-center text-xs font-semibold text-brand-800">4. {POINTER_LABELS.DELIVERY}{pts(s.deliveryScore)}</div>
          <p className="text-xs text-muted">
            {s.daysLate === null ? "No expected date on record — counted as on time." : s.daysLate === 0 ? "Delivered on or before the expected date." : `${s.daysLate} day${s.daysLate > 1 ? "s" : ""} late (−5 per day).`}
          </p>
        </div>
      </div>
      {showRemarks && (
        <Field label="Supervisor remarks" className="mt-3"><Input value={value.remarks} onChange={(e) => set("remarks", e.target.value)} /></Field>
      )}
      <div className="mt-2 text-right text-sm">
        Score <strong className="tabular-nums text-brand-800">{s.totalScore} / 100</strong> · <strong className="tabular-nums">{s.stars.toFixed(2)}★</strong>
      </div>
    </fieldset>
  );
}
