// One-time setup of a fresh database: base records + an admin login + the first Highrise import.
// Run after `npm run db:push` (which creates the collections and indexes):
//   npm run setup-db -- admin@nyati.in "Full Name" "a-strong-password"
// Safe to re-run: existing records are kept; the admin's password is reset to the one given.
import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { mongoUrl } from "../src/lib/mongo-url.ts";
import { fetchHighriseFeed, importHighriseRows } from "../src/lib/highrise/import.ts";

if (existsSync(".env")) process.loadEnvFile(".env");
const [email, name, password] = process.argv.slice(2);
if (!email || !name || !password || password.length < 8) {
  console.error('Usage: npm run setup-db -- <admin email> "<full name>" "<password, 8+ chars>"');
  process.exit(1);
}
const db = new PrismaClient({ datasourceUrl: mongoUrl() });

const TERMS = [
  "1. Prices must be inclusive of all charges up to the delivery address unless stated separately.",
  "2. GST to be shown separately with HSN code and GSTIN.",
  "3. Material must conform to the specified grade/IS code; test certificates to accompany each lot.",
  "4. Delivery within site receiving hours only; unloading constraints as communicated.",
  "5. NYATI reserves the right to accept or reject any quotation in full or in part.",
].join("\n");
const CATEGORIES = ["Cement", "Steel", "Sand & Aggregates", "Masonry", "Ready-Mix Concrete", "Paint & Finishes", "Electrical", "Plumbing", "Waterproofing", "Shuttering", "Flooring & Tiles", "Doors & Windows", "General"];

try {
  if (!(await db.company.findFirst())) await db.company.create({ data: { name: "NYATI", legalName: "Nyati Engineers & Consultants Pvt. Ltd.", address: "Pune, Maharashtra" } });
  const admin = await db.user.upsert({
    where: { email: email.toLowerCase() },
    create: { email: email.toLowerCase(), name, passwordHash: await bcrypt.hash(password, 10), role: "ADMIN" },
    update: { name, passwordHash: await bcrypt.hash(password, 10), role: "ADMIN", isActive: true },
  });
  if (!(await db.rFQTemplate.findFirst())) await db.rFQTemplate.create({ data: { version: 1, name: "NYATI default RFQ (built-in)", kind: "BUILTIN", isActive: true, createdById: admin.id, terms: TERMS } });
  for (const c of CATEGORIES) await db.materialCategory.upsert({ where: { name: c }, create: { name: c }, update: {} });
  console.log(`Admin ready: ${admin.email}`);

  const url = process.env.HIGHRISE_FEED_URL;
  if (!url) console.log("HIGHRISE_FEED_URL is not set — skipped the Highrise import.");
  else {
    console.log("Importing the Highrise PO feed…");
    const { meta, rows } = await fetchHighriseFeed(url);
    const r = await importHighriseRows(db, rows);
    console.log(r ? `Imported ${r.rows} PO lines (${r.newLines} new, ${r.changedLines} changed): ${r.projectsCreated} projects, ${r.vendorsCreated} vendors, ${r.materialsCreated} materials created${r.baseline ? " — baseline import" : ""}.` : "Another import is running — try again in a few minutes.");
    console.log(`Highrise sync status: ${meta.status ?? "?"}, last sync ${meta.lastSyncAt ?? "never"}`);
    // The admin is a member of every project (admins see all projects anyway).
    const projects = await db.project.findMany({ select: { id: true } });
    for (const p of projects) await db.projectMember.upsert({ where: { projectId_userId: { projectId: p.id, userId: admin.id } }, create: { projectId: p.id, userId: admin.id }, update: {} });
  }
} finally {
  await db.$disconnect();
}
