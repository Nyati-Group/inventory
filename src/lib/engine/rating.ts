// Vendor rating — 4 pointers, 25 % each, checked by the site supervisor at every delivery.
//   1. Quality        — material inspection against the GTN (Highrise goods-transfer note): pass / minor issues / fail
//   2. Environmental  — vehicle PUC certificate and fitness certificate
//   3. Legal          — driver's licence, E-way bill and FASTag
//   4. Delivery       — on time vs the expected date (−5 points per day late)
// Pure functions; the service layer stores inspections and aggregates them.

export type PointerKey = "QUALITY" | "ENVIRONMENTAL" | "LEGAL" | "DELIVERY";
export type QualityResult = "PASS" | "MINOR" | "FAIL";

export const POINTER_WEIGHT = 25;
export const POINTER_ORDER: PointerKey[] = ["QUALITY", "ENVIRONMENTAL", "LEGAL", "DELIVERY"];
export const POINTER_LABELS: Record<PointerKey, string> = {
  QUALITY: "Quality (GTN)",
  ENVIRONMENTAL: "Environmental (PUC, fitness)",
  LEGAL: "Legal (licence, E-way bill, FASTag)",
  DELIVERY: "Delivery timeline",
};
export const QUALITY_LABELS: Record<QualityResult, string> = { PASS: "Accepted — as per GTN", MINOR: "Minor issues", FAIL: "Rejected / major issues" };
export const LATE_PENALTY_PER_DAY = 5;

export interface InspectionInput {
  qualityResult: QualityResult;
  pucValid: boolean;
  vehicleFitnessValid: boolean;
  drivingLicenceValid: boolean;
  ewayBillValid: boolean;
  fastagValid: boolean;
  expectedDate: string | Date | null;
  receivedDate: string | Date;
}

export interface InspectionScore {
  qualityScore: number;
  environmentalScore: number;
  legalScore: number;
  deliveryScore: number;
  totalScore: number; // 0–100
  stars: number; // 0–5
  daysLate: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;
const dayStart = (d: string | Date) => {
  const x = new Date(d);
  return Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
};

export function daysLate(expected: string | Date | null, received: string | Date) {
  if (!expected) return null;
  return Math.max(0, Math.round((dayStart(received) - dayStart(expected)) / DAY));
}

export function scoreInspection(i: InspectionInput): InspectionScore {
  const qualityScore = i.qualityResult === "PASS" ? 25 : i.qualityResult === "MINOR" ? 12.5 : 0;
  const environmentalScore = (i.pucValid ? 12.5 : 0) + (i.vehicleFitnessValid ? 12.5 : 0);
  const legalScore = r2(((Number(i.drivingLicenceValid) + Number(i.ewayBillValid) + Number(i.fastagValid)) * 25) / 3);
  const late = daysLate(i.expectedDate, i.receivedDate);
  // No expected date recorded → the delivery can't be judged late.
  const deliveryScore = late === null ? 25 : Math.max(0, 25 - late * LATE_PENALTY_PER_DAY);
  const totalScore = r2(qualityScore + environmentalScore + legalScore + deliveryScore);
  return { qualityScore, environmentalScore, legalScore, deliveryScore, totalScore, stars: r2(totalScore / 20), daysLate: late };
}

/** Rolling rating: exponential decay toward recent deliveries (most recent first). */
export function rollingRating(starsNewestFirst: number[], decay = 0.85): number | null {
  if (!starsNewestFirst.length) return null;
  let num = 0;
  let den = 0;
  starsNewestFirst.forEach((s, i) => {
    const w = Math.pow(decay, i);
    num += s * w;
    den += w;
  });
  return Math.round((num / den) * 100) / 100;
}

export function ratingGrade(stars: number | null, inspections: number) {
  if (stars === null || inspections < 1) return { label: "Not rated", tone: "neutral" as const };
  if (stars >= 4.5) return { label: "Excellent", tone: "success" as const };
  if (stars >= 3.5) return { label: "Good", tone: "brand" as const };
  if (stars >= 2.5) return { label: "Average (watch)", tone: "warning" as const };
  return { label: "Poor", tone: "danger" as const };
}

// ── Quarters (Indian financial year: Q1 = Apr–Jun) ──

export interface Quarter {
  key: string; // e.g. "FY27-Q3"
  label: string; // e.g. "Q3 FY27 (Oct–Dec 2026)"
  short: string; // e.g. "Q3 FY27"
  start: Date;
  end: Date; // exclusive
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function quarterOf(d: Date): Quarter {
  const m = d.getMonth();
  const fyEnd = m >= 3 ? d.getFullYear() + 1 : d.getFullYear();
  const q = m >= 3 ? Math.floor((m - 3) / 3) + 1 : 4;
  const startMonth = (q - 1) * 3 + 3; // months since Jan of fyEnd-1
  const start = new Date(fyEnd - 1, startMonth, 1);
  const end = new Date(fyEnd - 1, startMonth + 3, 1);
  const fy = String(fyEnd).slice(-2);
  const lastMonth = new Date(end.getFullYear(), end.getMonth() - 1, 1);
  return {
    key: `FY${fy}-Q${q}`,
    short: `Q${q} FY${fy}`,
    label: `Q${q} FY${fy} (${MONTHS[start.getMonth()]}–${MONTHS[lastMonth.getMonth()]} ${lastMonth.getFullYear()})`,
    start,
    end,
  };
}

export function previousQuarter(q: Quarter): Quarter {
  return quarterOf(new Date(q.start.getFullYear(), q.start.getMonth() - 1, 15));
}

/** The last `n` quarters ending with the one containing `d`, oldest first. */
export function lastQuarters(n: number, d = new Date()): Quarter[] {
  const out = [quarterOf(d)];
  while (out.length < n) out.unshift(previousQuarter(out[0]));
  return out;
}
