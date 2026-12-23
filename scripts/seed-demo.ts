// Demo database for client presentations — realistic dummy data that exercises every screen, without Highrise.
//
//   npm run seed:demo                      → fills the database named "procurement-demo" (same cluster as .env)
//   npm run seed:demo -- --db my-demo      → another database (its name must contain "demo")
//
// The target database is EMPTIED first (it must be a demo database), then filled with:
//   4 projects · 25 materials · 12 vendors · 12 months of rates · stock with site issues · project plan & estimates
//   ~65 closed POs with GRNs and supervisor checks (5 quarters of vendor ratings) · open / partial / draft POs
//   RFQs at every stage (sent, quotes compared + negotiation, awaiting approval, ordered) · sample Highrise PO lines
// The admin login is the one in QUICK_LOGIN_ACCOUNTS (or pass --password "…"). The Highrise integration is switched
// off in the demo database, so nothing real is pulled into it. Point the app at it with MONGODB_DB="procurement-demo".
// Keep this file erasable-syntax only (Node type stripping).

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import PizZip from "pizzip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { scoreInspection, rollingRating } from "../src/lib/engine/rating.ts";
import { scoreQuotes } from "../src/lib/engine/scoring.ts";
import { computeLanded } from "../src/lib/engine/landed-cost.ts";
import { approxRoadKm, transitHoursFor } from "../src/lib/engine/geo.ts";
import { newToken, hashToken, encrypt } from "../src/lib/tokens.ts";
import { mongoUrl } from "../src/lib/mongo-url.ts";

if (fs.existsSync(".env")) process.loadEnvFile(".env");
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const DB_NAME = arg("db") ?? "procurement-demo";
if (!/demo/i.test(DB_NAME)) throw new Error(`Refusing to wipe "${DB_NAME}": the demo database name must contain "demo".`);
const datasourceUrl = mongoUrl({ ...process.env, MONGODB_DB: DB_NAME });
if (!datasourceUrl) throw new Error("Set MONGODB_URI in .env");
const db = new PrismaClient({ datasourceUrl });

const ADMIN_EMAIL = "admin@nyati.in";
const quick = (process.env.QUICK_LOGIN_ACCOUNTS ?? "").split(";").map((s) => s.trim()).find((s) => s.toLowerCase().startsWith(`${ADMIN_EMAIL}:`));
const ADMIN_PASSWORD = arg("password") ?? (quick ? quick.slice(ADMIN_EMAIL.length + 1) : undefined);
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) throw new Error('Pass --password "…" (8+ characters) or set QUICK_LOGIN_ACCOUNTS for admin@nyati.in in .env');

const APP_URL = (process.env.VENDOR_PORTAL_URL || process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const DAY = 86_400_000;
const now = new Date();
const YEAR = now.getFullYear();

// deterministic RNG → the same demo every time
let seed = 20261222;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const r2 = (n: number) => Math.round(n * 100) / 100;
const daysAgo = (d: number) => new Date(now.getTime() - d * DAY);
const daysAhead = (d: number) => new Date(now.getTime() + d * DAY);
const pad = (n: number, w = 4) => String(n).padStart(w, "0");
const ymd = (d: Date) => d.toISOString().slice(0, 10);

async function storeFile(prefix: string, name: string, data: Buffer, contentType: string) {
  const key = `${prefix}/${crypto.randomUUID()}-${name}`;
  await db.storedFile.create({ data: { key, contentType, size: data.length, data } });
  return key;
}

async function textPdf(lines: string[]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  let y = 800;
  for (const l of lines) {
    page.drawText(l, { x: 50, y, size: l === lines[0] ? 16 : 11, font });
    y -= l === lines[0] ? 28 : 18;
  }
  return Buffer.from(await pdf.save());
}

function textDocx(lines: string[]) {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map((l) => `<w:p><w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}

// ───────────────────────── reference data ─────────────────────────

const CATEGORIES = ["Cement", "Steel", "Sand & Aggregates", "Masonry", "Ready-Mix Concrete", "Paint & Finishes", "Electrical", "Plumbing", "Waterproofing", "Shuttering", "Flooring & Tiles", "Doors & Windows", "General"];

type M = { code: string; name: string; cat: string; unit: string; spec: string; rate: number; gst: number; hsn: string; reorder: number; weekly: number; poQty: number };
const MATERIALS: M[] = [
  { code: "CEM-OPC53", name: "OPC 53 Grade Cement", cat: "Cement", unit: "bag", spec: "IS 269, 50 kg bag", rate: 385, gst: 28, hsn: "2523", reorder: 600, weekly: 260, poQty: 1500 },
  { code: "CEM-PPC", name: "PPC Cement", cat: "Cement", unit: "bag", spec: "IS 1489, 50 kg bag", rate: 360, gst: 28, hsn: "2523", reorder: 500, weekly: 180, poQty: 1200 },
  { code: "STL-TMT08", name: "TMT Bar Fe500D 8 mm", cat: "Steel", unit: "tonne", spec: "IS 1786 Fe500D", rate: 58500, gst: 18, hsn: "7214", reorder: 8, weekly: 3, poQty: 15 },
  { code: "STL-TMT12", name: "TMT Bar Fe500D 12 mm", cat: "Steel", unit: "tonne", spec: "IS 1786 Fe500D", rate: 56800, gst: 18, hsn: "7214", reorder: 12, weekly: 5, poQty: 25 },
  { code: "STL-TMT16", name: "TMT Bar Fe500D 16 mm", cat: "Steel", unit: "tonne", spec: "IS 1786 Fe500D", rate: 56200, gst: 18, hsn: "7214", reorder: 10, weekly: 4, poQty: 20 },
  { code: "STL-BW18", name: "Binding Wire 18 SWG", cat: "Steel", unit: "kg", spec: "Annealed GI", rate: 86, gst: 18, hsn: "7217", reorder: 300, weekly: 90, poQty: 600 },
  { code: "AGG-MSAND", name: "M-Sand (Manufactured Sand)", cat: "Sand & Aggregates", unit: "m3", spec: "Zone II, IS 383", rate: 1450, gst: 5, hsn: "2505", reorder: 40, weekly: 22, poQty: 80 },
  { code: "AGG-RSAND", name: "River Sand", cat: "Sand & Aggregates", unit: "m3", spec: "Washed, Zone II", rate: 2250, gst: 5, hsn: "2505", reorder: 20, weekly: 6, poQty: 40 },
  { code: "AGG-20MM", name: "Coarse Aggregate 20 mm", cat: "Sand & Aggregates", unit: "m3", spec: "Crushed basalt, IS 383", rate: 1320, gst: 5, hsn: "2517", reorder: 40, weekly: 18, poQty: 80 },
  { code: "AGG-10MM", name: "Coarse Aggregate 10 mm", cat: "Sand & Aggregates", unit: "m3", spec: "Crushed basalt, IS 383", rate: 1380, gst: 5, hsn: "2517", reorder: 30, weekly: 10, poQty: 60 },
  { code: "MAS-REDBRK", name: "Red Clay Bricks", cat: "Masonry", unit: "nos", spec: "Class A, 230x110x75", rate: 9.2, gst: 12, hsn: "6901", reorder: 15000, weekly: 6000, poQty: 30000 },
  { code: "MAS-AAC150", name: "AAC Blocks 600x200x150", cat: "Masonry", unit: "m3", spec: "IS 2185 Part 3", rate: 4250, gst: 12, hsn: "6810", reorder: 40, weekly: 14, poQty: 80 },
  { code: "MAS-FLYASH", name: "Fly Ash Bricks", cat: "Masonry", unit: "nos", spec: "IS 12894, 230x110x75", rate: 6.6, gst: 12, hsn: "6815", reorder: 12000, weekly: 4000, poQty: 25000 },
  { code: "RMC-M25", name: "Ready Mix Concrete M25", cat: "Ready-Mix Concrete", unit: "m3", spec: "Pumpable, 20 mm agg.", rate: 5250, gst: 18, hsn: "3824", reorder: 40, weekly: 30, poQty: 120 },
  { code: "RMC-M30", name: "Ready Mix Concrete M30", cat: "Ready-Mix Concrete", unit: "m3", spec: "Pumpable, 20 mm agg.", rate: 5650, gst: 18, hsn: "3824", reorder: 40, weekly: 24, poQty: 100 },
  { code: "PNT-INTEMU", name: "Interior Acrylic Emulsion", cat: "Paint & Finishes", unit: "litre", spec: "Premium, washable", rate: 285, gst: 18, hsn: "3209", reorder: 50, weekly: 40, poQty: 600 },
  { code: "PNT-EXTEMU", name: "Exterior Acrylic Emulsion", cat: "Paint & Finishes", unit: "litre", spec: "Weatherproof", rate: 345, gst: 18, hsn: "3209", reorder: 50, weekly: 30, poQty: 400 },
  { code: "PNT-PUTTY", name: "Wall Putty", cat: "Paint & Finishes", unit: "kg", spec: "White cement based", rate: 22, gst: 18, hsn: "3214", reorder: 300, weekly: 250, poQty: 2000 },
  { code: "ELE-FRW25", name: "FR Copper Wire 2.5 sq mm", cat: "Electrical", unit: "coil", spec: "FRLS, 90 m coil", rate: 2150, gst: 18, hsn: "8544", reorder: 40, weekly: 12, poQty: 60 },
  { code: "ELE-FRW40", name: "FR Copper Wire 4 sq mm", cat: "Electrical", unit: "coil", spec: "FRLS, 90 m coil", rate: 3350, gst: 18, hsn: "8544", reorder: 30, weekly: 6, poQty: 40 },
  { code: "ELE-CND25", name: "PVC Conduit 25 mm", cat: "Electrical", unit: "nos", spec: "Heavy gauge, 3 m length", rate: 96, gst: 18, hsn: "3917", reorder: 50, weekly: 80, poQty: 600 },
  { code: "ELE-MCB32", name: "MCB 32A Single Pole", cat: "Electrical", unit: "nos", spec: "C-curve, 10 kA", rate: 215, gst: 18, hsn: "8536", reorder: 50, weekly: 25, poQty: 200 },
  { code: "PLB-CPVC25", name: "CPVC Pipe 1 inch", cat: "Plumbing", unit: "m", spec: "SDR 11", rate: 190, gst: 18, hsn: "3917", reorder: 50, weekly: 60, poQty: 500 },
  { code: "WPF-COMP", name: "Integral Waterproofing Compound", cat: "Waterproofing", unit: "kg", spec: "Liquid admixture", rate: 165, gst: 18, hsn: "3824", reorder: 300, weekly: 70, poQty: 400 },
  { code: "SHT-PLY12", name: "Shuttering Plywood 12 mm", cat: "Shuttering", unit: "nos", spec: "8x4 ft, film faced", rate: 1680, gst: 18, hsn: "4412", reorder: 50, weekly: 20, poQty: 150 },
];

// Sample sites: addresses and coordinates are placeholders.
const PROJECTS = [
  { code: "EVANIA", name: "Nyati Evania", hr: "NYATI EVANIA", area: "Wagholi", lat: 18.5793, lng: 73.9784, budget: 980_000_000, contact: ["Rahul Deshmukh", "+91 98220 11223"], pin: "412207" },
  { code: "EVOQUE", name: "Nyati Evoque", hr: "NYATI EVOQUE", area: "Hinjewadi", lat: 18.5913, lng: 73.7389, budget: 1_250_000_000, contact: ["Sameer Patil", "+91 98670 33445"], pin: "411057" },
  { code: "EMBLEM", name: "Nyati Emblem", hr: "NYATI EMBLEM", area: "Kharadi", lat: 18.5515, lng: 73.9348, budget: 1_400_000_000, contact: ["Nitin Gaikwad", "+91 98500 44556"], pin: "411014" },
  { code: "ELENOR", name: "Nyati Elenor", hr: "NYATI ELENOR", area: "Baner", lat: 18.559, lng: 73.7868, budget: 1_150_000_000, contact: ["Kiran Bhosale", "+91 99210 55667"], pin: "411045" },
];

type V = { name: string; contact: string; city: string; lat: number; lng: number; cats: string[]; radius: number; lead: number; terms: string; credit: number; quality: number; punctual: number; price: number; gstin: string };
const VENDORS: V[] = [
  { name: "Shree Ganesh Building Materials", contact: "Amit Joshi", city: "Pune", lat: 18.5793, lng: 73.9089, cats: ["Cement", "Sand & Aggregates", "Masonry"], radius: 80, lead: 2, terms: "30 days credit", credit: 30, quality: 0.95, punctual: 0.93, price: 1.0, gstin: "27AAGFS1234K1Z2" },
  { name: "Deccan Steel Traders", contact: "Prakash Kulkarni", city: "Pimpri", lat: 18.6298, lng: 73.7997, cats: ["Steel"], radius: 200, lead: 3, terms: "15 days credit", credit: 15, quality: 0.9, punctual: 0.85, price: 0.99, gstin: "27AADCD5678L1Z9" },
  { name: "Sahyadri Cement Depot", contact: "Neha Pawar", city: "Chakan", lat: 18.7606, lng: 73.8636, cats: ["Cement"], radius: 120, lead: 3, terms: "Against delivery", credit: 0, quality: 0.84, punctual: 0.72, price: 0.97, gstin: "27AAHFS9012M1Z4" },
  { name: "Pune Ready Mix Concrete", contact: "Vikram Shinde", city: "Hinjewadi", lat: 18.5913, lng: 73.7389, cats: ["Ready-Mix Concrete"], radius: 40, lead: 1, terms: "45 days credit", credit: 45, quality: 0.93, punctual: 0.92, price: 1.02, gstin: "27AAECP3456N1Z1" },
  { name: "Mahalaxmi Electricals", contact: "Sunil Mehta", city: "Pune", lat: 18.5167, lng: 73.8562, cats: ["Electrical", "Plumbing"], radius: 150, lead: 4, terms: "30 days credit", credit: 30, quality: 0.88, punctual: 0.8, price: 1.0, gstin: "27AAJFM7890P1Z6" },
  { name: "Konkan Aggregates & Sand Co.", contact: "Rajesh Mhatre", city: "Panvel", lat: 18.9894, lng: 73.1175, cats: ["Sand & Aggregates", "Masonry", "Cement"], radius: 160, lead: 3, terms: "15 days credit", credit: 15, quality: 0.78, punctual: 0.68, price: 0.95, gstin: "27AAKFK2345Q1Z3" },
  { name: "Mumbai Metro Steel", contact: "Farhan Shaikh", city: "Bhiwandi", lat: 19.2813, lng: 73.0483, cats: ["Steel", "Shuttering"], radius: 250, lead: 5, terms: "30 days credit", credit: 30, quality: 0.86, punctual: 0.78, price: 0.97, gstin: "27AALCM6789R1Z8" },
  { name: "Asian Coatings Distributors", contact: "Pooja Nair", city: "Thane", lat: 19.2183, lng: 72.9781, cats: ["Paint & Finishes", "Waterproofing"], radius: 300, lead: 3, terms: "30 days credit", credit: 30, quality: 0.94, punctual: 0.92, price: 1.01, gstin: "27AAMFA0123S1Z5" },
  { name: "Sinhgad Steel & Cement Mart", contact: "Manoj Jagtap", city: "Pune", lat: 18.4655, lng: 73.8346, cats: ["Cement", "Steel"], radius: 100, lead: 2, terms: "21 days credit", credit: 21, quality: 0.9, punctual: 0.9, price: 1.0, gstin: "27AANFS4567T1Z2" },
  { name: "Indrayani TMT Corporation", contact: "Suresh Rao", city: "Chakan", lat: 18.7469, lng: 73.8567, cats: ["Steel"], radius: 200, lead: 4, terms: "Advance 50%, balance on delivery", credit: 0, quality: 0.82, punctual: 0.7, price: 0.96, gstin: "27AAPCI8901U1Z7" },
  { name: "Maval Bricks & Blocks", contact: "Lakshmi Narayan", city: "Talegaon", lat: 18.7357, lng: 73.6755, cats: ["Masonry", "Sand & Aggregates"], radius: 90, lead: 3, terms: "15 days credit", credit: 15, quality: 0.85, punctual: 0.86, price: 0.97, gstin: "27AAQFM2345V1Z4" },
  { name: "Shivneri RMC & Building Solutions", contact: "Arun Prasad", city: "Wagholi", lat: 18.5808, lng: 73.9787, cats: ["Ready-Mix Concrete", "Waterproofing", "Electrical", "Shuttering"], radius: 60, lead: 2, terms: "30 days credit", credit: 30, quality: 0.91, punctual: 0.88, price: 1.03, gstin: "27AARCS6789W1Z9" },
];
const SUPERVISORS = ["R. Jadhav (site supervisor)", "S. Kale (site supervisor)", "P. More (site supervisor)", "A. Shaikh (site supervisor)"];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24);
// Vendor emails: DEMO_VENDOR_EMAIL (.env) or --vendor-email → name+vendor@domain (Gmail delivers +tags to the same inbox),
// and that address is also set as "Send all emails to". Without it: Resend's test inbox (nothing reaches a person).
const DEMO_INBOX = (arg("vendor-email") ?? process.env.DEMO_VENDOR_EMAIL ?? "").trim();
const vendorEmail = (name: string) => {
  if (!DEMO_INBOX) return `delivered+${slug(name)}@resend.dev`;
  const [local, domain] = DEMO_INBOX.split("@");
  return `${local}+${slug(name).slice(0, 16)}@${domain}`;
};
const vehicleNo = () => `MH${pick(["12", "14", "42", "46"])} ${String.fromCharCode(65 + Math.floor(rand() * 26))}${String.fromCharCode(65 + Math.floor(rand() * 26))} ${Math.floor(1000 + rand() * 8999)}`;

const counters = new Map<string, number>();
const nextNo = (key: string) => {
  const v = (counters.get(key) ?? 0) + 1;
  counters.set(key, v);
  return v;
};

async function main() {
  console.log(`Demo database: ${DB_NAME}`);
  console.log("Creating collections & indexes (prisma db push)…");
  const push = spawnSync("npx", ["prisma", "db", "push", "--skip-generate"], { stdio: "inherit", shell: true, env: { ...process.env, DATABASE_URL: datasourceUrl } });
  if (push.status !== 0) throw new Error("prisma db push failed");
  console.log("Clearing the demo database…");
  const listed = (await db.$runCommandRaw({ listCollections: 1, nameOnly: true })) as { cursor: { firstBatch: { name: string }[] } };
  for (const { name } of listed.cursor.firstBatch) {
    if (name.startsWith("system.")) continue;
    await db.$runCommandRaw({ delete: name, deletes: [{ q: {}, limit: 0 }] });
  }

  console.log("Company, admin, settings…");
  await db.company.create({ data: { name: "NYATI", legalName: "Nyati Engineers & Consultants Pvt. Ltd.", address: "Nyati Unitree, Yerwada, Pune 411006", gstin: "27AAACN1234A1Z5", pan: "AAACN1234A", email: "procurement@nyati.example", phone: "+91 20 6600 1000" } });
  const admin = await db.user.create({ data: { name: "NYATI Admin", email: ADMIN_EMAIL, passwordHash: await bcrypt.hash(ADMIN_PASSWORD!, 10), role: "ADMIN" } });
  const A = admin.id;
  await db.systemSetting.createMany({
    data: [
      { key: "highriseEnabled", value: false as never },
      { key: "emailRedirectTo", value: DEMO_INBOX as never },
      { key: "highriseImport", value: { at: daysAgo(0.1).toISOString(), rows: 0, newLines: 0, changedLines: 0, receipts: 0, projectsCreated: 0, vendorsCreated: 0, materialsCreated: 0, baseline: false } as never },
    ],
  });
  const tpl = await db.rFQTemplate.create({
    data: {
      version: 1,
      name: "NYATI default RFQ (built-in)",
      kind: "BUILTIN",
      isActive: true,
      createdById: A,
      terms: [
        "1. Prices must be inclusive of all charges up to the delivery address unless stated separately.",
        "2. GST to be shown separately with HSN code and GSTIN.",
        "3. Material must conform to the specified grade/IS code; test certificates to accompany each lot.",
        "4. Delivery within site receiving hours only; unloading constraints as communicated.",
        "5. NYATI reserves the right to accept or reject any quotation in full or in part.",
      ].join("\n"),
    },
  });

  console.log("Categories & materials…");
  const cats = new Map<string, string>();
  for (const c of CATEGORIES) cats.set(c, (await db.materialCategory.create({ data: { name: c } })).id);
  const mats = new Map<string, { id: string; m: M }>();
  for (const m of MATERIALS) {
    const row = await db.material.create({ data: { code: m.code, name: m.name, categoryId: cats.get(m.cat)!, unit: m.unit, spec: m.spec, gstPercent: m.gst, hsnCode: m.hsn } });
    mats.set(m.code, { id: row.id, m });
  }
  const mat = (code: string) => mats.get(code)!;

  console.log("Projects…");
  const projects: { id: string; p: (typeof PROJECTS)[number]; address: string }[] = [];
  for (const p of PROJECTS) {
    const address = `Sample site address, ${p.area}, Pune ${p.pin}`;
    const row = await db.project.create({
      data: {
        code: p.code,
        name: p.name,
        highriseName: p.hr,
        client: "Nyati Group",
        status: "ACTIVE",
        startDate: daysAgo(480),
        endDate: daysAhead(620),
        budget: p.budget,
        siteAddress: address,
        city: "Pune",
        state: "Maharashtra",
        pincode: p.pin,
        lat: p.lat,
        lng: p.lng,
        siteContactName: p.contact[0],
        siteContactPhone: p.contact[1],
        receivingHours: "08:00–19:00, Mon–Sat",
        unloadingConstraints: "Max 10-wheeler truck; no entry 22:00–06:00",
        settings: { create: { reminderHoursBefore: [24, 3], financeApprovalThreshold: 500000 } },
        members: { create: [{ userId: A }] },
        approvalRules: { create: [{ userId: A, level: 1, label: "Project Head", minAmount: 0 }] },
      },
    });
    projects.push({ id: row.id, p, address });
  }
  const proj = (code: string) => projects.find((x) => x.p.code === code)!;

  console.log("Vendors & project vendor books…");
  const vendors: { id: string; v: V }[] = [];
  for (const v of VENDORS) {
    const vendorMats = MATERIALS.filter((m) => v.cats.includes(m.cat));
    const row = await db.vendor.create({
      data: {
        name: v.name,
        contactPerson: v.contact,
        emails: [vendorEmail(v.name)],
        phone: `+91 9${Math.floor(100000000 + rand() * 899999999)}`,
        gstin: v.gstin,
        pan: v.gstin.slice(2, 12),
        address: `${v.city} industrial area`,
        city: v.city,
        state: "Maharashtra",
        lat: v.lat,
        lng: v.lng,
        serviceRadiusKm: v.radius,
        leadTimeDays: v.lead,
        paymentTerms: v.terms,
        creditDays: v.credit,
        bankName: "HDFC Bank",
        bankAccountMasked: `XXXXXX${Math.floor(1000 + rand() * 8999)}`,
        bankIfsc: "HDFC0000123",
        isPreferred: v.quality > 0.92,
        highriseName: v.name.toUpperCase(),
        categories: { create: v.cats.map((c) => ({ categoryId: cats.get(c)! })) },
        materials: { create: vendorMats.map((m) => ({ materialId: mat(m.code).id })) },
      },
    });
    vendors.push({ id: row.id, v });
  }
  const vend = (i: number) => vendors[i];
  const book: { projectId: string; vendorId: string; distanceKm: number; transitHours: number }[] = [];
  for (const pr of projects)
    for (const x of vendors) {
      const km = approxRoadKm({ lat: pr.p.lat, lng: pr.p.lng }, x.v);
      book.push({ projectId: pr.id, vendorId: x.id, distanceKm: km, transitHours: transitHoursFor(km) });
    }
  await db.projectVendor.createMany({ data: book.map((b) => ({ ...b, distanceSource: "HAVERSINE" })) });
  const eligible = (projectId: string, cat: string) => vendors.filter((x) => x.v.cats.includes(cat) && (book.find((b) => b.projectId === projectId && b.vendorId === x.id)?.distanceKm ?? 999) <= x.v.radius);

  console.log("12 months of rates, stock and site issues…");
  // Materials that run low on purpose (Planning shows them in red with "Reorder now").
  const LOW: Record<string, string[]> = { EVANIA: ["CEM-OPC53", "STL-TMT12", "AGG-MSAND"], EVOQUE: ["MAS-AAC150", "PNT-PUTTY", "ELE-FRW25"], EMBLEM: ["STL-TMT16", "RMC-M30", "CEM-PPC"], ELENOR: ["RMC-M25", "PLB-CPVC25", "AGG-20MM"] };
  const rates: { projectId: string; materialId: string; vendorId: string; poNumber: string; qty: number; rate: number; date: Date }[] = [];
  const ledger: { projectId: string; materialId: string; type: "IN" | "OUT" | "ADJUST"; qty: number; balanceAfter: number; refType: string; note: string; createdById: string; createdAt: Date }[] = [];
  const lastRate = new Map<string, { rate: number; date: Date; vendorId: string }>();
  for (const pr of projects) {
    const scale = 0.8 + rand() * 0.5; // project size
    for (const m of MATERIALS) {
      const { id } = mat(m.code);
      const vs = eligible(pr.id, m.cat);
      let rate = m.rate * (0.9 + rand() * 0.05);
      for (let month = 12; month >= 1; month--) {
        const buys = 1 + Math.floor(rand() * 2);
        for (let b = 0; b < buys; b++) {
          rate = rate * (1 + (rand() - 0.42) * 0.035); // gentle upward drift
          const x = vs.length ? pick(vs) : pick(vendors);
          const r = r2(rate * x.v.price);
          const date = daysAgo(month * 30 - Math.floor(rand() * 25));
          rates.push({ projectId: pr.id, materialId: id, vendorId: x.id, poNumber: `HIST-${pr.p.code}-${month}${b}${m.code.slice(-3)}`, qty: Math.round(m.poQty * (0.5 + rand() * 0.7)), rate: r, date });
          const k = `${pr.id}:${id}`;
          if (!lastRate.has(k) || date > lastRate.get(k)!.date) lastRate.set(k, { rate: r, date, vendorId: x.id });
        }
      }
      // Weekly issues to site over the last 13 weeks drive the "issues" demand forecast.
      const weekly = m.weekly * scale;
      const issues: { qty: number; at: Date }[] = [];
      for (let w = 13; w >= 1; w--) issues.push({ qty: Math.max(1, Math.round(weekly * (0.7 + rand() * 0.6))), at: daysAgo(w * 7 - Math.floor(rand() * 5)) });
      const low = LOW[pr.p.code].includes(m.code);
      const current = low ? Math.round(m.reorder * (0.35 + rand() * 0.4)) : Math.round(Math.max(m.reorder * 1.2, weekly * (3 + rand() * 4)));
      const totalIssued = issues.reduce((a, b) => a + b.qty, 0);
      let bal = current + totalIssued;
      ledger.push({ projectId: pr.id, materialId: id, type: "ADJUST", qty: bal, balanceAfter: bal, refType: "OPENING", note: "Opening balance (physical count)", createdById: A, createdAt: daysAgo(95) });
      for (const is of issues) {
        bal -= is.qty;
        ledger.push({ projectId: pr.id, materialId: id, type: "OUT", qty: is.qty, balanceAfter: bal, refType: "ISSUE", note: pick(["Issued to Tower A slab", "Issued to Tower B columns", "Issued to podium works", "Issued for blockwork, floor " + (2 + Math.floor(rand() * 18)), "Issued to finishing contractor"]), createdById: A, createdAt: is.at });
      }
      const lr = lastRate.get(`${pr.id}:${id}`);
      await db.materialProjectStock.create({ data: { projectId: pr.id, materialId: id, currentQty: current, reorderLevel: m.reorder, lastRate: lr?.rate, lastRateAt: lr?.date } });
    }
  }
  for (let i = 0; i < rates.length; i += 1000) await db.rateHistory.createMany({ data: rates.slice(i, i + 1000) });
  for (let i = 0; i < ledger.length; i += 1000) await db.stockLedger.createMany({ data: ledger.slice(i, i + 1000) });
  for (const [k, v] of lastRate) await db.vendorMaterial.updateMany({ where: { vendorId: v.vendorId, materialId: k.split(":")[1] }, data: { lastRate: v.rate } });

  console.log("Project plan (next 4 months) and estimates (BOQ)…");
  const planRows: { projectId: string; materialId: string; month: Date; qty: number }[] = [];
  const estRows: { projectId: string; materialId: string; estimatedQty: number; estimatedRate: number; note: string }[] = [];
  const PLANNED = ["CEM-OPC53", "CEM-PPC", "STL-TMT12", "STL-TMT16", "AGG-MSAND", "AGG-20MM", "RMC-M25", "RMC-M30", "MAS-AAC150", "MAS-REDBRK"];
  for (const pr of projects) {
    for (const m of MATERIALS) {
      const { id } = mat(m.code);
      if (PLANNED.includes(m.code)) {
        for (let k = 0; k < 4; k++) {
          const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1));
          planRows.push({ projectId: pr.id, materialId: id, month, qty: Math.round(m.weekly * 4.3 * (0.85 + k * 0.08 + rand() * 0.3)) });
        }
      }
      const histQty = rates.filter((r) => r.projectId === pr.id && r.materialId === id).reduce((a, b) => a + b.qty, 0);
      estRows.push({ projectId: pr.id, materialId: id, estimatedQty: Math.round(histQty * (0.95 + rand() * 0.35)), estimatedRate: r2(m.rate * (0.94 + rand() * 0.08)), note: "BOQ rev. 2" });
    }
  }
  await db.materialPlan.createMany({ data: planRows });
  await db.materialEstimate.createMany({ data: estRows });

  console.log("Closed purchase orders, GRNs and supervisor checks (5 quarters)…");
  const ratingsByVendor = new Map<string, { stars: number; projectId: string; at: Date }[]>();
  const PO_PLAN: Record<string, [string, number[]][]> = {
    EVANIA: [["CEM-OPC53", [0, 2, 8, 0]], ["STL-TMT12", [1, 9, 6]], ["AGG-MSAND", [0, 5, 10]], ["RMC-M25", [11, 3, 11]], ["ELE-FRW25", [4, 4]], ["PNT-INTEMU", [7, 7]]],
    EVOQUE: [["MAS-AAC150", [10, 0, 5]], ["STL-TMT08", [1, 6, 9]], ["RMC-M30", [3, 3, 3]], ["PNT-PUTTY", [7, 7]], ["CEM-PPC", [8, 2, 0]], ["ELE-CND25", [4, 11]]],
    EMBLEM: [["STL-TMT16", [6, 1, 9, 6]], ["CEM-PPC", [2, 0, 8]], ["AGG-20MM", [5, 0, 10]], ["RMC-M30", [3, 11]], ["WPF-COMP", [7, 11]], ["SHT-PLY12", [6, 11]]],
    ELENOR: [["RMC-M25", [3, 3, 11]], ["CEM-OPC53", [8, 0, 2]], ["PLB-CPVC25", [4, 4]], ["MAS-REDBRK", [10, 0, 5]], ["STL-BW18", [1, 9]], ["PNT-EXTEMU", [7, 7]]],
  };
  for (const pr of projects) {
    for (const [code, vIdx] of PO_PLAN[pr.p.code]) {
      const { id: materialId, m } = mat(code);
      for (let k = 0; k < vIdx.length; k++) {
        const { id: vendorId, v } = vend(vIdx[k]);
        const created = daysAgo(440 - k * (400 / vIdx.length) - Math.floor(rand() * 30));
        const q = m.poQty;
        const rate = r2(m.rate * v.price * (0.93 + rand() * 0.07));
        const sub = r2(q * rate);
        const gst = r2((sub * m.gst) / 100);
        const freight = m.unit === "tonne" ? 6000 : 2500;
        const promised = new Date(created.getTime() + (v.lead + 2) * DAY);
        const late = rand() > v.punctual ? 1 + Math.floor(rand() * 4) : 0;
        const received = new Date(promised.getTime() + late * DAY);
        const rejected = rand() > v.quality ? Math.round(q * 0.04) : 0;
        const accepted = q - rejected;
        const year = created.getFullYear();
        const po = await db.purchaseOrder.create({
          data: {
            number: `PO-${pr.p.code}-${year}-${pad(nextNo(`PO:${pr.p.code}:${year}`))}`,
            projectId: pr.id,
            vendorId,
            status: "CLOSED",
            source: "MANUAL",
            subtotal: sub,
            gstTotal: gst,
            freight,
            total: r2(sub + gst + freight),
            paymentTerms: v.terms,
            creditDays: v.credit,
            expectedDeliveryDate: promised,
            promisedDeliveryDate: promised,
            deliveryAddress: pr.address,
            approvedById: A,
            approvedAt: created,
            sentAt: created,
            acceptedAt: new Date(created.getTime() + (6 + rand() * 40) * 3600_000),
            deliveredAt: received,
            closedAt: new Date(received.getTime() + 5 * DAY),
            createdAt: created,
            createdById: A,
            items: { create: { materialId, description: `${m.name} — ${m.spec}`, quantity: q, unit: m.unit, unitRate: rate, gstPercent: m.gst, amount: sub, receivedQty: q, acceptedQty: accepted } },
          },
          include: { items: true },
        });
        await db.rateHistory.create({ data: { projectId: pr.id, materialId, vendorId, poId: po.id, poNumber: po.number, qty: q, rate, date: created } });
        const ryear = received.getFullYear();
        const grn = await db.gRN.create({
          data: {
            number: `GRN-${pr.p.code}-${ryear}-${pad(nextNo(`GRN:${pr.p.code}:${ryear}`))}`,
            poId: po.id,
            projectId: pr.id,
            receivedAt: received,
            challanNo: `DC-${Math.floor(1000 + rand() * 9000)}`,
            receivedById: A,
            items: { create: { poItemId: po.items[0].id, materialId, deliveredQty: q, acceptedQty: accepted, rejectedQty: rejected, rejectionReason: rejected ? "Damaged / below spec" : null } },
            qualityCheck: { create: { specMatch: rejected === 0, noDamage: rejected === 0, packagingOk: true, testCertProvided: v.quality > 0.85, photoKeys: [] } },
          },
        });
        if (rejected) await db.returnRequest.create({ data: { grnId: grn.id, poId: po.id, vendorId, materialId, qty: rejected, reason: "Damaged / below spec", status: "REPLACED", resolvedAt: new Date(received.getTime() + 3 * DAY) } });
        const check = {
          qualityResult: (rejected ? (rand() < 0.5 ? "FAIL" : "MINOR") : rand() > v.quality + 0.04 ? "MINOR" : "PASS") as "PASS" | "MINOR" | "FAIL",
          pucValid: rand() < 0.88 + v.quality * 0.1,
          vehicleFitnessValid: rand() < 0.9,
          drivingLicenceValid: rand() < 0.97,
          ewayBillValid: rand() < v.quality,
          fastagValid: rand() < 0.94,
          expectedDate: promised,
          receivedDate: received,
        };
        const res = scoreInspection(check);
        await db.vendorInspection.create({
          data: {
            vendorId,
            projectId: pr.id,
            poId: po.id,
            grnId: grn.id,
            material: m.name,
            gtnNo: `GTN-${Math.floor(10000 + rand() * 89999)}`,
            vehicleNo: vehicleNo(),
            ...check,
            qualityScore: res.qualityScore,
            environmentalScore: res.environmentalScore,
            legalScore: res.legalScore,
            deliveryScore: res.deliveryScore,
            totalScore: res.totalScore,
            stars: res.stars,
            remarks: res.totalScore < 60 ? "Vendor informed; documents to be corrected on next trip" : null,
            checkedById: A,
            checkedByName: pick(SUPERVISORS),
            createdAt: received,
          },
        });
        const list = ratingsByVendor.get(vendorId) ?? [];
        list.push({ stars: res.stars, projectId: pr.id, at: received });
        ratingsByVendor.set(vendorId, list);
      }
    }
  }
  for (const [vendorId, list] of ratingsByVendor) {
    list.sort((a, b) => b.at.getTime() - a.at.getTime());
    await db.vendor.update({ where: { id: vendorId }, data: { overallRating: rollingRating(list.map((x) => x.stars)), completedOrders: list.length } });
    for (const pr of projects) {
      const pl = list.filter((x) => x.projectId === pr.id);
      if (pl.length) await db.projectVendor.updateMany({ where: { vendorId, projectId: pr.id }, data: { rating: rollingRating(pl.map((x) => x.stars)), ratedOrders: pl.length } });
    }
  }

  // ───────────────────────── live work ─────────────────────────
  console.log("Live RFQs: sent, compared + negotiation, awaiting approval, ordered…");
  type Quote = { vendor: number; method: "TEXT" | "PDF" | "DOCX"; lines: string[]; unitRate: number; qty?: number; freight: number; loading?: number; deliveryDays: number; paymentTerms: string; creditDays: number; validityDays: number; warranty?: string; deviations?: string[]; submittedHoursAgo: number };
  async function liveRfq(o: { project: string; code: string; qty: number; vendors: number[]; quotes: Quote[]; status: "SENT" | "PARTIALLY_RESPONDED" | "CLOSED" | "AWAITING_APPROVAL" | "ORDERED"; sentDaysAgo: number; deliverInDays: number; deadlineHours: number; notes: string }) {
    const pr = proj(o.project);
    const { id: materialId, m } = mat(o.code);
    const sentAt = daysAgo(o.sentDaysAgo);
    const deadline = new Date(now.getTime() + o.deadlineHours * 3600_000);
    const rfq = await db.rFQ.create({
      data: {
        number: `RFQ-${pr.p.code}-${YEAR}-${pad(nextNo(`RFQ:${pr.p.code}:${YEAR}`))}`,
        projectId: pr.id,
        status: o.status,
        expectedDeliveryDate: daysAhead(o.deliverInDays),
        deadline,
        deliveryAddress: pr.address,
        notes: o.notes,
        templateId: tpl.id,
        createdById: A,
        createdAt: sentAt,
        items: { create: { materialId, quantity: o.qty, unit: m.unit, spec: m.spec } },
      },
    });
    const versions = new Map<number, { id: string; rvId: string; vendorId: string }>();
    for (const vi of o.vendors) {
      const { id: vendorId, v } = vend(vi);
      const token = newToken();
      const pv = book.find((b) => b.projectId === pr.id && b.vendorId === vendorId);
      const quote = o.quotes.find((q) => q.vendor === vi);
      const rv = await db.rFQVendor.create({
        data: {
          rfqId: rfq.id,
          vendorId,
          tokenHash: hashToken(token),
          tokenCipher: encrypt(token),
          tokenExpiresAt: new Date(deadline.getTime() + 7 * DAY),
          deadline,
          status: quote ? "RESPONDED" : vi % 2 ? "OPENED" : "SENT",
          sentAt,
          openedAt: quote || vi % 2 ? new Date(sentAt.getTime() + 2 * 3600_000) : null,
          respondedAt: quote ? new Date(now.getTime() - quote.submittedHoursAgo * 3600_000) : null,
          distanceKm: pv?.distanceKm,
        },
      });
      const link = `${APP_URL}/vendor/rfq/${token}`;
      await db.emailLog.create({
        data: {
          idempotencyKey: `rfqv:${rv.id}:invite:`,
          to: [vendorEmail(v.name)],
          subject: `RFQ ${rfq.number}: ${m.name} for ${pr.p.name}`,
          html: `<p>Dear ${v.contact},</p><p>NYATI invites you to quote for ${o.qty} ${m.unit} of ${m.name}.</p><p><a href="${link}">Submit Quotation</a></p><p>${link}</p>`,
          status: "SENT",
          provider: "demo-seed",
          sentAt,
          relatedType: "RFQVendor",
          relatedId: rv.id,
          projectId: pr.id,
          createdAt: sentAt,
        },
      });
      if (!quote) continue;
      const q = await db.quotation.create({ data: { rfqVendorId: rv.id, rfqId: rfq.id, vendorId, referenceNo: `QT-${YEAR}-${pad(nextNo(`QT:${YEAR}`), 5)}` } });
      const qQty = quote.qty ?? o.qty;
      const landed = computeLanded({ items: [{ quantity: qQty, unitRate: quote.unitRate, gstPercent: m.gst }], freight: quote.freight, loading: quote.loading ?? 0 });
      const submittedAt = new Date(now.getTime() - quote.submittedHoursAgo * 3600_000);
      const ver = await db.quotationVersion.create({
        data: {
          quotationId: q.id,
          versionNo: 1,
          method: quote.method,
          rawText: quote.lines.join("\n"),
          parseStatus: "CONFIRMED",
          confidence: 0.94,
          unitRate: quote.unitRate,
          quantity: qQty,
          unit: m.unit,
          gstPercent: m.gst,
          freight: quote.freight,
          loading: quote.loading ?? 0,
          subtotal: landed.subtotal,
          gstTotal: landed.gstTotal,
          statedTotal: landed.landedCost,
          landedCost: landed.landedCost,
          deliveryDays: quote.deliveryDays,
          deliveryDate: new Date(submittedAt.getTime() + quote.deliveryDays * DAY),
          paymentTerms: quote.paymentTerms,
          creditDays: quote.creditDays,
          validityDays: quote.validityDays,
          warranty: quote.warranty ?? null,
          deviations: quote.deviations ?? [],
          submittedAt,
          reviewedById: A,
          reviewedAt: new Date(submittedAt.getTime() + 3600_000),
          items: { create: { description: `${m.name} — ${m.spec}`, unit: m.unit, quantity: qQty, unitRate: quote.unitRate, gstPercent: m.gst, amount: landed.subtotal } },
        },
      });
      if (quote.method !== "TEXT") {
        const isPdf = quote.method === "PDF";
        const data = isPdf ? await textPdf(quote.lines) : textDocx(quote.lines);
        const mime = isPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        const name = `quotation.${isPdf ? "pdf" : "docx"}`;
        const key = await storeFile(`quotations/${q.id}`, name, data, mime);
        await db.quotationDocument.create({ data: { versionId: ver.id, fileKey: key, fileName: name, mimeType: mime, size: data.length } });
      }
      await db.quotation.update({ where: { id: q.id }, data: { activeVersionId: ver.id } });
      versions.set(vi, { id: ver.id, rvId: rv.id, vendorId });
    }
    return { rfq, pr, m, materialId, versions };
  }

  // Score an RFQ's active quotations the same way the app does, and store the comparison.
  async function compare(rfqId: string) {
    const rfq = await db.rFQ.findUniqueOrThrow({ where: { id: rfqId }, include: { items: true, project: { include: { settings: true } }, vendors: true, quotations: { include: { activeVersion: true, vendor: true } } } });
    const s = rfq.project.settings!;
    const weights = { price: s.weightPrice, delivery: s.weightDelivery, proximity: s.weightProximity, rating: s.weightRating, commercial: s.weightCommercial };
    const quotes = rfq.quotations.filter((q) => q.activeVersion?.landedCost != null).map((q) => {
      const v = q.activeVersion!;
      const pv = book.find((b) => b.projectId === rfq.projectId && b.vendorId === q.vendorId);
      return {
        vendorId: q.vendorId,
        vendorName: q.vendor.name,
        versionId: v.id,
        landedCost: v.landedCost!,
        unitRate: v.unitRate!,
        quantityOffered: v.quantity ?? rfq.items[0].quantity,
        deliveryDate: v.deliveryDate?.toISOString() ?? null,
        distanceKm: pv?.distanceKm ?? null,
        transitHours: pv?.transitHours ?? null,
        serviceRadiusKm: q.vendor.serviceRadiusKm,
        vendorRating: q.vendor.overallRating,
        completedOrders: q.vendor.completedOrders,
        onTimePct: null,
        creditDays: v.creditDays,
        validityDays: v.validityDays,
        warranty: v.warranty,
        deviations: v.deviations,
        blacklisted: false,
        quoteSubmittedAt: v.submittedAt.toISOString(),
      };
    });
    const result = scoreQuotes(quotes, { quantityRequired: rfq.items[0].quantity, expectedDate: rfq.expectedDeliveryDate.toISOString(), maxDelayDays: s.maxDelayDays }, weights);
    await db.comparisonRun.updateMany({ where: { rfqId, isLatest: true }, data: { isLatest: false } });
    return db.comparisonRun.create({
      data: {
        rfqId,
        weights: weights as never,
        recommendedVendorId: result.recommended?.vendorId ?? null,
        runnerUpVendorId: result.runnerUp?.vendorId ?? null,
        explanation: result.explanation,
        whyNotCheapest: result.whyNotCheapest,
        splitSuggestion: (result.split ?? undefined) as never,
        respondedCount: rfq.vendors.filter((v) => v.status === "RESPONDED").length,
        invitedCount: rfq.vendors.length,
        scores: { create: result.scored.map((x) => ({ vendorId: x.vendorId, quotationVersionId: x.versionId, landedCost: x.landedCost, priceScore: x.priceScore, deliveryScore: x.deliveryScore, proximityScore: x.proximityScore, ratingScore: x.ratingScore, commercialScore: x.commercialScore, totalScore: x.totalScore, rank: x.rank, disqualified: x.disqualified, disqualifyReason: x.disqualifyReasons.join("; ") || null, badges: x.badges })) },
      },
    });
  }

  // 1) Evania cement — 3 quotes compared, negotiation round with Shree Ganesh and their revised offer.
  const r1 = await liveRfq({
    project: "EVANIA",
    code: "CEM-OPC53",
    qty: 2000,
    vendors: [0, 2, 5, 8],
    status: "PARTIALLY_RESPONDED",
    sentDaysAgo: 3,
    deliverInDays: 7,
    deadlineHours: 30,
    notes: "Deliver in 2 lots as per slab schedule; test certificates mandatory.",
    quotes: [
      { vendor: 0, method: "TEXT", unitRate: 372, freight: 8000, loading: 4000, deliveryDays: 3, paymentTerms: "30 days credit", creditDays: 30, validityDays: 15, submittedHoursAgo: 60, lines: ["Shree Ganesh Building Materials — Quotation", "Item: OPC 53 Grade Cement (UltraTech / ACC), 50 kg bags", "Quantity: 2000 bags", "Unit Rate: Rs. 372 per bag", "GST @ 28%", "Freight: Rs. 8,000 · Unloading: Rs. 4,000", "Delivery within 3 days of PO", "Payment terms: 30 days credit", "Validity: 15 days"] },
      { vendor: 2, method: "PDF", unitRate: 358, freight: 14000, deliveryDays: 9, paymentTerms: "Against delivery", creditDays: 0, validityDays: 7, submittedHoursAgo: 48, lines: ["SAHYADRI CEMENT DEPOT - QUOTATION", "Ref No: SCD-7781", "OPC 53 Grade Cement, 50 kg bag - Qty: 2000 bags", "Rate: Rs. 358 per bag (ex-works)", "GST @ 28%", "Transport charges: Rs. 14,000", "Delivery within 9 days", "Payment: Against delivery", "Validity: 7 days"] },
      { vendor: 8, method: "DOCX", unitRate: 366, freight: 9000, deliveryDays: 4, paymentTerms: "21 days credit", creditDays: 21, validityDays: 10, warranty: "Test certificate with every lot", submittedHoursAgo: 30, lines: ["Sinhgad Steel & Cement Mart", "Quotation No: SSCM/2026/114", "Material: OPC 53 Grade Cement - Quantity: 2000 bags", "Unit Rate: Rs. 366 per bag", "GST @ 28%", "Freight: Rs. 9,000", "Delivery within 4 days", "Payment terms: 21 days credit", "Validity: 10 days"] },
    ],
  });
  {
    const sg = r1.versions.get(0)!;
    const round = await db.negotiationRound.create({
      data: {
        rfqId: r1.rfq.id,
        rfqVendorId: sg.rvId,
        vendorId: sg.vendorId,
        roundNo: 1,
        versionId: sg.id,
        versionNo: 1,
        message: "We are close. Please revise the rate and include unloading; payment terms are fine.",
        sentToVendor: true,
        createdById: A,
        createdByName: admin.name,
        createdAt: daysAgo(2),
        fields: [
          { key: "unitRate", label: "Rate (₹/bag)", quoted: "₹372.00", status: "COUNTER", counter: "₹360", comment: "Sahyadri quoted ₹358; match closer to market" },
          { key: "gstPercent", label: "GST %", quoted: "28%", status: "ACCEPTED", counter: null, comment: null },
          { key: "freight", label: "Freight / loading / other charges", quoted: "₹12,000", status: "REJECTED", counter: null, comment: "Unloading should be included in the rate" },
          { key: "delivery", label: "Delivery", quoted: "3 days", status: "ACCEPTED", counter: null, comment: null },
          { key: "paymentTerms", label: "Payment terms", quoted: "30 days credit · 30 days credit", status: "ACCEPTED", counter: null, comment: "OK" },
          { key: "validityDays", label: "Validity", quoted: "15 days", status: "ACCEPTED", counter: null, comment: null },
          { key: "warranty", label: "Warranty / guarantee", quoted: "—", status: "COUNTER", counter: "Test certificate with every lot", comment: null },
        ] as never,
      },
    });
    // Vendor's revised offer (version 2) after the round.
    const { m } = mat("CEM-OPC53");
    const landed = computeLanded({ items: [{ quantity: 2000, unitRate: 364, gstPercent: m.gst }], freight: 8000, loading: 0 });
    const submittedAt = daysAgo(1);
    const v2 = await db.quotationVersion.create({
      data: {
        quotationId: (await db.quotation.findUniqueOrThrow({ where: { rfqVendorId: sg.rvId } })).id,
        versionNo: 2,
        method: "TEXT",
        rawText: "Revised offer after negotiation: Rs. 364 per bag, unloading included, freight Rs. 8,000. Test certificate with every lot. 30 days credit, delivery in 3 days.",
        parseStatus: "CONFIRMED",
        confidence: 0.96,
        unitRate: 364,
        quantity: 2000,
        unit: m.unit,
        gstPercent: m.gst,
        freight: 8000,
        subtotal: landed.subtotal,
        gstTotal: landed.gstTotal,
        statedTotal: landed.landedCost,
        landedCost: landed.landedCost,
        deliveryDays: 3,
        deliveryDate: new Date(submittedAt.getTime() + 3 * DAY),
        paymentTerms: "30 days credit",
        creditDays: 30,
        validityDays: 15,
        warranty: "Test certificate with every lot",
        deviations: [],
        submittedAt,
        reviewedById: A,
        reviewedAt: submittedAt,
        items: { create: { description: `${m.name} — ${m.spec}`, unit: m.unit, quantity: 2000, unitRate: 364, gstPercent: m.gst, amount: landed.subtotal } },
      },
    });
    await db.quotation.update({ where: { rfqVendorId: sg.rvId }, data: { activeVersionId: v2.id } });
    await db.emailLog.create({ data: { idempotencyKey: `rfqv:${sg.rvId}:negotiation:round-${round.id}`, to: [vendorEmail(VENDORS[0].name)], subject: `Negotiation on ${r1.rfq.number}: please review our response`, html: "<p>Field-wise response sent to the vendor.</p>", status: "SENT", provider: "demo-seed", sentAt: daysAgo(2), relatedType: "RFQVendor", relatedId: sg.rvId, projectId: r1.pr.id, createdAt: daysAgo(2) } });
    await compare(r1.rfq.id);
  }

  // 2) Emblem steel — compared, sent for approval (waiting for the admin's decision).
  const r2q = await liveRfq({
    project: "EMBLEM",
    code: "STL-TMT12",
    qty: 25,
    vendors: [1, 6, 9],
    status: "AWAITING_APPROVAL",
    sentDaysAgo: 5,
    deliverInDays: 6,
    deadlineHours: -20,
    notes: "Mill test certificate mandatory. Deliver to Tower C yard.",
    quotes: [
      { vendor: 1, method: "TEXT", unitRate: 56400, freight: 9000, loading: 3500, deliveryDays: 5, paymentTerms: "21 days credit", creditDays: 21, validityDays: 7, warranty: "Mill test certificate provided", submittedHoursAgo: 100, lines: ["Deccan Steel Traders", "TMT Fe500D 12mm (JSW / Tata Tiscon) Quantity: 25 tonne", "Rate per tonne: Rs. 56,400", "GST @ 18%", "Loading: Rs. 3,500 · Freight: Rs. 9,000", "Delivery within 5 days", "Payment terms: 21 days credit", "Validity: 7 days"] },
      { vendor: 6, method: "PDF", unitRate: 54900, freight: 21000, deliveryDays: 10, paymentTerms: "30 days credit", creditDays: 30, validityDays: 5, submittedHoursAgo: 90, lines: ["MUMBAI METRO STEEL", "Quotation No: MMS/889", "TMT Bar Fe500D 12 mm, Qty: 25 tonne", "Unit Rate: Rs. 54,900 per tonne", "GST @ 18%", "Freight: Rs. 21,000", "Delivery within 10 days", "Payment: 30 days credit", "Validity: 5 days"] },
      { vendor: 9, method: "TEXT", unitRate: 55300, freight: 12000, deliveryDays: 6, paymentTerms: "Advance 50%, balance on delivery", creditDays: 0, validityDays: 5, deviations: ["50% advance required"], submittedHoursAgo: 80, lines: ["Indrayani TMT Corporation", "12 mm Fe500D, 25 MT @ Rs. 55,300 / MT + GST 18%", "Freight Rs. 12,000", "Delivery in 6 days", "Advance 50%, balance on delivery"] },
    ],
  });
  {
    const run = await compare(r2q.rfq.id);
    const sel = run.recommendedVendorId!;
    const amount = (await db.comparisonScore.findFirstOrThrow({ where: { runId: run.id, vendorId: sel } })).landedCost;
    await db.approvalRequest.create({
      data: {
        rfqId: r2q.rfq.id,
        projectId: r2q.pr.id,
        comparisonRunId: run.id,
        recommendedVendorId: sel,
        selectedVendorId: sel,
        amount,
        status: "PENDING",
        requestedById: A,
        note: "Recommended vendor: best balance of price, delivery and rating.",
        createdAt: daysAgo(1),
        steps: { create: [{ level: 1, label: "Project Head", approverId: A, status: "PENDING" }] },
      },
    });
  }

  // 3) Elenor concrete — approved and ordered; the PO is accepted and the truck is on the way (ready for a GRN).
  const r3 = await liveRfq({
    project: "ELENOR",
    code: "RMC-M25",
    qty: 120,
    vendors: [3, 11],
    status: "ORDERED",
    sentDaysAgo: 8,
    deliverInDays: 1,
    deadlineHours: -100,
    notes: "Pumpable mix; pour scheduled for podium slab.",
    quotes: [
      { vendor: 3, method: "TEXT", unitRate: 5180, freight: 0, deliveryDays: 2, paymentTerms: "45 days credit", creditDays: 45, validityDays: 10, submittedHoursAgo: 170, lines: ["Pune Ready Mix Concrete", "M25 pumpable, 120 m3 @ Rs. 5,180 / m3 incl. pumping", "GST 18%", "Delivery on schedule, 45 days credit"] },
      { vendor: 11, method: "TEXT", unitRate: 5260, freight: 6000, deliveryDays: 2, paymentTerms: "30 days credit", creditDays: 30, validityDays: 7, submittedHoursAgo: 160, lines: ["Shivneri RMC", "M25: Rs. 5,260 per m3 + pump hire Rs. 6,000", "GST 18%", "30 days credit"] },
    ],
  });
  {
    const run = await compare(r3.rfq.id);
    const win = r3.versions.get(3)!;
    const ver = await db.quotationVersion.findUniqueOrThrow({ where: { id: win.id } });
    const req = await db.approvalRequest.create({
      data: { rfqId: r3.rfq.id, projectId: r3.pr.id, comparisonRunId: run.id, recommendedVendorId: win.vendorId, selectedVendorId: win.vendorId, amount: ver.landedCost!, status: "APPROVED", requestedById: A, createdAt: daysAgo(4), decidedAt: daysAgo(3), steps: { create: [{ level: 1, label: "Project Head", approverId: A, status: "APPROVED", comment: "Approved", decidedAt: daysAgo(3) }] } },
    });
    const { v } = vend(3);
    const po = await db.purchaseOrder.create({
      data: {
        number: `PO-ELENOR-${YEAR}-${pad(nextNo(`PO:ELENOR:${YEAR}`))}`,
        projectId: r3.pr.id,
        rfqId: r3.rfq.id,
        vendorId: win.vendorId,
        quotationVersionId: win.id,
        approvalRequestId: req.id,
        status: "ACCEPTED",
        source: "RFQ",
        subtotal: ver.subtotal!,
        gstTotal: ver.gstTotal!,
        freight: 0,
        total: ver.landedCost!,
        paymentTerms: v.terms,
        creditDays: v.credit,
        expectedDeliveryDate: daysAhead(1),
        promisedDeliveryDate: daysAhead(1),
        deliveryAddress: r3.pr.address,
        approvedById: A,
        approvedAt: daysAgo(3),
        sentAt: daysAgo(3),
        acceptedAt: daysAgo(2.5),
        createdById: A,
        createdAt: daysAgo(3),
        items: { create: { materialId: r3.materialId, description: `${r3.m.name} — ${r3.m.spec}`, quantity: 120, unit: "m3", unitRate: 5180, gstPercent: r3.m.gst, amount: ver.subtotal! } },
        deliveryUpdates: { create: { source: "VENDOR", status: "DISPATCHED", vehicleNo: "MH12 QW 4521", driverName: "Santosh", driverPhone: "+91 98230 77881", eta: daysAhead(0.8), note: "First 3 transit mixers leave the plant at 6 am" } },
      },
    });
    await db.rateHistory.create({ data: { projectId: r3.pr.id, materialId: r3.materialId, vendorId: win.vendorId, poId: po.id, poNumber: po.number, qty: 120, rate: 5180, date: daysAgo(3) } });
  }

  // 4) Evoque AAC blocks — just sent, waiting for quotes.
  await liveRfq({ project: "EVOQUE", code: "MAS-AAC150", qty: 90, vendors: [0, 5, 10], status: "SENT", sentDaysAgo: 0.3, deliverInDays: 10, deadlineHours: 40, notes: "Blocks for floors 9–12; unloading by crane at site.", quotes: [] });

  console.log("Open purchase orders: partly delivered (late), in transit, draft awaiting approval…");
  async function openPo(o: { project: string; code: string; vendor: number; qty: number; status: "DRAFT" | "SENT" | "ACCEPTED" | "PARTIALLY_DELIVERED"; createdDaysAgo: number; dueInDays: number; received?: number; notes?: string }) {
    const pr = proj(o.project);
    const { id: materialId, m } = mat(o.code);
    const { id: vendorId, v } = vend(o.vendor);
    const rate = r2(m.rate * v.price * 0.97);
    const sub = r2(o.qty * rate);
    const gst = r2((sub * m.gst) / 100);
    const freight = m.unit === "tonne" ? 6000 : 2500;
    const created = daysAgo(o.createdDaysAgo);
    const draft = o.status === "DRAFT";
    const po = await db.purchaseOrder.create({
      data: {
        number: `PO-${pr.p.code}-${YEAR}-${pad(nextNo(`PO:${pr.p.code}:${YEAR}`))}`,
        projectId: pr.id,
        vendorId,
        status: o.status,
        source: "MANUAL",
        notes: o.notes ?? null,
        subtotal: sub,
        gstTotal: gst,
        freight,
        total: r2(sub + gst + freight),
        paymentTerms: v.terms,
        creditDays: v.credit,
        expectedDeliveryDate: daysAhead(o.dueInDays),
        promisedDeliveryDate: draft ? null : daysAhead(o.dueInDays),
        deliveryAddress: pr.address,
        approvedById: draft ? null : A,
        approvedAt: draft ? null : created,
        sentAt: draft ? null : created,
        acceptedAt: draft || o.status === "SENT" ? null : new Date(created.getTime() + 8 * 3600_000),
        createdById: A,
        createdAt: created,
        items: { create: { materialId, description: `${m.name} — ${m.spec}`, quantity: o.qty, unit: m.unit, unitRate: rate, gstPercent: m.gst, amount: sub, receivedQty: o.received ?? 0, acceptedQty: o.received ?? 0 } },
      },
      include: { items: true },
    });
    if (!draft) await db.rateHistory.create({ data: { projectId: pr.id, materialId, vendorId, poId: po.id, poNumber: po.number, qty: o.qty, rate, date: created } });
    if (o.received) {
      const at = daysAgo(Math.max(1, o.createdDaysAgo - v.lead - 1));
      const grn = await db.gRN.create({
        data: {
          number: `GRN-${pr.p.code}-${YEAR}-${pad(nextNo(`GRN:${pr.p.code}:${YEAR}`))}`,
          poId: po.id,
          projectId: pr.id,
          receivedAt: at,
          challanNo: `DC-${Math.floor(1000 + rand() * 9000)}`,
          receivedById: A,
          remarks: "Part delivery; balance promised next week",
          items: { create: { poItemId: po.items[0].id, materialId, deliveredQty: o.received, acceptedQty: o.received, rejectedQty: 0 } },
          qualityCheck: { create: { specMatch: true, noDamage: true, packagingOk: true, testCertProvided: true, photoKeys: [] } },
        },
      });
      const check = { qualityResult: "PASS" as const, pucValid: true, vehicleFitnessValid: true, drivingLicenceValid: true, ewayBillValid: true, fastagValid: false, expectedDate: daysAgo(o.createdDaysAgo - v.lead), receivedDate: at };
      const res = scoreInspection(check);
      await db.vendorInspection.create({ data: { vendorId, projectId: pr.id, poId: po.id, grnId: grn.id, material: m.name, gtnNo: `GTN-${Math.floor(10000 + rand() * 89999)}`, vehicleNo: vehicleNo(), ...check, ...{ qualityScore: res.qualityScore, environmentalScore: res.environmentalScore, legalScore: res.legalScore, deliveryScore: res.deliveryScore, totalScore: res.totalScore, stars: res.stars }, remarks: "FASTag not active on the truck", checkedById: A, checkedByName: pick(SUPERVISORS), createdAt: at } });
      const stock = await db.materialProjectStock.update({ where: { projectId_materialId: { projectId: pr.id, materialId } }, data: { currentQty: { increment: o.received } } });
      await db.stockLedger.create({ data: { projectId: pr.id, materialId, type: "IN", qty: o.received, balanceAfter: stock.currentQty, refType: "GRN", refId: grn.id, note: `Received against ${po.number}`, createdById: A, createdAt: at } });
    }
    return po;
  }
  await openPo({ project: "EVANIA", code: "STL-TMT16", vendor: 6, qty: 20, status: "PARTIALLY_DELIVERED", createdDaysAgo: 14, dueInDays: -4, received: 12 });
  await openPo({ project: "EMBLEM", code: "AGG-20MM", vendor: 5, qty: 80, status: "ACCEPTED", createdDaysAgo: 4, dueInDays: 2 });
  await openPo({ project: "EVOQUE", code: "ELE-FRW25", vendor: 4, qty: 60, status: "SENT", createdDaysAgo: 1, dueInDays: 5 });
  const draft = await openPo({ project: "EVOQUE", code: "PNT-PUTTY", vendor: 7, qty: 2500, status: "DRAFT", createdDaysAgo: 0.2, dueInDays: 7, notes: "Urgent for flat handovers in Wing B. Rate as per last order." });
  await openPo({ project: "ELENOR", code: "PLB-CPVC25", vendor: 4, qty: 500, status: "DRAFT", createdDaysAgo: 0.1, dueInDays: 6, notes: "Plumbing first-fix, floors 4–8." });

  console.log("Sample Highrise PO lines (how the integration will look)…");
  const HR_STATUSES = ["Approve", "Approve", "Approve", "Completed", "Completed", "Completed", "UnApproved", "Foreclosed", "Cancelled"];
  const hrLines: Record<string, unknown>[] = [];
  let hrNo = 400;
  for (const pr of projects) {
    for (let i = 0; i < 9; i++) {
      const m = pick(MATERIALS);
      const elig = eligible(pr.id, m.cat);
      const x = elig.length ? pick(elig) : pick(vendors);
      const status = HR_STATUSES[i];
      const poDate = daysAgo(5 + Math.floor(rand() * 80));
      const validTill = new Date(poDate.getTime() + (x.v.lead + 10) * DAY);
      const ordered = Math.round(m.poQty * (0.4 + rand() * 0.5));
      const received = status === "Completed" ? ordered : status === "Foreclosed" ? Math.round(ordered * 0.6) : status === "Approve" ? (rand() < 0.5 ? Math.round(ordered * (0.3 + rand() * 0.4)) : 0) : 0;
      const firstReceiptAt = received > 0 ? new Date(poDate.getTime() + (x.v.lead + 1 + rand() * 3) * DAY) : null;
      const poNo = `NYT/${pr.p.code.slice(0, 3)}/PO/${++hrNo}`;
      hrLines.push({
        lineKey: `DEMO|${poNo}|${m.code}`,
        poNo,
        poType: "Material PO",
        supplier: x.v.name.toUpperCase(),
        projectName: pr.p.hr,
        material: m.name,
        unit: m.unit,
        poDate,
        validTill,
        status,
        qtyOrdered: ordered,
        receivedQty: received,
        pendingQty: ["Approve", "UnApproved"].includes(status) ? ordered - received : 0,
        projectId: pr.id,
        materialId: mat(m.code).id,
        vendorId: x.id,
        baselineReceived: 0,
        firstReceiptAt,
        fullyReceivedAt: status === "Completed" ? new Date((firstReceiptAt ?? poDate).getTime() + 2 * DAY) : null,
        firstSeenAt: poDate,
        lastSeenAt: daysAgo(0.1),
      });
    }
  }
  await db.highrisePOLine.createMany({ data: hrLines as never });

  console.log("Notifications & counters…");
  const n = (projectId: string, type: string, title: string, body: string, link: string, hoursAgo: number) => ({ userId: A, projectId, type, title, body, link, createdAt: new Date(now.getTime() - hoursAgo * 3600_000) });
  await db.notification.createMany({
    data: [
      n(proj("EVANIA").id, "QUOTATION", `Revised quotation — ${r1.rfq.number}`, "Shree Ganesh Building Materials revised its rate from ₹372 to ₹364 per bag", `/rfqs/${r1.rfq.id}`, 20),
      n(proj("EMBLEM").id, "APPROVAL", `Approval needed — ${r2q.rfq.number}`, "TMT Bar Fe500D 12 mm, 25 tonne", `/rfqs/${r2q.rfq.id}`, 22),
      n(proj("EVOQUE").id, "PO_APPROVAL", `PO awaiting approval — ${draft.number}`, "Wall Putty, 2,500 kg", `/purchase-orders/${draft.id}`, 4),
      n(proj("EVANIA").id, "REORDER_TAT", "Reorder now — OPC 53 Grade Cement", "Stock + pending deliveries run out before a new order would arrive", "/procurement?low=1", 6),
      n(proj("EVANIA").id, "LATE_DELIVERY", "Delivery overdue — TMT Bar Fe500D 16 mm", "8 tonne still to be delivered (due 4 days ago)", "/deliveries", 30),
    ],
  });
  for (const [key, value] of counters) await db.counter.upsert({ where: { key }, create: { key, value }, update: { value } });
  await db.user.update({ where: { id: A }, data: { lastProjectId: proj("EVANIA").id } });

  const totals = await Promise.all([db.purchaseOrder.count(), db.gRN.count(), db.vendorInspection.count(), db.rFQ.count(), db.rateHistory.count()]);
  console.log(`✔ Demo ready in "${DB_NAME}": ${totals[0]} POs, ${totals[1]} GRNs, ${totals[2]} supervisor checks, ${totals[3]} RFQs, ${totals[4]} rate records.`);
  console.log(`  Sign in as ${ADMIN_EMAIL}. Point the app at it with MONGODB_DB="${DB_NAME}".`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
