"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { db } from "@/lib/db";
import { assertProjectAccess } from "@/lib/project-context";
import { recordInspection, sendQuarterlyReport } from "@/lib/services/rating";
import { quarterOf } from "@/lib/engine/rating";
import { run } from "../action-result";

const Check = z.object({
  qualityResult: z.enum(["PASS", "MINOR", "FAIL"]),
  gtnNo: z.string().max(60).optional(),
  vehicleNo: z.string().max(20).optional(),
  pucValid: z.boolean(),
  vehicleFitnessValid: z.boolean(),
  drivingLicenceValid: z.boolean(),
  ewayBillValid: z.boolean(),
  fastagValid: z.boolean(),
  remarks: z.string().max(500).optional(),
});

/** Supervisor's 4-pointer check of a delivery against a Highrise purchase order line. */
export async function inspectHighriseDelivery(input: { lineKey: string; receivedDate: string; expectedDate: string | null; check: z.infer<typeof Check> }) {
  return run(async () => {
    const user = await requireRole("SITE_ENGINEER", "PROCUREMENT_MANAGER");
    const check = Check.parse(input.check);
    const line = await db.highrisePOLine.findUniqueOrThrow({ where: { lineKey: input.lineKey } });
    if (!line.projectId || !line.vendorId) throw new Error("This Highrise line is not linked to a project and vendor yet — run a Highrise sync.");
    await assertProjectAccess(user, line.projectId);
    const received = new Date(input.receivedDate);
    if (Number.isNaN(received.getTime()) || received > new Date(Date.now() + 3600_000)) throw new Error("Enter a valid receipt date (not in the future)");
    await recordInspection(user, {
      ...check,
      vendorId: line.vendorId,
      projectId: line.projectId,
      highrisePoNo: line.poNo,
      highriseLineKey: line.lineKey,
      material: line.material,
      expectedDate: input.expectedDate ? new Date(input.expectedDate) : null,
      receivedDate: received,
    });
    revalidatePath("/deliveries");
    revalidatePath("/vendor-ratings");
    return undefined;
  });
}

/** Admin: (re)send the quarterly vendor rating report by email. */
export async function emailQuarterlyReport(quarterStartIso?: string) {
  return run(async () => {
    await requireRole("PROCUREMENT_MANAGER");
    const q = quarterOf(quarterStartIso ? new Date(quarterStartIso) : new Date());
    const r = await sendQuarterlyReport(q, { force: true });
    if (r.status !== "SENT") throw new Error(`Report queued but not sent yet (status ${r.status}). Check the email settings in System Settings.`);
    return { ...r, quarter: q.label };
  });
}
