// Field-wise negotiation trail: for each quoted field (rate, freight, payment terms…), the sequence of the
// vendor's values and our responses — with repeats collapsed, so 4–5 rounds still read as one short line per field.

export type FieldStatus = "ACCEPTED" | "REJECTED" | "COUNTER";

export type TrailInputEvent =
  | { type: "offer"; versionNo: number; fields: { key: string; label: string; quoted: string }[] }
  | { type: "round"; roundNo: number; fields: { key: string; label: string; quoted: string; status: FieldStatus; counter?: string | null; comment?: string | null }[] };

export type FieldStep =
  | { kind: "quote"; versionNo: number; text: string }
  | { kind: "response"; roundNo: number; status: FieldStatus; counter: string | null; comment: string | null };

export type FieldTrailRow = {
  key: string;
  label: string;
  /** The vendor's current value. */
  current: string;
  steps: FieldStep[];
  /** AGREED: we accepted the current value · OPEN: we asked for a change, waiting for the vendor · NEW: the vendor's value awaits our response. */
  state: "AGREED" | "OPEN" | "NEW";
  /** Round in which the current value was accepted. */
  agreedInRound: number | null;
  /** Our latest response to this field (counter / comment), if it is still open. */
  ask: { status: FieldStatus; counter: string | null; comment: string | null } | null;
};

/** Build the per-field trail from chronologically ordered offers (versions) and rounds. */
export function buildFieldTrail(events: TrailInputEvent[]): FieldTrailRow[] {
  const offers = events.filter((e) => e.type === "offer");
  const latest = offers[offers.length - 1];
  if (!latest) return [];
  return latest.fields.map(({ key, label }) => {
    const steps: FieldStep[] = [];
    let lastQuote: string | null = null;
    let lastResp: Extract<FieldStep, { kind: "response" }> | null = null;
    let quotedSinceResp = false;
    for (const e of events) {
      if (e.type === "offer") {
        const f = e.fields.find((x) => x.key === key);
        if (!f || f.quoted === lastQuote) continue;
        steps.push({ kind: "quote", versionNo: e.versionNo, text: f.quoted });
        lastQuote = f.quoted;
        quotedSinceResp = true;
      } else {
        const f = e.fields.find((x) => x.key === key);
        if (!f) continue;
        const r = { kind: "response" as const, roundNo: e.roundNo, status: f.status, counter: f.counter?.trim() || null, comment: f.comment?.trim() || null };
        // Same answer to the same value again (e.g. "accepted" in every round) adds nothing to the trail.
        const same = lastResp && !quotedSinceResp && lastResp.status === r.status && lastResp.counter === r.counter && lastResp.comment === r.comment;
        if (same) continue;
        steps.push(r);
        lastResp = r;
        quotedSinceResp = false;
      }
    }
    const last = steps[steps.length - 1];
    const state: FieldTrailRow["state"] = last?.kind === "response" ? (last.status === "ACCEPTED" ? "AGREED" : "OPEN") : "NEW";
    return {
      key,
      label,
      current: lastQuote ?? "—",
      steps,
      state,
      agreedInRound: state === "AGREED" && last?.kind === "response" ? last.roundNo : null,
      ask: state === "OPEN" && last?.kind === "response" ? { status: last.status, counter: last.counter, comment: last.comment } : null,
    };
  });
}
