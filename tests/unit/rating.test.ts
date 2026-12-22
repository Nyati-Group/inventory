import { describe, it, expect } from "vitest";
import { scoreInspection, rollingRating, ratingGrade, daysLate, quarterOf, previousQuarter, lastQuarters, type InspectionInput } from "@/lib/engine/rating";

const ok: InspectionInput = {
  qualityResult: "PASS",
  pucValid: true,
  vehicleFitnessValid: true,
  drivingLicenceValid: true,
  ewayBillValid: true,
  fastagValid: true,
  expectedDate: "2026-11-10T00:00:00",
  receivedDate: "2026-11-10T15:00:00",
};

describe("4-pointer supervisor rating", () => {
  it("scores a perfect delivery 100 / 5 stars", () => {
    const s = scoreInspection(ok);
    expect(s).toMatchObject({ qualityScore: 25, environmentalScore: 25, legalScore: 25, deliveryScore: 25, totalScore: 100, stars: 5, daysLate: 0 });
  });

  it("weights each pointer 25 %", () => {
    expect(scoreInspection({ ...ok, qualityResult: "MINOR" }).qualityScore).toBe(12.5);
    expect(scoreInspection({ ...ok, qualityResult: "FAIL" }).qualityScore).toBe(0);
    expect(scoreInspection({ ...ok, pucValid: false }).environmentalScore).toBe(12.5);
    expect(scoreInspection({ ...ok, pucValid: false, vehicleFitnessValid: false }).environmentalScore).toBe(0);
    expect(scoreInspection({ ...ok, ewayBillValid: false }).legalScore).toBeCloseTo(16.67, 2);
    expect(scoreInspection({ ...ok, drivingLicenceValid: false, ewayBillValid: false, fastagValid: false }).legalScore).toBe(0);
  });

  it("takes 5 delivery points per day late, floor 0", () => {
    expect(scoreInspection({ ...ok, receivedDate: "2026-11-12T09:00:00" })).toMatchObject({ deliveryScore: 15, daysLate: 2 });
    expect(scoreInspection({ ...ok, receivedDate: "2026-11-30T09:00:00" }).deliveryScore).toBe(0);
    expect(scoreInspection({ ...ok, receivedDate: "2026-11-08T09:00:00" }).deliveryScore).toBe(25); // early
    expect(scoreInspection({ ...ok, expectedDate: null })).toMatchObject({ deliveryScore: 25, daysLate: null });
    expect(daysLate("2026-11-10", "2026-11-11T23:00:00")).toBe(1);
  });

  it("totals and converts to stars", () => {
    const s = scoreInspection({ ...ok, qualityResult: "MINOR", fastagValid: false, receivedDate: "2026-11-11T10:00:00" });
    expect(s.totalScore).toBeCloseTo(12.5 + 25 + 16.67 + 20, 1);
    expect(s.stars).toBeCloseTo(s.totalScore / 20, 2);
  });
});

describe("rollups", () => {
  it("weighs recent deliveries more", () => {
    expect(rollingRating([])).toBeNull();
    expect(rollingRating([5, 1])!).toBeGreaterThan(3);
    expect(rollingRating([1, 5])!).toBeLessThan(3);
  });
  it("grades", () => {
    expect(ratingGrade(null, 0).label).toBe("Not rated");
    expect(ratingGrade(4.6, 2).label).toBe("Excellent");
    expect(ratingGrade(2, 5).label).toBe("Poor");
  });
});

describe("financial-year quarters", () => {
  it("Q1 = Apr–Jun", () => {
    const q = quarterOf(new Date(2026, 4, 15));
    expect(q.key).toBe("FY27-Q1");
    expect(q.label).toBe("Q1 FY27 (Apr–Jun 2026)");
  });
  it("Q4 = Jan–Mar", () => {
    expect(quarterOf(new Date(2027, 1, 1)).key).toBe("FY27-Q4");
    expect(quarterOf(new Date(2026, 11, 22)).key).toBe("FY27-Q3");
  });
  it("walks back", () => {
    expect(previousQuarter(quarterOf(new Date(2026, 3, 1))).key).toBe("FY26-Q4");
    expect(lastQuarters(4, new Date(2026, 11, 22)).map((q) => q.key)).toEqual(["FY26-Q4", "FY27-Q1", "FY27-Q2", "FY27-Q3"]);
  });
});
