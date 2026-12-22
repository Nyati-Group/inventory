// POST /api/highrise/sync — import the Highrise PO feed into the database when it is older than 10 minutes.
// Called in the background by the app (any signed-in user); the import itself is throttled and locked.
import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { syncHighrise } from "@/lib/highrise/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  if (!(await getUser())) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    const r = await syncHighrise();
    return NextResponse.json({ ok: true, imported: !!r, changes: r ? r.newLines + r.changedLines : 0, receipts: r?.receipts ?? 0 });
  } catch (e) {
    console.error("[highrise sync]", (e as Error).message);
    return NextResponse.json({ ok: false, error: "Highrise hub unreachable" }, { status: 502 });
  }
}
