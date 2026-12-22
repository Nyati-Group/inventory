"use server";

import { revalidatePath } from "next/cache";
import { db, notDeleted } from "@/lib/db";
import { getUser, requireRole } from "@/lib/auth";
import { accessibleProjects, assertProjectAccess } from "@/lib/project-context";
import { planningRows, combineRows } from "@/lib/planning";
import { parseCsv } from "@/lib/vendor-import";
import { audit } from "@/lib/audit";
import { run } from "../action-result";

/** One material across every project the user can see: stock, pending deliveries, 30/60/90-day need, recommendation. */
export async function getMaterialPlanAcrossProjects(materialId: string) {
  return run(async () => {
    const user = await getUser();
    if (!user) throw new Error("Not signed in");
    const projects = await accessibleProjects(user);
    const rows = await planningRows(projects.map((p) => p.id), { materialIds: [materialId] });
    const name = new Map(projects.map((p) => [p.id, p.name]));
    const total = combineRows(rows);
    return {
      perProject: rows
        .map((r) => ({ projectId: r.projectId, projectName: name.get(r.projectId) ?? "", stock: r.stock, pending: r.pending, forecast: r.forecast, recommended: r.recommended, daysOfCover: r.daysOfCover, status: r.status, demandSource: r.demandSource }))
        .sort((a, b) => a.projectName.localeCompare(b.projectName)),
      total: { stock: total.stock, pending: total.pending, forecast: total.forecast, recommended: total.recommended, tat: total.tat, reorderBy: total.reorderBy },
    };
  });
}

type Lookup = { projects: Map<string, string>; materials: Map<string, string> };

async function lookups(user: Awaited<ReturnType<typeof requireRole>>): Promise<Lookup> {
  const [projects, materials] = await Promise.all([
    db.project.findMany({ where: { deletedAt: notDeleted, id: { in: (await accessibleProjects(user)).map((p) => p.id) } }, select: { id: true, code: true, name: true, highriseName: true } }),
    db.material.findMany({ where: { deletedAt: notDeleted }, select: { id: true, code: true, name: true } }),
  ]);
  const k = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const pm = new Map<string, string>();
  for (const p of projects) for (const n of [p.code, p.name, p.highriseName]) if (n) pm.set(k(n), p.id);
  const mm = new Map<string, string>();
  for (const m of materials) {
    mm.set(k(m.code), m.id);
    if (!mm.has(k(m.name))) mm.set(k(m.name), m.id);
  }
  return { projects: pm, materials: mm };
}

function table(csv: string, required: string[]) {
  const rows = parseCsv(csv);
  const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  for (const r of required) if (!header.includes(r)) throw new Error(`CSV needs the column "${r}". Columns found: ${header.join(", ") || "none"}`);
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

const k = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const n = (s: string | undefined) => {
  if (!s) return null;
  const v = Number(s.replace(/[₹,\s]/g, ""));
  return Number.isFinite(v) ? v : null;
};

/**
 * Estimates (BOQ): project,material,estimated_qty,estimated_rate[,note].
 * `material` can be the material code or name; `project` the project code / name (optional when a project is given).
 */
export async function importEstimatesCsv(csv: string, projectId: string | null) {
  return run(async () => {
    const user = await requireRole("PROCUREMENT_MANAGER");
    if (projectId) await assertProjectAccess(user, projectId);
    const rows = table(csv, projectId ? ["material"] : ["project", "material"]);
    const lk = await lookups(user);
    const errors: string[] = [];
    let saved = 0;
    for (const [i, r] of rows.entries()) {
      const pid = r.project ? lk.projects.get(k(r.project)) : projectId;
      const mid = lk.materials.get(k(r.material ?? ""));
      if (!pid) { errors.push(`Row ${i + 2}: unknown project "${r.project}"`); continue; }
      if (!mid) { errors.push(`Row ${i + 2}: unknown material "${r.material}"`); continue; }
      const estimatedQty = n(r.estimated_qty ?? r.qty);
      const estimatedRate = n(r.estimated_rate ?? r.rate);
      if (estimatedQty === null && estimatedRate === null) { errors.push(`Row ${i + 2}: no estimated_qty or estimated_rate`); continue; }
      await db.materialEstimate.upsert({
        where: { projectId_materialId: { projectId: pid, materialId: mid } },
        create: { projectId: pid, materialId: mid, estimatedQty, estimatedRate, note: r.note || null },
        update: { estimatedQty, estimatedRate, note: r.note || null },
      });
      saved++;
    }
    await audit(user, "MaterialEstimate", projectId ?? "ALL", "CSV_IMPORT", { after: { saved, errors: errors.length } });
    revalidatePath("/procurement");
    revalidatePath("/reports");
    return { saved, errors: errors.slice(0, 20), errorCount: errors.length };
  });
}

/** Project plan (monthly material requirement): project,material,month(YYYY-MM),qty */
export async function importPlanCsv(csv: string, projectId: string | null) {
  return run(async () => {
    const user = await requireRole("PROCUREMENT_MANAGER");
    if (projectId) await assertProjectAccess(user, projectId);
    const rows = table(csv, projectId ? ["material", "month", "qty"] : ["project", "material", "month", "qty"]);
    const lk = await lookups(user);
    const errors: string[] = [];
    let saved = 0;
    for (const [i, r] of rows.entries()) {
      const pid = r.project ? lk.projects.get(k(r.project)) : projectId;
      const mid = lk.materials.get(k(r.material ?? ""));
      const m = /^(\d{4})-(\d{1,2})/.exec(r.month ?? "") ?? /^(\d{1,2})[/-](\d{4})$/.exec(r.month ?? "");
      const qty = n(r.qty);
      if (!pid) { errors.push(`Row ${i + 2}: unknown project "${r.project}"`); continue; }
      if (!mid) { errors.push(`Row ${i + 2}: unknown material "${r.material}"`); continue; }
      if (!m) { errors.push(`Row ${i + 2}: month must look like 2027-01`); continue; }
      if (qty === null || qty < 0) { errors.push(`Row ${i + 2}: qty must be a number`); continue; }
      const [year, mon] = m[1].length === 4 ? [Number(m[1]), Number(m[2])] : [Number(m[2]), Number(m[1])];
      if (mon < 1 || mon > 12) { errors.push(`Row ${i + 2}: invalid month`); continue; }
      const month = new Date(Date.UTC(year, mon - 1, 1));
      await db.materialPlan.upsert({
        where: { projectId_materialId_month: { projectId: pid, materialId: mid, month } },
        create: { projectId: pid, materialId: mid, month, qty },
        update: { qty },
      });
      saved++;
    }
    await audit(user, "MaterialPlan", projectId ?? "ALL", "CSV_IMPORT", { after: { saved, errors: errors.length } });
    revalidatePath("/procurement");
    return { saved, errors: errors.slice(0, 20), errorCount: errors.length };
  });
}
