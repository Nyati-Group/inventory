# NYATI Procurement & Inventory Automation

Project-based buying cycle for NYATI: **material need → RFQ → vendor quotations (text / PDF / Word) → automatic extraction & comparison → recommendation → multi-level approval → purchase order → delivery → GRN & inspection → site supervisor's 4-pointer vendor rating** that feeds the next recommendation. Purchase orders and receipts from **Highrise ERP** are imported automatically and drive the planning (stock, pending deliveries, delivery TAT, 30/60/90-day forecast). Everything is scoped to the project selected in the top bar, or to **All projects** combined.

Stack: Next.js 14 (App Router) · TypeScript · Tailwind · Radix primitives · TanStack Table · Recharts · react-hook-form + zod · **MongoDB + Prisma** · NextAuth (credentials, roles) · pdf-lib / docxtemplater · pdfjs-dist + mammoth · **Google Gemini** (structured JSON output) · Nodemailer / Resend.

---

## Quick start

Requires **Node ≥ 22.3** and a **MongoDB replica set**: MongoDB Atlas (any tier, including the free one) or the Docker Compose file in this repo. Prisma needs a replica set because it uses transactions.

1. `cp .env.example .env`, then set:
   ```
   MONGODB_URI="mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority"
   MONGODB_DB="nyati_procurement"
   ```
   On Atlas, also allow your server's IP under *Network Access*. For local Docker: `npm run db:up` and `MONGODB_URI="mongodb://localhost:27017/?replicaSet=rs0&directConnection=true"`.
2. Install and start:
   ```bash
   npm install
   npm run db:seed      # creates collections + indexes (prisma db push) and loads demo data
   npm run dev          # http://localhost:3000
   ```
   `npm run db:seed` **wipes the database** before loading demo data. For a fresh production database, run `npm run db:push` (collections + indexes) and then `npm run setup-db -- admin@nyati.in "Full Name" "a-strong-password"`: it creates the company, categories, RFQ template and the admin login, and imports Highrise POs (projects, vendors and materials are created from them). Safe to re-run.

`MONGODB_URI` and `MONGODB_DB` are combined into Prisma's connection string by `src/lib/mongo-url.ts`. If you prefer a single `DATABASE_URL` that already contains the database name, that works too.

### Demo accounts (password `nyati123`)

| Email | Role |
|---|---|
| admin@nyati.in | Admin (everything, System Settings) |
| buyer@nyati.in | Procurement Manager |
| approver@nyati.in | Approver: Project Head (level 1, all amounts) |
| finance@nyati.in | Approver: Finance (level 2, ≥ ₹5 L) |
| site@nyati.in | Site / Store Engineer |

### Seed data

1 company · 3 projects (Pune, Bengaluru, Navi Mumbai) · 25 materials · 12 vendors with per-project distances · 12 months of purchase-rate history · 38 closed orders with GRNs and 5-pointer ratings · 2 live RFQs with quotations submitted as **typed text, PDF and DOCX** (parsed by the job runner about 10 s after the app starts) · one accepted PO in transit, ready for a GRN · low-stock materials.

### Client demo database (`npm run seed:demo`)

For presentations without Highrise: `npm run seed:demo` creates (or re-creates) a separate database named `procurement-demo` on the same cluster. It **wipes only that database**: the script refuses any name that doesn't contain "demo". It never touches the production database.

- **Login:** a single login, `admin@nyati.in`, using the password from `QUICK_LOGIN_ACCOUNTS` (or pass `--password "…"`).
- **Contents:**
  - the 4 projects (Evania, Evoque, Emblem, Elenor);
  - 25 materials and 12 vendors;
  - 12 months of rates;
  - stock with weekly site issues, with some materials low on purpose;
  - a 4-month project plan and estimates (BOQ);
  - about 65 closed POs with GRNs and supervisor checks, covering 5 quarters of ratings;
  - one PO partly delivered and late, one in transit, one sent, and two drafts awaiting approval;
  - RFQs at every stage: sent; compared, with a negotiation round and a revised offer; awaiting approval; ordered;
  - sample Highrise PO lines.
- **Highrise integration:** switched off in the demo database, so nothing real is pulled into it.
- **Vendor emails:** with `DEMO_VENDOR_EMAIL="you@gmail.com"` in `.env`, vendors get `you+vendorname@gmail.com` (Gmail delivers these to your inbox), and **System Settings → General → Send all emails to** is set to that inbox. Without it, Resend's test inbox (`delivered+…@resend.dev`) is used and nothing reaches a person.
- **Demoing from another account:** a colleague changes **Send all emails to** to their own address. Every email (to vendors and to staff) then goes to their inbox, and the subject shows who it was meant for. Vendor details can also be edited under **Vendors → vendor → Edit**.
- **Using it:** set `MONGODB_DB="procurement-demo"` (locally or in Vercel) and restart or redeploy. Set it back to the production database name afterwards.

### Manual mode (no Highrise)

**System Settings → General → Highrise ERP integration.** Turn it off and nothing is pulled from Highrise. Projects, vendors, materials, stock, POs (New PO), GRNs, supervisor checks, the plan and estimates are all entered in the app. PO lines already imported stay visible. The switch is stored per database.

---

## Vendor links: what they need

Vendors never log in. Each vendor gets a private link:

| Link | Used for | Valid |
|---|---|---|
| `<VENDOR_PORTAL_URL>/vendor/rfq/<token>` | View the RFQ, download the RFQ PDF, submit or revise a quotation (text, PDF, Word, image, Excel), or decline | Accepts quotations until that vendor's deadline; the page stays viewable `VENDOR_LINK_GRACE_HOURS` (default 24) after it |
| `<VENDOR_PORTAL_URL>/vendor/po/<token>` | Accept the PO or request a change, post dispatch details (vehicle, driver, ETA), report a delay | `VENDOR_PO_LINK_DAYS` (default 120) after the PO is sent |

**For links to work from outside your office you need:**

1. **A public HTTPS address** for the app (for example `https://procure.nyati.in`), set as `APP_URL` and `NEXTAUTH_URL`. Set `VENDOR_PORTAL_URL` only if vendors should use a different public address. While the address is `localhost`, the app shows a warning next to every link, because vendors can't open it.
2. **Email sending** (Resend or SMTP), so links reach vendors automatically. You can also copy a link or share it on **WhatsApp** from the RFQ page (*Vendors & delivery* tab) and the PO page. WhatsApp sharing uses the vendor's WhatsApp/phone number from the vendor master.
3. **A stable `NEXTAUTH_SECRET`.** It encrypts the stored copy of each link (so reminders can re-send it) and signs file downloads. Changing it breaks links that were already sent.
4. Paths `/vendor/*`, `/api/vendor/*` and `/api/files` must stay publicly reachable (the middleware already allows them). Everything else needs a login.

**Security.** Each link is a 32-byte random token that covers one vendor and one RFQ (or one PO). The database stores only its SHA-256 hash for lookup, plus an AES-256-GCM copy for reminders. Unknown or expired tokens show a neutral "link not valid" page. Requests are rate-limited per IP and per token. Opens and submissions are logged with IP and browser. If a link was forwarded to the wrong person, use **New link** on the RFQ page: the old link stops working at once, and quotations already received are kept.

---

## Demo walkthrough

Emails are really sent (Resend/SMTP); delivery status is visible per vendor on the RFQ page, and every vendor link is also there to copy or share on WhatsApp.

1. Sign in as `buyer@nyati.in`. On **Planning**, each material shows stock, pending deliveries, delivery TAT, the need for the next 30/60/90 days and the recommended order quantity. Rows to reorder are red and a banner offers one-click RFQs. Choose **All projects** in the top bar to see everything combined.
2. Click **RFQ** on a material → the RFQ shows the material's stock, pending deliveries and forecast in every project, with the recommended total → **Next**. Vendors are sorted by fit (distance and lead-time feasibility plus rating) → **Preview RFQ PDF** → **Send RFQ**.
3. **Open RFQ** → *Vendors & delivery* shows per-vendor status with **Open vendor portal**, **Copy link**, **WhatsApp** and **New link** for each vendor.
4. In the vendor portal, submit a quote by typing text, uploading a PDF, or uploading a Word file; revise it, or decline.
5. **Quotations** tab: extracted fields, confidence, deviations and revision history. Low-confidence quotes go to a side-by-side **Needs review** screen.
6. **Negotiation** tab: accept, reject or counter each quoted field (rate, freight, delivery, payment terms…) with a comment; the vendor gets the table by email and revises through the same link. The trail shows the first offer, every round and every revision.
7. **Comparison** tab: the recommendation with an explanation, the runner-up, "Why not the cheapest?", a split-order suggestion, what-if weights and charts → **Send for approval**.
8. Approve as `approver@nyati.in`, then `finance@nyati.in` (orders ≥ ₹5 L). This creates the **PO**, and the other vendors get a "not selected" email. A PO can also be raised directly with **Purchase Orders → New PO** (shows the last PO rate and the estimate rate for the same project and material); it is saved as a draft and an approver approves it.
9. On the PO: **Send PO to vendor** → open the vendor PO link → **Accept** and post dispatch details → **Record GRN** with the site supervisor's vendor check. Accepted quantity is added to stock; rejected quantity raises a return request.
10. **Vendor Ratings** shows the league table, the quarterly report (emailed to admins at the start of every quarter) and the quarter-to-quarter trend. **Deliveries & GRN → Ordered vs delivered** compares quantity to be delivered with quantity actually delivered, for Highrise and app POs.

The same flow runs as an automated test: `npm run test:flow` (against the database in `.env`; it adds records, so use a demo database).

---

## Scripts

| Script | |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run db:push` | create or update collections and indexes in MongoDB (safe, keeps data) |
| `npm run db:seed` | `db:push` + **wipe** + load demo data |
| `npm run seed:demo` | (re)create the separate `procurement-demo` database with client-demo data (wipes only that database) |
| `npm run db:up` | local MongoDB replica set via Docker |
| `npm run db:studio` | Prisma Studio (browse data) |
| `npm run create-admin -- <email> "<name>" "<password>"` | create or reset an admin user |
| `npm run setup-db -- <email> "<name>" "<password>"` | fresh database: base records + admin + first Highrise import |
| `npm test` | unit tests: scoring, rating, landed cost, units, extraction, MongoDB URL, vendor links |
| `npm run test:flow` | end-to-end service flow (RFQ → … → rating) against the seeded database |
| `npm run test:e2e` | Playwright browser smoke test (`npx playwright install chromium` first) |

---

## Environment variables

See `.env.example`.

| Variable | Purpose | Without it |
|---|---|---|
| `MONGODB_URI`, `MONGODB_DB` | database | required |
| `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | sessions; the secret also encrypts vendor-link copies and signs file URLs | required |
| `APP_URL` | public address used in emails | falls back to `NEXTAUTH_URL` |
| `VENDOR_PORTAL_URL`, `VENDOR_LINK_GRACE_HOURS`, `VENDOR_PO_LINK_DAYS` | vendor links (see above) | `APP_URL`, 24 h, 120 days |
| `EMAIL_PROVIDER` = `smtp` \| `resend`, `EMAIL_FROM`, `SMTP_*`, `RESEND_API_KEY` | outgoing email (Resend is used automatically when `RESEND_API_KEY` is set) | failures are logged and retried |
| `HIGHRISE_FEED_URL` | Highrise ERP hub feed (`…/exec?key=READ_KEY`): live PO table + automatic import every 10 min | Highrise sections stay empty |
| `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.5-flash`) | quotation reading (text, PDF, scanned PDFs, photos), auto-filling the vendor quote form on upload, live market-rate search, and the **Chatbot** page (answers procurement questions from live data, declines unrelated topics) | rule-based extractor; scanned PDFs and photos go to manual review |
| `MAPS_PROVIDER` = `google` \| `ors` \| `haversine`, `GOOGLE_MAPS_API_KEY`, `ORS_API_KEY` | geocoding + driving distance | straight-line distance × 1.3 road factor |
| `MARKET_RATE_PROVIDER` = `gemini` (default when `GEMINI_API_KEY` is set: Gemini + Google Search grounding) \| `tavily` \| `serper` \| `demo`, `TAVILY_API_KEY`, `SERPER_API_KEY` | online market rates | demo provider, clearly labelled as simulated |
| `STORAGE_DRIVER` = `db` \| `local` \| `s3`, `S3_*` | file storage | `db`: files in MongoDB (required on Vercel/serverless; `local` is ignored there) |
| `CRON_SECRET` | protects `/api/cron` | endpoint disabled |

---

## Swapping providers

- **LLM**: `src/lib/llm.ts` → `llmJson()` calls Gemini with `responseMimeType: "application/json"` + `responseJsonSchema`, validates with zod, and retries once on invalid output. PDFs and images are sent inline, so Gemini reads scanned documents directly.
- **Email**: `src/lib/email/service.ts` (`EmailService`: SMTP, Resend). All sends go through `queueEmail()`, which is idempotent, writes `EmailLog`, and retries with back-off.
- **Maps**: `src/lib/geo.ts`. **Market rates**: `src/lib/market-rates.ts` (`MarketRateProvider`). **Storage**: `src/lib/storage.ts` (local, S3; S3 needs `npm i @aws-sdk/client-s3`).
- **Jobs**: `src/lib/jobs.ts` is a database-backed queue plus sweeps every minute (emails, parsing, reminders, deadline closing, low-stock and delivery-delay alerts). It runs inside the app; with several app instances, set `DISABLE_JOB_RUNNER=true` and call `GET /api/cron` (`Authorization: Bearer $CRON_SECRET`) from one scheduler.

---

## Formulas

**Landed cost**: `Σ(qty × rate) + GST + freight + loading + other`; a mismatch with the vendor's stated total is flagged above `max(₹10, 0.5 %)`.

**Recommendation score** (weights per project, default 40/20/10/20/10):

| Criterion | Score 0–100 |
|---|---|
| Landed price | `100 × lowest unit landed ÷ vendor unit landed` |
| Delivery vs need | 100 on time; `100 × (1 − daysLate ÷ (maxDelay + 1))`; 0 beyond max delay; 50 if no date given |
| Proximity | 0 outside the service radius; else `100 − 70 × distance ÷ radius`, −10 if transit > 24 h |
| Vendor rating | `rating × 20`; vendors with < 3 completed orders use a neutral 3.5 |
| Commercial terms | credit days (40) + validity (20) + warranty (10) + no deviations (30, −10 each) |

Hard filters (shown with a reason): blacklisted, quantity short, beyond max delay, validity expired. When no single vendor qualifies, a **split order** is suggested.

**Vendor rating** (checked by the site supervisor at every delivery: in the GRN dialog for app POs, or Deliveries → Ordered vs delivered → *Check* for Highrise POs):

| Pointer | Weight | Checks |
|---|---|---|
| Quality | 25 | material against the Highrise GTN: accepted 25 · minor issues 12.5 · rejected 0 |
| Environmental | 25 | PUC certificate 12.5 + vehicle fitness certificate 12.5 |
| Legal | 25 | driving licence, E-way bill, FASTag: 8.33 each |
| Delivery timeline | 25 | on or before the expected date 25; −5 per day late |

Stars = score ÷ 20. Rolling rating with exponential decay (0.85). Grades: ≥ 4.5 Excellent · 3.5–4.4 Good · 2.5–3.4 Average · < 2.5 Poor. Quarters follow the Indian financial year (Q1 = Apr–Jun); the report for the quarter that just ended is emailed to every admin in the first days of the next quarter.

**Planning**: TAT = average days from PO to first delivery (Highrise receipts seen by the sync + GRNs), falling back to the vendors' lead time. Daily need = the imported project plan (monthly quantities) or, without a plan, the last 90 days of stock issued / quantity ordered. Need for 30/60/90 days = daily need × days (plan months prorated). Recommended order = need + safety stock − stock − pending deliveries. A reorder alert fires when stock + pending cover fewer days than TAT + 3.

---

## Going live

1. Production database on Atlas (M10 or higher recommended), with your server's IP allowed. Run `npm run db:push`.
2. Set `APP_URL`/`NEXTAUTH_URL` (and optionally `VENDOR_PORTAL_URL`) to your HTTPS domain, generate new secrets, configure email (Resend), add `GEMINI_API_KEY` and `HIGHRISE_FEED_URL`.
3. Create the first admin: `npm run create-admin -- you@nyati.in "Your Name" "a-strong-password"`. Then sign in and add users, projects, vendors and materials from the app (CSV import is available for vendors and materials).
4. `npm run build && npm start` behind a reverse proxy (Nginx or Caddy) with HTTPS.

### Deploying on Render (or any HTTPS host)

- **Build command:** `npm install && npm run build` · **Start command:** `npm start` · **Node:** 22 or later (set `NODE_VERSION=22` if needed).
- **Environment variables:** copy every value from your `.env`, then change:
  - `NEXTAUTH_URL` and `APP_URL` → your public address, e.g. `https://nyati-inventory.onrender.com` (https, no trailing slash);
  - `NEXTAUTH_SECRET` → a long random value; keep it unchanged afterwards, because changing it signs everyone out and breaks vendor links already sent.
- **MongoDB Atlas → Network Access:** allow `0.0.0.0/0`. Render's outgoing IPs change, so a single IP won't work.
- **First admin:** from your machine (same `.env` database), run `npm run create-admin -- you@nyati.in "Your Name" "password"`.
- **If sign-in fails, open `https://<your-app>/api/health`.** It lists exactly what's wrong (missing secret, wrong `NEXTAUTH_URL`, database unreachable, no admin user) without showing any secrets.

## Defaults chosen (configurable)

- Currency INR; money stored as numbers rounded to 2 decimals; dates in UTC, shown in Asia/Kolkata.
- Quotation deadline 48 h; reminders 24 h and 3 h before; max delay 7 days; Finance approval ≥ ₹5 L (per project).
- Invoices and payments are **not tracked** in this app; payment terms still appear on quotations and POs.
- A PO closes when the full quantity is accepted at GRN; rejected quantity must be replaced (or the PO stays partially delivered).
- RFQ PDFs always use the NYATI layout; with a Word template active, the filled `.docx` is attached as well.

## Known limitations

- Legacy binary `.doc` files have limited support; `.docx` works fully.
- Site and vendor locations are latitude/longitude fields (or geocoded from the address) with a "view on map" link; there is no embedded map picker.
- `rollup` is aliased to `@rollup/wasm-node` so tests run on machines that block native binaries; this is harmless elsewhere.
