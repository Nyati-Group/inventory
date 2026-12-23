import { db } from "./db";

export interface SystemSettings {
  notifyNotSelected: boolean;
  companyName: string;
  defaultTerms: string;
  poTerms: string;
  /** Pull POs from the Highrise feed. Off = everything is entered manually in this app. */
  highriseEnabled: boolean;
  /** Demo / testing: when set, every email goes to this address instead (the subject shows the intended recipient). */
  emailRedirectTo: string;
}

const DEFAULTS: SystemSettings = {
  notifyNotSelected: true,
  highriseEnabled: true,
  emailRedirectTo: "",
  companyName: "NYATI",
  defaultTerms: [
    "1. Prices must be inclusive of all charges up to the delivery address unless stated separately.",
    "2. GST to be shown separately with HSN code and GSTIN.",
    "3. Material must conform to the specified grade/IS code; test certificates to accompany each lot.",
    "4. Delivery within site receiving hours only; unloading constraints as communicated.",
    "5. NYATI reserves the right to accept or reject any quotation in full or in part.",
  ].join("\n"),
  poTerms: [
    "1. Material to be supplied strictly as per the approved quotation and specifications.",
    "2. Each delivery must carry a delivery challan, tax invoice, E-way bill and test certificates.",
    "3. Delivery vehicles must carry a valid PUC, fitness certificate and FASTag; drivers a valid licence.",
    "4. Rejected material shall be replaced at the vendor's cost within 3 days.",
    "5. Payment as per agreed terms from the date of receipt of material and correct invoice.",
    "6. Delays beyond the committed date must be notified in advance via the PO portal link.",
  ].join("\n"),
};

// Settings change rarely but are read on many pages — keep them in memory for 30 s per server instance.
const TTL_MS = 30_000;
let cached: { at: number; value: SystemSettings } | null = null;

export async function getSettings(): Promise<SystemSettings> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const rows = await db.systemSetting.findMany({ where: { key: { in: Object.keys(DEFAULTS) } } });
  const s = { ...DEFAULTS } as Record<string, unknown>;
  for (const r of rows) s[r.key] = r.value;
  cached = { at: Date.now(), value: s as unknown as SystemSettings };
  return cached.value;
}

export async function setSetting<K extends keyof SystemSettings>(key: K, value: SystemSettings[K]) {
  await db.systemSetting.upsert({
    where: { key },
    create: { key, value: value as never },
    update: { value: value as never },
  });
  cached = null;
}
