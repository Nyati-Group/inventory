"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";

const MESSAGES: Record<string, string> = {
  CredentialsSignin: "Invalid email or password.",
  RATE_LIMITED: "Too many attempts. Please wait 5 minutes and try again.",
  SERVER_UNAVAILABLE: "The server can't reach the database right now. Please try again shortly or contact the administrator.",
};

/**
 * Only follow same-site paths after login. Behind a proxy the middleware may build callbackUrl with the
 * internal host (e.g. http://localhost:10000/…), so keep just the path; this also blocks open redirects.
 */
function safeTarget(raw: string | null) {
  if (!raw) return "/procurement";
  try {
    const u = new URL(raw, window.location.origin);
    const path = `${u.pathname}${u.search}${u.hash}`;
    return path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/login") ? path : "/procurement";
  } catch {
    return "/procurement";
  }
}

export type QuickAccount = { email: string; password: string; name: string; role: string };

export function LoginForm({ quick = [] }: { quick?: QuickAccount[] }) {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [quickLoading, setQuickLoading] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function login(em: string, pw: string, onFail: () => void) {
    setError(null);
    try {
      const res = await signIn("credentials", { email: em, password: pw, redirect: false });
      if (!res || res.error) {
        onFail();
        return setError(MESSAGES[res?.error ?? ""] ?? "Sign-in failed. Please try again.");
      }
      // Full page load so the new session cookie is sent with the very next request.
      window.location.assign(safeTarget(params.get("callbackUrl")));
    } catch {
      onFail();
      setError("Could not reach the server. Check your connection and try again.");
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setLoading(true);
    await login(String(fd.get("email") ?? ""), String(fd.get("password") ?? ""), () => setLoading(false));
  }

  async function quickLogin(a: QuickAccount) {
    setEmail(a.email);
    setPassword(a.password);
    setQuickLoading(a.email);
    await login(a.email, a.password, () => setQuickLoading(null));
  }

  const busy = loading || quickLoading !== null;

  return (
    <>
      <form onSubmit={onSubmit} className="space-y-3">
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input id="password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        <Button type="submit" className="w-full" loading={loading} disabled={busy}>
          Sign in
        </Button>
      </form>
      {quick.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <div className="mb-2 text-xs font-semibold text-brand-800">Quick access</div>
          <div className="grid gap-1.5">
            {quick.map((a) => (
              <button
                key={a.email}
                type="button"
                disabled={busy}
                onClick={() => quickLogin(a)}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left text-xs transition-colors hover:border-brand-600 hover:bg-brand-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="min-w-0">
                  <span className="block font-medium text-brand-800">{quickLoading === a.email ? "Signing in…" : `Sign in as ${a.name}`}</span>
                  <span className="block truncate text-muted">{a.email}</span>
                </span>
                <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-medium text-brand-800">{a.role}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
