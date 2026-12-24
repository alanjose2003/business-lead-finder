import { clearPersistedUi } from "./hooks";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, api, clearToken, decodeToken, getValidToken, saveToken, setUnauthenticatedHandler } from "./api";
import { GOOGLE_CLIENT_ID } from "./config";
import { setWaUnauthenticatedHandler } from "./whatsapp";
import { desktop } from "./desktop";
import { PERMISSIONS, accessMessage, homePath, type CurrentUser, type Permission, type Role } from "./roles";

type Identity = { email: string; name?: string; picture?: string };
/** Who the server says this person is. Always fetched after sign-in or refresh; never kept in browser storage. */
type Profile = { role: Role; permissions: Permission[]; legacy: boolean; name?: string };
export type User = Identity & Profile;

type AuthContextValue = {
  user: User | null;
  /** true once the Google script is loaded and initialised */
  gsiReady: boolean;
  /** true while the backend checks a new sign-in */
  checking: boolean;
  /** true while a saved sign-in is being re-checked after a refresh */
  restoring: boolean;
  error: string;
  signOut: () => void;
  /** Desktop app only: sign in through the system browser. */
  signInWithBrowser: () => Promise<void>;
  /** Which login the person chose on the sign-in page (only a request: the server decides the real role). */
  loginRole: Role | null;
  chooseLoginRole: (role: Role | null) => void;
  isAdmin: boolean;
  /** Hides screens the server would refuse anyway. The server checks every action itself. */
  can: (permission: Permission) => boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const GSI_SRC = "https://accounts.google.com/gsi/client";

function identityFromToken(token: string): Identity | null {
  const p = decodeToken(token);
  return p ? { email: p.email, name: p.name, picture: p.picture } : null;
}

/** Asks the server who the signed-in account is. An older server without roles is treated as before (everyone approved is a full user). */
async function loadProfile(requested: Role | null, login: boolean): Promise<Profile> {
  try {
    const me = await api<CurrentUser>("getCurrentUser", { requested_role: requested ?? undefined, login });
    return { role: me.role, permissions: me.permissions, legacy: false, name: me.full_name || undefined };
  } catch (err) {
    if (err instanceof ApiError && err.code === "UNKNOWN_ACTION") {
      await api("whoami");
      return { role: "ADMIN", permissions: [...PERMISSIONS], legacy: true };
    }
    throw err;
  }
}

function failureText(err: unknown): string {
  if (err instanceof ApiError) return accessMessage(err.code, err.message);
  return err instanceof Error ? err.message : "Sign-in failed.";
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
  const [identity, setIdentity] = useState<Identity | null>(() => {
    const token = getValidToken();
    return token ? identityFromToken(token) : null;
  });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [restoring, setRestoring] = useState(() => Boolean(getValidToken()));
  const [gsiReady, setGsiReady] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [loginRole, setLoginRole] = useState<Role | null>(null);
  const loginRoleRef = useRef<Role | null>(null);
  const signedIn = Boolean(identity && profile);
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;

  const chooseLoginRole = useCallback((role: Role | null) => {
    loginRoleRef.current = role;
    setLoginRole(role);
    if (role) setError("");
  }, []);

  const handleCredential = useCallback(async (token: string) => {
    setError("");
    setChecking(true);
    saveToken(token);
    try {
      const next = await loadProfile(loginRoleRef.current, true);
      setIdentity(identityFromToken(token));
      setProfile(next);
      queryClient.clear();
      navigate(homePath(p => next.role === "ADMIN" || next.permissions.includes(p)), { replace: true });
    } catch (err) {
      clearToken();
      setIdentity(null);
      setProfile(null);
      chooseLoginRole(null); // back to the two choices, with the reason shown
      setError(failureText(err));
    } finally {
      setChecking(false);
    }
  }, [navigate, queryClient, chooseLoginRole]);

  // The Google callback is registered once, so route it through a ref.
  const credentialRef = useRef(handleCredential);
  credentialRef.current = handleCredential;

  // After a refresh the token is still in this tab; the role and permissions are asked from the server again.
  useEffect(() => {
    if (!restoring) return;
    let cancelled = false;
    loadProfile(null, false)
      .then(p => { if (!cancelled) setProfile(p); })
      .catch(err => {
        if (cancelled) return;
        clearToken();
        setIdentity(null);
        setError(failureText(err));
      })
      .finally(() => { if (!cancelled) setRestoring(false); });
    return () => { cancelled = true; };
  }, [restoring]);

  const signInWithBrowser = useCallback(async () => {
    if (!desktop) return;
    setError("");
    try {
      await handleCredential(await desktop.signIn(GOOGLE_CLIENT_ID));
    } catch (err) {
      chooseLoginRole(null);
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Sign-in failed.");
    }
  }, [handleCredential, chooseLoginRole]);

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
    setIdentity(null);
    setProfile(null);
    chooseLoginRole(null);
    queryClient.clear();
    navigate("/login", { replace: true });
  }, [navigate, queryClient, chooseLoginRole]);

  useEffect(() => {
    const expired = (code?: string) => {
      // Several queries can fail at once: only react the first time.
      if (!signedInRef.current) return;
      signedInRef.current = false;
      toast.error(code === "ACCOUNT_INACTIVE" || code === "NOT_APPROVED" ? accessMessage(code, "") : "Your session expired. Please sign in again.");
      signOut();
    };
    setUnauthenticatedHandler(expired);
    setWaUnauthenticatedHandler(() => expired());
    return () => { setUnauthenticatedHandler(() => {}); setWaUnauthenticatedHandler(() => {}); };
  }, [signOut]);

  const user = useMemo<User | null>(() => (identity && profile ? { ...identity, ...profile, name: profile.name || identity.name } : null), [identity, profile]);
  const can = useCallback((p: Permission) => Boolean(profile && (profile.role === "ADMIN" || profile.permissions.includes(p))), [profile]);

  const value = useMemo(() => ({
    user, gsiReady, checking, restoring, error, signOut, signInWithBrowser, loginRole, chooseLoginRole,
    isAdmin: profile?.role === "ADMIN", can,
  }), [user, gsiReady, checking, restoring, error, signOut, signInWithBrowser, loginRole, chooseLoginRole, profile, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
