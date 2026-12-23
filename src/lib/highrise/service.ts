import { db } from "../db";
import { getSettings } from "../settings";
import { fetchHighriseFeed, importHighriseRows, type ImportResult } from "./import";

export const HIGHRISE_REFRESH_MS = 10 * 60_000;

/** Highrise integration switch (System Settings → General). Off = manual mode: nothing is pulled from Highrise. */
export async function highriseEnabled() {
  return (await getSettings()).highriseEnabled !== false;
}

export interface HighriseImportState {
  at: string | null;
  last: ImportResult | null;
}

export async function highriseImportState(): Promise<HighriseImportState> {
  const s = await db.systemSetting.findUnique({ where: { key: "highriseImport" } });
  const v = (s?.value ?? null) as (ImportResult & { at: string }) | null;
  return { at: v?.at ?? null, last: v };
}

/**
 * Pull the Highrise feed into MongoDB when the last import is older than `maxAgeMs`.
 * Returns null when skipped (fresh, not configured, or another import is running).
 */
export async function syncHighrise(maxAgeMs = HIGHRISE_REFRESH_MS): Promise<ImportResult | null> {
  const url = process.env.HIGHRISE_FEED_URL;
  if (!url || !(await highriseEnabled())) return null;
  const { at } = await highriseImportState();
  if (at && Date.now() - new Date(at).getTime() < maxAgeMs) return null;
  const { rows } = await fetchHighriseFeed(url);
  return importHighriseRows(db, rows);
}
