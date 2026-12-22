import { redirect } from "next/navigation";
import { Logo } from "@/components/logo";
import { getUser, ROLE_LABEL } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { LoginForm, type QuickAccount } from "./login-form";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/**
 * Quick-access buttons come from QUICK_LOGIN_ACCOUNTS ("email:password;email:password"), kept in the
 * environment so no password is committed. Unset = no buttons. Only active users are shown.
 */
async function quickAccounts(): Promise<QuickAccount[]> {
  const pairs = (process.env.QUICK_LOGIN_ACCOUNTS ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf(":");
      return i > 0 ? { email: s.slice(0, i).trim().toLowerCase(), password: s.slice(i + 1) } : null;
    })
    .filter((p): p is { email: string; password: string } => !!p && !!p.password);
  if (!pairs.length) return [];
  const users = await db.user.findMany({
    where: { email: { in: pairs.map((p) => p.email) }, isActive: true, deletedAt: notDeleted },
    select: { email: true, name: true, role: true },
  });
  return pairs.flatMap((p) => {
    const u = users.find((x) => x.email.toLowerCase() === p.email);
    return u ? [{ email: u.email, password: p.password, name: u.name, role: ROLE_LABEL[u.role] }] : [];
  });
}

export default async function LoginPage() {
  if (await getUser()) redirect("/procurement");
  // The page must render even when the database is unreachable, so the problem is visible instead of a crash.
  let dbError = false;
  let quick: QuickAccount[] = [];
  try {
    await getSettings();
    quick = await quickAccounts();
  } catch (e) {
    dbError = true;
    console.error("[login] database unreachable:", (e as Error).message);
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Logo height={110} />
        </div>
        {dbError && (
          <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-danger" role="alert">
            The server can't reach the database, so sign-in won't work yet. Administrator: open <code>/api/health</code> for details.
          </p>
        )}
        <div className="card p-6">
          <h1 className="text-lg font-semibold">Sign in to Procurement</h1>
          <p className="mb-4 text-sm text-muted">Use your NYATI account.</p>
          <LoginForm quick={quick} />
        </div>
      </div>
    </main>
  );
}
