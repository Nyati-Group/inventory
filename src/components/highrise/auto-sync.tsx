"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 10 * 60_000;
const KEY = "nyati.highriseSyncAt";

/** Asks the server to pull new Highrise PO data (at most every 10 min); refreshes the page when something changed. */
export function HighriseAutoSync() {
  const router = useRouter();
  React.useEffect(() => {
    const tick = async () => {
      try {
        const last = Number(sessionStorage.getItem(KEY) ?? 0);
        if (Date.now() - last < EVERY_MS) return;
        sessionStorage.setItem(KEY, String(Date.now()));
      } catch {
        /* storage unavailable — fall through */
      }
      const r = await fetch("/api/highrise/sync", { method: "POST" }).then((x) => x.json()).catch(() => null);
      if (r?.changes > 0) router.refresh();
    };
    const first = window.setTimeout(tick, 3000);
    const id = window.setInterval(() => document.visibilityState === "visible" && tick(), 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [router]);
  return null;
}
