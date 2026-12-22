"use client";

import { ResponsiveContainer, LineChart, Line, YAxis, Tooltip } from "recharts";
import { ScoreBar } from "./ui/misc";
import { BRAND } from "@/lib/chart-colors";
import { POINTER_LABELS, POINTER_ORDER, POINTER_WEIGHT, type PointerKey } from "@/lib/engine/rating";

export { POINTER_LABELS, POINTER_ORDER };

/** One bar per pointer — each pointer is worth 25 points (25 % weight). */
export function RatingBreakdown({ scores }: { scores: Record<PointerKey, number> }) {
  return (
    <div className="space-y-2">
      {POINTER_ORDER.map((k) => {
        const s = scores[k] ?? 0;
        const pctv = (s / POINTER_WEIGHT) * 100;
        return (
          <div key={k}>
            <div className="mb-0.5 flex justify-between text-xs">
              <span className="text-brand-800">{POINTER_LABELS[k]}<span className="text-muted"> · 25%</span></span>
              <span className="font-semibold tabular-nums">{Math.round(s * 10) / 10} / 25</span>
            </div>
            <ScoreBar value={pctv} tone={pctv >= 80 ? "success" : pctv >= 60 ? "brand" : pctv >= 45 ? "warning" : "danger"} />
          </div>
        );
      })}
    </div>
  );
}

/** Small trend line of ratings (oldest → newest). `label` is shown in the tooltip (date or quarter). */
export function RatingSparkline({ points, height = 36 }: { points: { label: string; stars: number | null }[]; height?: number }) {
  if (points.filter((p) => p.stars !== null).length < 2) return <span className="text-xs text-muted">Not enough data</span>;
  return (
    <div style={{ height, width: 120 }} aria-label={`Rating trend: ${points.map((p) => (p.stars === null ? "–" : p.stars.toFixed(1))).join(", ")}`}>
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
          <YAxis domain={[0, 5]} hide />
          <Tooltip formatter={(v: number) => [`${v.toFixed(2)}★`, "Rating"]} labelFormatter={(_, p) => (p?.[0] ? (p[0].payload as { label: string }).label : "")} />
          <Line dataKey="stars" stroke={BRAND.blue} strokeWidth={2} dot={{ r: 2 }} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
