import { requireUser, can } from "@/lib/auth";
import { projectScope } from "@/lib/project-context";
import { db } from "@/lib/db";
import { ratingGrade, lastQuarters, type PointerKey } from "@/lib/engine/rating";
import { quarterlyVendorReport, ratingTrend } from "@/lib/services/rating";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { RatingsView } from "./ratings-view";

export const metadata = { title: "Vendor Ratings" };

export default async function VendorRatingsPage({ searchParams }: { searchParams: { q?: string } }) {
  const user = await requireUser();
  const { ids, label, projects, all } = await projectScope(user);
  if (!ids.length) return <EmptyState title="No project selected" />;
  const quarters = lastQuarters(8);
  const quarter = quarters.find((q) => q.key === searchParams.q) ?? quarters[quarters.length - 1];

  const [inspections, report, trend] = await Promise.all([
    db.vendorInspection.findMany({
      where: { projectId: { in: ids } },
      orderBy: { receivedDate: "desc" },
      include: { vendor: { select: { id: true, name: true, status: true, overallRating: true } } },
    }),
    quarterlyVendorReport(ids, quarter),
    ratingTrend(ids, 6),
  ]);
  const pname = new Map(projects.map((p) => [p.id, p.name]));

  const byVendor = new Map<string, typeof inspections>();
  for (const i of inspections) byVendor.set(i.vendorId, [...(byVendor.get(i.vendorId) ?? []), i]);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const trendBy = new Map(trend.vendors.map((v) => [v.vendorId, v.points]));

  const league = [...byVendor.entries()]
    .map(([vendorId, xs]) => {
      const v = xs[0].vendor;
      const stars = Math.round(avg(xs.map((x) => x.stars)) * 100) / 100;
      const scores: Record<PointerKey, number> = {
        QUALITY: avg(xs.map((x) => x.qualityScore)),
        ENVIRONMENTAL: avg(xs.map((x) => x.environmentalScore)),
        LEGAL: avg(xs.map((x) => x.legalScore)),
        DELIVERY: avg(xs.map((x) => x.deliveryScore)),
      };
      const timed = xs.filter((x) => x.expectedDate);
      return {
        vendorId,
        name: v.name,
        status: v.status,
        stars,
        overall: v.overallRating,
        inspections: xs.length,
        grade: ratingGrade(stars, xs.length),
        scores,
        total: Math.round(avg(xs.map((x) => x.totalScore)) * 10) / 10,
        onTime: timed.length ? (timed.filter((x) => x.deliveryScore >= 25).length / timed.length) * 100 : null,
        lastChecked: xs[0].receivedDate.toISOString(),
        trend: (trendBy.get(vendorId) ?? []).map((s, i) => ({ label: trend.quarters[i].short, stars: s })),
      };
    })
    .sort((a, b) => b.stars - a.stars || b.inspections - a.inspections);

  return (
    <div>
      <PageHeader
        title="Vendor Ratings"
        description={`${label}. Site supervisors check every delivery on 4 pointers worth 25 % each: quality (against the Highrise GTN), environmental (PUC, vehicle fitness), legal (driving licence, E-way bill, FASTag) and delivery timeline.`}
      />
      <RatingsView
        showProject={all}
        canEmail={can(user, "manageVendors")}
        league={league}
        quarters={quarters.map((q) => ({ key: q.key, label: q.label, start: q.start.toISOString() })).reverse()}
        quarter={{ key: quarter.key, label: quarter.label, start: quarter.start.toISOString() }}
        report={report}
        trend={trend}
        inspections={inspections.slice(0, 500).map((i) => ({
          id: i.id,
          vendorId: i.vendorId,
          vendor: i.vendor.name,
          project: pname.get(i.projectId) ?? "",
          po: i.highrisePoNo ?? null,
          poId: i.poId,
          material: i.material,
          gtnNo: i.gtnNo,
          vehicleNo: i.vehicleNo,
          qualityResult: i.qualityResult,
          checks: { puc: i.pucValid, fitness: i.vehicleFitnessValid, licence: i.drivingLicenceValid, eway: i.ewayBillValid, fastag: i.fastagValid },
          scores: { QUALITY: i.qualityScore, ENVIRONMENTAL: i.environmentalScore, LEGAL: i.legalScore, DELIVERY: i.deliveryScore },
          total: i.totalScore,
          stars: i.stars,
          receivedDate: i.receivedDate.toISOString(),
          expectedDate: i.expectedDate?.toISOString() ?? null,
          checkedBy: i.checkedByName,
          remarks: i.remarks,
        }))}
      />
    </div>
  );
}
