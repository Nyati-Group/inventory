# Prompt for the tool you used to build the inventory app (v0, Cursor, Claude Code, Bolt…)

Attach the two files from this folder first:
- `app/api/highrise/purchase-orders/route.ts`
- `components/highrise/HighrisePurchaseOrders.tsx`

---

Replace the demo data on the **Purchase Orders** page (`/purchase-orders`) with live purchase orders from our Highrise ERP.

1. Add the two attached files at exactly those paths (adjust the `@/` / relative import style only if the project needs it). Do not change their logic.
2. In the Purchase Orders page, keep the page header ("Purchase Orders" title and breadcrumb). Change the subtitle to: "Live from Highrise ERP — refreshed automatically every few minutes." Replace the existing demo table, its filters, Columns button and CSV button with `<HighrisePurchaseOrders defaultProject={<current project name from the header's project switcher, e.g. "Nyati Emblem">} />`. If the project switcher's value is not easily available, render `<HighrisePurchaseOrders />` with no props.
3. Remove the demo-PO database reads from that page only. Do not delete the demo PO tables/seed data from the database (other pages such as Deliveries & GRN, Vendor Ratings and Reports may still use them).
4. The component uses the existing Tailwind classes `card`, `th`, `td`, `text-muted`, `text-ink`, `border-border`, `brand-600`, `brand-100`. Make sure they still resolve; no new dependencies.
5. Add `HIGHRISE_FEED_URL` to `.env.example` with a comment: "Google Apps Script hub URL including ?key=READ_KEY (server-only, never NEXT_PUBLIC)".
6. Do not add a detail link on PO numbers (Highrise POs have no detail page in this app yet).

---

Then in **Vercel → Project → Settings → Environment Variables**, add
`HIGHRISE_FEED_URL = https://script.google.com/macros/s/<deployment-id>/exec?key=<READ_KEY>`
for Production (and Preview), and redeploy.
