// GET /api/highrise/purchase-orders
// Server-side proxy to the Google Sheet hub, so the hub's read key never reaches the browser.
// Set HIGHRISE_FEED_URL in Vercel: https://script.google.com/macros/s/<id>/exec?key=<READ_KEY>

import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Cached = { at: number; body: unknown };
let cache: Cached | null = null;
const CACHE_MS = 15_000; // many viewers polling at once only hit the hub every 15 s

export async function GET() {
  if (!(await getUser())) return NextResponse.json({ ok: false, message: "Please sign in again." }, { status: 401 });
  const url = process.env.HIGHRISE_FEED_URL;
  if (!url) {
    return NextResponse.json({ ok: false, message: "HIGHRISE_FEED_URL is not set on the server." }, { status: 500 });
  }
  if (cache && Date.now() - cache.at < CACHE_MS) {
    return NextResponse.json(cache.body, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    const res = await fetch(url, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(25_000) });
    const body = await res.json();
    if (!body.ok) throw new Error(body.message || "Hub returned an error");
    cache = { at: Date.now(), body };
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (cache) {
      // Hub briefly unreachable: serve the last good copy, flagged.
      return NextResponse.json({ ...(cache.body as object), hubError: String(e) }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ ok: false, message: `Could not reach the Highrise hub: ${String(e)}` }, { status: 502 });
  }
}
