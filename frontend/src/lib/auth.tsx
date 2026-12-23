import { clearPersistedUi } from "./hooks";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, api, clearToken, decodeToken, getValidToken, saveToken, setUnauthenticatedHandler } from "./api";
import { GOOGLE_CLIENT_ID } from "./config";
import { setWaUnauthenticatedHandler } from "./whatsapp";
import { desktop } from "./desktop";

export type User = { email: string; name?: string; picture?: string };

type AuthContextValue = {
  user: User | null;
  /** true once the Google script is loaded and initialised */
  gsiReady: boolean;
  /** true while the backend checks a new sign-in */
  checking: boolean;
  error: string;
  signOut: () => void;
  /** Desktop app only: sign in through the system browser. */
  signInWithBrowser: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const GSI_SRC = "https://accounts.google.com/gsi/client";

function userFromToken(token: string): User | null {
  const p = decodeToken(token);
  return p ? { email: p.email, name: p.name, picture: p.picture } : null;
}

/** Loads the Google Identity Services script once. */
function loadGsi(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = GSI_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("Could not load Google Sign-In.")), { once: true });
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(() => {
    const token = getValidToken();
    return token ? userFromToken(token) : null;
  });
  const [gsiReady, setGsiReady] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const userRef = useRef(user);
  userRef.current = user;

  const handleCredential = useCallback(async (token: string) => {
    setError("");
    setChecking(true);
    saveToken(token);
    try {
      await api<{ email: string }>("whoami");
      setUser(userFromToken(token));
      navigate("/", { replace: true });
    } catch (err) {
      clearToken();
      setUser(null);
      if (err instanceof ApiError && err.code === "FORBIDDEN") {
        setError("This Google account is not allowed to use this dashboard.");
      } else {
        setError(err instanceof Error ? err.message : "Sign-in failed.");
      }
    } finally {
      setChecking(false);
    }
  }, [navigate]);

  // The Google callback is registered once, so route it through a ref.
  const credentialRef = useRef(handleCredential);
  credentialRef.current = handleCredential;

  const signInWithBrowser = useCallback(async () => {
    if (!desktop) return;
    setError("");
    try {
      await handleCredential(await desktop.signIn(GOOGLE_CLIENT_ID));
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Sign-in failed.");
    }
  }, [handleCredential]);

  useEffect(() => {
    // The desktop app signs in through the system browser (Google blocks its own sign-in button in embedded windows).
    if (desktop) { setGsiReady(true); return; }
    let cancelled = false;
    loadGsi()
      .then(() => {
        if (cancelled || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (resp) => { void credentialRef.current(resp.credential); },
          auto_select: true,
          cancel_on_tap_outside: false,
        });
        setGsiReady(true);
      })
      .catch((err: Error) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);

  const signOut = useCallback(() => {
    clearToken();
    clearPersistedUi();
    window.google?.accounts.id.disableAutoSelect();
    setUser(null);
    queryClient.clear();
    navigate("/login", { replace: true });
  }, [navigate, queryClient]);

  useEffect(() => {
    const expired = () => {
      // Several queries can fail at once: only react the first time.
      if (!userRef.current) return;
      userRef.current = null;
      toast.error("Your session expired. Please sign in again.");
      signOut();
    };
    setUnauthenticatedHandler(expired);
    setWaUnauthenticatedHandler(expired);
    return () => { setUnauthenticatedHandler(() => {}); setWaUnauthenticatedHandler(() => {}); };
  }, [signOut]);

  const value = useMemo(() => ({ user, gsiReady, checking, error, signOut, signInWithBrowser }), [user, gsiReady, checking, error, signOut, signInWithBrowser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
