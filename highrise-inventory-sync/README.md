# Highrise → Inventory app (Purchase Orders), live

Your laptop's Chrome, logged in to Highrise, quietly re-runs the PO Browse search every 10 minutes and sends the results to a Google Sheet. The inventory app reads that Sheet, so **every device** sees the same live Purchase Orders, even with the laptop's Highrise tab in the background.

```
Laptop: Chrome + Highrise tab (logged in)          Google Sheet hub                 inventory-three-flame.vercel.app
  └─ "Highrise Live Sync" extension  ── every 10 min ──►  PO_Lines + status  ◄── every 30 s ──  /purchase-orders (any device)
```

| Folder | What it is |
|---|---|
| `extension/` | Chrome extension for the laptop (load once, configure once) |
| `hub/Code.gs` | Google Apps Script for the hub Sheet |
| `inventory-app/` | 2 code files + a prompt for whatever you built the inventory app with |

---

## Setup (about 20 minutes)

### 1. Hub (Google Sheet), 5 min
1. Create a Google Sheet, e.g. *Highrise Live Hub*. **Extensions → Apps Script**, delete the sample, paste `hub/Code.gs`.
2. Replace `WRITE_SECRET` and `READ_KEY` with two different long random strings. Optionally put your email in `ALERT_EMAIL` (you'll get one email when the sync pauses).
3. **Deploy → New deployment → Web app.** Execute as **Me**, Who has access **Anyone**. Authorise, copy the URL ending in `/exec`.

### 2. Extension on the laptop, 5 min
1. Unzip, then open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked**, and pick the `extension` folder.
2. Pin it (puzzle icon → pin). Click it, paste the **hub URL** and the **WRITE_SECRET**, click **Save**.
3. Make sure a Highrise tab is open and logged in, then click **Sync now**. The first run is a 90-day backfill (about 20–30 minutes); the log in the popup shows progress and the Sheet's **`PO_Lines`** tab fills up (use the tabs at the bottom of the Sheet; the first tab stays empty). If the backfill is interrupted (e.g. the login expires), the next run **resumes where it stopped**. The **Full backfill** button deliberately starts over.
4. (Optional) The extension already stops Chrome from putting its tab to sleep. For extra safety: `chrome://settings/performance` → **Always keep these sites active** → add `integratedmanagement.nyatigroup.com`.

The extension opens **its own pinned Highrise tab** (PO Browse, far left) and does all its work there, so you can keep using your normal Highrise tab without interrupting it. Leave the pinned tab alone; if it gets closed, the extension simply opens it again on the next run.

After that, it runs by itself while Chrome is open:
* **Quick sync** every 10 min: today + yesterday (new POs, approvals).
* **Deep refresh** every 6 h: last 30 days (receipts, status changes on older POs).
* **Full backfill**: button in the popup, any time.

### 3. Inventory app, 10 min
1. Give the tool you built the app with (v0 / Cursor / Claude Code / Bolt) the two files in `inventory-app/` plus the prompt in `inventory-app/PASTE_INTO_YOUR_AI_BUILDER.md`. It replaces the demo POs on `/purchase-orders` with the live Highrise table (search, status/project filters, sorting, CSV, "Live from Highrise · 3 min ago" badge).
2. In **Vercel → Settings → Environment Variables** add
   `HIGHRISE_FEED_URL` = `<hub /exec URL>?key=<READ_KEY>` and redeploy.

---

## What will pause the sync, and what you'll see

| Situation | Extension icon | Inventory app | Fix |
|---|---|---|---|
| Highrise login expired | red **!**, "Log in again" | amber banner "login on the sync laptop has expired", last data still shown | Log in to Highrise in that tab |
| Highrise not open in Chrome at all | "Highrise not open" | "Highrise tab … is closed" | Open Highrise and log in (the extension then opens its own pinned tab) |
| Laptop asleep / Chrome closed | — | "No new Highrise data since …" after 30 min | Wake the laptop / open Chrome |

**Expect to log in again from time to time.** During testing, the Highrise login expired after about an hour, even though the tab was still open. Highrise refreshes its login while someone is actively using the page, and the extension deliberately does **not** fake activity to get around that timeout: it's a security setting your IT team controls. If it expires too often for you, ask IT for a longer session for this user, or (better) for read-only API access (see below).

## Highrise server errors

Highrise sometimes answers a search with a server error (HTTP 500) or the connection drops (e.g. the laptop waking from sleep). The extension waits and retries (after 20 s, 1 min, 2 min), splits big date ranges into smaller ones if Highrise keeps failing, and otherwise tries again on the next run. These show as **Error** in the extension, never as "log in again"; only a real logout does that.

## Load on the Highrise server

Highrise sends a lot of hidden page data with every search, about 0.4 MB per PO line. With the defaults:
* quick sync: ~15–25 MB every 10 min (about 1 GB over a 10-hour day)
* deep refresh: ~250 MB every 6 h
* first backfill: ~900 MB once

The extension pauses 2 s between searches. Tell your IT team this is running. You can lower the load in the popup (longer quick-sync interval, shorter "Keep last" days).

## Data and limits
* One row per PO line: PO no., type, vendor, project, material, unit, ordered / received / pending qty, status, PO date, valid-till ("Delivery due").
* **No ₹ value**: the PO Browse grid doesn't show amounts, so the Value and RFQ columns were dropped from the table.
* "Late" = Approved/Freezed line, past valid-till, not fully received.
* Filters: RE Library, all 4 projects, all statuses, all 3 PO types. If a project is added in Highrise, open PO Browse in the Highrise tab, open the extension → *Highrise filters* → **Read from PO Browse** → Save.

## Security
* The hub's read key only lives on the Vercel server (`HIGHRISE_FEED_URL` is a server-only variable), never in the browser.
* The extension only talks to Highrise and to your hub. It stores the hub URL and write secret in Chrome's extension storage on the laptop.

## The better long-term route
Highrise runs on internal data services (Reporting, Mobile, Site-Module APIs). Ask the vendor for read-only API access to PO data. Then the laptop, the extension and the login timeouts all go away; only the "fetch" piece changes, and the hub and the inventory page stay as they are.
