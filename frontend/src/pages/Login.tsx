import { useEffect, useRef } from "react";
import { Navigate } from "react-router-dom";
import { Loader2, Search, ShieldCheck } from "lucide-react";
import { useAuth } from "../lib/auth";
import { Attribution } from "../components/Layout";

export default function Login() {
  const { user, gsiReady, checking, error } = useAuth();
  const buttonRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!gsiReady || !buttonRef.current || !window.google) return;
    buttonRef.current.innerHTML = "";
    window.google.accounts.id.renderButton(buttonRef.current, {
      theme: "outline", size: "large", text: "signin_with", shape: "pill",
    });
  }, [gsiReady, user]);

  if (user) return <Navigate to="/" replace />;

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-gradient-to-b from-indigo-50 to-slate-50 px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white">
          <Search className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-semibold text-slate-900">Business Lead Finder</h1>
        <p className="mt-2 text-sm text-slate-500">Find small businesses that have no website and manage them as sales leads.</p>

        <div className="mt-8 flex min-h-11 justify-center">
          {checking ? (
            <span className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" /> Checking access…</span>
          ) : gsiReady ? (
            <div ref={buttonRef} />
          ) : !error ? (
            <span className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading Google Sign-In…</span>
          ) : null}
        </div>

        {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}

        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5" /> Only approved Google accounts can sign in.
        </p>
      </div>
      <div className="mt-6"><Attribution /></div>
    </div>
  );
}
