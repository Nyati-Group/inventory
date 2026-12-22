import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("../../src/lib/db", () => ({ db: {} }));

const { planQtyInWindow, recommendQty, combineRows } = await import("@/lib/planning");

describe("planning", () => {
  it("prorates monthly plan quantities over a window", () => {
    const plans = [
      { month: new Date(Date.UTC(2027, 0, 1)), qty: 310 }, // Jan: 31 days → 10/day
      { month: new Date(Date.UTC(2027, 1, 1)), qty: 280 }, // Feb: 28 days → 10/day
    ];
    expect(planQtyInWindow(plans, new Date(Date.UTC(2027, 0, 1)), new Date(Date.UTC(2027, 0, 11)))).toBeCloseTo(100, 5);
    expect(planQtyInWindow(plans, new Date(Date.UTC(2027, 0, 22)), new Date(Date.UTC(2027, 1, 11)))).toBeCloseTo(200, 5);
    expect(planQtyInWindow(plans, new Date(Date.UTC(2027, 2, 1)), new Date(Date.UTC(2027, 3, 1)))).toBe(0);
  });

  it("recommends need + safety − stock − pending, never negative", () => {
    expect(recommendQty(600, 60, 100, 200)).toBe(360);
    expect(recommendQty(100, 10, 500, 0)).toBe(0);
    expect(recommendQty(10.2, 0, 0, 0)).toBe(11);
  });

  it("combines per-project rows into an all-projects row", () => {
    const base = { tat: { days: 6, source: "actual" as const, samples: 3 }, demandSource: "orders" as const, ordered90: 0, issued90: 0, reorderLevel: 0, pendingHighrise: 0, pendingApp: 0 };
    const rows = [
      { ...base, projectId: "a", materialId: "m", stock: 100, pending: 50, dailyDemand: 10, forecast: { 30: 300, 60: 600, 90: 900 }, recommended: { 30: 180, 60: 480, 90: 780 }, daysOfCover: 15, reorderBy: "2027-01-10T00:00:00.000Z", status: "ok" as const },
      { ...base, projectId: "b", materialId: "m", stock: 20, pending: 0, dailyDemand: 5, forecast: { 30: 150, 60: 300, 90: 450 }, recommended: { 30: 145, 60: 295, 90: 445 }, daysOfCover: 4, reorderBy: "2027-01-02T00:00:00.000Z", status: "low" as const },
    ];
    const c = combineRows(rows);
    expect(c).toMatchObject({ projects: 2, stock: 120, pending: 50, dailyDemand: 15, status: "low", reorderBy: "2027-01-02T00:00:00.000Z" });
    expect(c.forecast[60]).toBe(900);
    expect(c.recommended[30]).toBe(325);
    expect(c.daysOfCover).toBeCloseTo(170 / 15, 5);
  });
});
