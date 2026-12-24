import { describe, it, expect } from "vitest";
import { buildFieldTrail, type TrailInputEvent } from "@/lib/field-trail";

const offer = (versionNo: number, rate: string, gst: string, pay: string): TrailInputEvent => ({
  type: "offer",
  versionNo,
  fields: [
    { key: "unitRate", label: "Rate", quoted: rate },
    { key: "gstPercent", label: "GST %", quoted: gst },
    { key: "paymentTerms", label: "Payment terms", quoted: pay },
  ],
});
const round = (roundNo: number, rate: [string, "ACCEPTED" | "REJECTED" | "COUNTER", string?], pay: [string, "ACCEPTED" | "REJECTED" | "COUNTER", string?, string?]): TrailInputEvent => ({
  type: "round",
  roundNo,
  fields: [
    { key: "unitRate", label: "Rate", quoted: rate[0], status: rate[1], counter: rate[2] ?? null },
    { key: "gstPercent", label: "GST %", quoted: "18%", status: "ACCEPTED" },
    { key: "paymentTerms", label: "Payment terms", quoted: pay[0], status: pay[1], counter: pay[2] ?? null, comment: pay[3] ?? null },
  ],
});

describe("field-wise negotiation trail", () => {
  // 5 rounds: rate haggled down, GST accepted from the start, payment terms rejected then agreed.
  const events: TrailInputEvent[] = [
    offer(1, "₹1,200", "18%", "30 days"),
    round(1, ["₹1,200", "COUNTER", "1000"], ["30 days", "REJECTED", undefined, "need 45 days"]),
    offer(2, "₹1,150", "18%", "45 days"),
    round(2, ["₹1,150", "COUNTER", "1050"], ["45 days", "ACCEPTED"]),
    offer(3, "₹1,100", "18%", "45 days"),
    round(3, ["₹1,100", "COUNTER", "1050"], ["45 days", "ACCEPTED"]),
    offer(4, "₹1,075", "18%", "45 days"),
    round(4, ["₹1,075", "COUNTER", "1050"], ["45 days", "ACCEPTED"]),
    offer(5, "₹1,050", "18%", "45 days"),
    round(5, ["₹1,050", "ACCEPTED"], ["45 days", "ACCEPTED"]),
  ];
  const t = Object.fromEntries(buildFieldTrail(events).map((r) => [r.key, r]));

  it("collapses repeats: a field accepted in round 1 stays a two-step line after 5 rounds", () => {
    expect(t.gstPercent.steps).toHaveLength(2);
    expect(t.gstPercent.state).toBe("AGREED");
    expect(t.gstPercent.agreedInRound).toBe(1);
  });
  it("keeps every move of a haggled field, ending agreed", () => {
    expect(t.unitRate.steps.map((s) => (s.kind === "quote" ? s.text : s.status === "COUNTER" ? `C${s.counter}` : "OK"))).toEqual([
      "₹1,200", "C1000", "₹1,150", "C1050", "₹1,100", "C1050", "₹1,075", "C1050", "₹1,050", "OK",
    ]);
    expect(t.unitRate.state).toBe("AGREED");
    expect(t.unitRate.agreedInRound).toBe(5);
    expect(t.unitRate.current).toBe("₹1,050");
  });
  it("records when a rejected field got agreed", () => {
    expect(t.paymentTerms.steps).toHaveLength(4); // 30 days › Not OK › 45 days › Accepted
    expect(t.paymentTerms.agreedInRound).toBe(2);
  });
  it("marks open asks and fields the vendor just revised", () => {
    const mid = Object.fromEntries(buildFieldTrail(events.slice(0, 3)).map((r) => [r.key, r]));
    expect(mid.unitRate.state).toBe("NEW"); // vendor revised after our counter — our turn
    expect(mid.gstPercent.state).toBe("AGREED");
    const open = Object.fromEntries(buildFieldTrail(events.slice(0, 2)).map((r) => [r.key, r]));
    expect(open.paymentTerms.state).toBe("OPEN");
    expect(open.paymentTerms.ask).toEqual({ status: "REJECTED", counter: null, comment: "need 45 days" });
  });
});
