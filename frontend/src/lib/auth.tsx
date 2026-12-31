import { clearPersistedUi } from "./hooks";
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, api, clearToken, decodeToken, getActAs, getCompanyId, getValidToken, isConnectionError, saveToken, setActAs, setCompanyId, setUnauthenticatedHandler, signInApi } from "./api";
import { clearQueryCache } from "./queryCache";
import { setWaUnauthenticatedHandler } from "./whatsapp";
import { PERMISSIONS, SHARED_PERMISSIONS, WRITE_PERMISSIONS, accessMessage, homePath, type CurrentUser, type Permission, type Role, type SessionContext, type SupportContact, type Workspace } from "./roles";

type Identity = { email: string; name?: string; picture?: string };
/** session: who the account is, sent along with the token (absent from an older Apps Script, or when the account may not come in). */
type Session = { token: string; session?: SessionContext };
/** Who the server says this person is. Always fetched after sign-in or refresh; never kept in browser storage. */
type Profile = {
  role: Role; permissions: Permission[]; legacy: boolean; name?: string;
  isParent: boolean; tenancy: boolean; landing: SessionContext["landing"]; companyId: string; companyName: string;
  viewOnly: boolean; sharedFeatures: boolean; workspaces: Workspace[];
  /** Creztio's contact details (absent from older servers). */
  support?: SupportContact;
  supportDesk?: boolean;
  /** ID in the open company, e.g. CRZ-001. */
  userCode?: string;
  /** Set while the parent works in a user's panel: that user. */
  actingAs?: { id: string; email: string };
};
export type User = Identity & Profile;

type AuthContextValue = {
  user: User | null;
  /** true while the backend checks a new sign-in */
  checking: boolean;
  /** true while a saved sign-in is being re-checked after a refresh */
  restoring: boolean;
  error: string;
  signOut: () => void;
  /** These throw an ApiError the sign-in page shows. A refusal after the password was accepted is in `error`. */
  signIn: (email: string, password: string) => Promise<void>;
  /** Emails a code; the answer is the text to show. */
  requestCode: (email: string) => Promise<string>;
  setPassword: (email: string, code: string, password: string) => Promise<void>;
  /** Enters a company workspace ('' = back to the parent dashboard). The server checks the choice. */
  openCompany: (companyId: string) => Promise<void>;
  /** The parent only: works in this user's panel ('' = the administrator view). Without a company: the open one. */
  openUser: (userId: string, companyId?: string) => Promise<void>;
  actingAs?: { id: string; email: string };
  /** The signed-in account's company position (see SessionContext). */
  isParent: boolean;
  companyId: string;
  companyName: string;
  viewOnly: boolean;
  tenancy: boolean;
  sharedFeatures: boolean;
  workspaces: Workspace[];
  support?: SupportContact;
  supportDesk?: boolean;
  /** The first page for this account. */
  home: string;
  isAdmin: boolean;
  /** Hides screens the server would refuse anyway. The server checks every action itself. */
  can: (permission: Permission) => boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function identityFromToken(token: string): Identity | null {
  const p = decodeToken(token);
  return p ? { email: p.email, name: p.name, picture: p.picture } : null;
}

const NO_TENANCY = { isParent: false, tenancy: false, landing: "company" as const, companyId: "", companyName: "", viewOnly: false, sharedFeatures: true, workspaces: [] as Workspace[] };

async function sessionContext(): Promise<SessionContext> {
  try {
    return await api<SessionContext>("getSessionContext");
  } catch (err) {
    // A remembered user's panel that can no longer be opened: forget it first, the company may still be fine.
    if (getActAs() && err instanceof ApiError && err.code === "FORBIDDEN") {
      setActAs("");
      return sessionContext();
    }
    // A remembered company that is no longer open to this account: forget it and ask again without it.
    if (getCompanyId() && err instanceof ApiError && ["FORBIDDEN", "COMPANY_INACTIVE", "NO_WORKSPACE"].includes(err.code)) {
      setCompanyId("");
      return api<SessionContext>("getSessionContext");
    }
    throw err;
  }
}

/** Saves the "last login" time. It writes to the sheet (and may queue behind a running search), so sign-in never waits for it. */
const recordLogin = (action: "getSessionContext" | "getCurrentUser") => { void api(action, { login: true }).catch(() => {}); };

/** Asks the server who the signed-in account is. Older servers (no companies, or no roles) are handled as before. */
async function loadProfile(login: boolean, known?: SessionContext): Promise<Profile> {
  try {
    const s = known ?? await sessionContext();
    setCompanyId(s.company_id);
    if (login) recordLogin("getSessionContext");
    return {
      role: s.role, permissions: s.permissions, legacy: false, name: s.full_name || undefined,
      isParent: s.platform_role === "SUPER_ADMIN" && s.tenancy, tenancy: s.tenancy, landing: s.landing,
      companyId: s.company_id, companyName: s.company_name, viewOnly: s.view_only, sharedFeatures: s.shared_features, workspaces: s.workspaces, support: s.support, supportDesk: s.support_desk, userCode: s.user_code,
      actingAs: s.acting_as ? { id: s.acting_as, email: s.email } : undefined,
    };
  } catch (err) {
    if (!(err instanceof ApiError && err.code === "UNKNOWN_ACTION")) throw err;
  }
  try {
    const me = await api<CurrentUser>("getCurrentUser");
    if (login) recordLogin("getCurrentUser");
    return { ...NO_TENANCY, role: me.role, permissions: me.permissions, legacy: false, name: me.full_name || undefined };
  } catch (err) {
    if (err instanceof ApiError && err.code === "UNKNOWN_ACTION") {
      await api("whoami");
      return { ...NO_TENANCY, role: "ADMIN", permissions: [...PERMISSIONS], legacy: true };
    }
    throw err;
  }
}

function allows(p: Profile, permission: Permission): boolean {
  if (p.viewOnly && WRITE_PERMISSIONS.includes(permission)) return false;
  if (!p.sharedFeatures && SHARED_PERMISSIONS.includes(permission)) return false;
  return p.role === "ADMIN" || p.permissions.includes(permission);
}

function landingPath(p: Profile): string {
  if (p.tenancy && !p.companyId) return p.isParent ? "/parent" : "/select";
  return homePath(x => allows(p, x));
}

function failureText(err: unknown): string {
  if (err instanceof ApiError) return accessMessage(err.code, err.message);
  return err instanceof Error ? err.message : "Sign-in failed.";
}

/** Set by the app: starts the Overview's requests as soon as the account and company are confirmed. */
let loginWarmup: ((role: Role, path: string) => void) | null = null;
export function setLoginWarmup(fn: (role: Role, path: string) => void) { loginWarmup = fn; }
const LANDING_KEY = "blf.landing";
const warm = (p: Profile) => {
  try { sessionStorage.setItem(LANDING_KEY, JSON.stringify([p.role, landingPath(p)])); } catch { /* ignore */ }
  loginWarmup?.(p.role, landingPath(p));
};
/** After a refresh: asks for the page's data together with the account check instead of after it. The server checks both. */
const warmLast = () => {
  try { const [role, path] = JSON.parse(sessionStorage.getItem(LANDING_KEY) ?? "[]") as [Role?, string?]; if (role && path) loginWarmup?.(role, path); } catch { /* ignore */ }
};
const connection = (err: unknown) => err instanceof ApiError && isConnectionError(err.code);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [identity, setIdentity] = useState<Identity | null>(() => {
    const token = getValidToken();
    return token ? identityFromToken(token) : null;
  });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [restoring, setRestoring] = useState(() => Boolean(getValidToken()));
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const signedIn = Boolean(identity && profile);
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;

  const turn = useRef(0);   // the latest workspace change wins; a slower earlier one is ignored

  const handleCredential = useCallback(async ({ token, session }: Session) => {
    turn.current++;
    setError("");
    setChecking(true);
    saveToken(token);
    queryClient.clear();                 // nothing of an earlier sign-in stays
    setCompanyId("");
    try {
      const next = await loadProfile(true, session);
      warm(next);
      setIdentity(identityFromToken(token));
      setProfile(next);
      navigate(landingPath(next), { replace: true });
    } catch (err) {
      clearToken();
      queryClient.clear();
      setIdentity(null);
      setProfile(null);
      setError(failureText(err));
    } finally {
      setChecking(false);
    }
  }, [navigate, queryClient]);

  const signIn = useCallback(async (email: string, password: string) => {
    setError("");
    await handleCredential(await signInApi<Session>("login", { email, password }));
  }, [handleCredential]);

  const requestCode = useCallback(async (email: string) => {
    setError("");
    return (await signInApi<{ message: string }>("requestPasswordCode", { email })).message;
  }, []);

  const setPassword = useCallback(async (email: string, code: string, password: string) => {
    setError("");
    await handleCredential(await signInApi<Session>("setPassword", { email, code, password }));
  }, [handleCredential]);

  // After a refresh the token is still in this tab; the role and permissions are asked from the server again.
  useEffect(() => {
    if (!restoring) return;
    let cancelled = false;
    warmLast();
    loadProfile(false).catch(err => { if (connection(err) && !cancelled) return loadProfile(false); throw err; })
      .then(p => { if (!cancelled) { warm(p); setProfile(p); } })
      .catch(err => {
        if (cancelled) return;
        // Only a real refusal ends the sign-in. After a connection problem it is kept, so refreshing the page continues it.
        if (!connection(err)) clearToken();
        setIdentity(null);
        setError(connection(err) ? "Could not reach the server. Refresh the page to continue, or sign in again." : failureText(err));
      })
      .finally(() => { if (!cancelled) setRestoring(false); });
    return () => { cancelled = true; };
  }, [restoring]);

  const signOut = useCallback(() => {
    turn.current++;
    clearToken();
    try { sessionStorage.removeItem(LANDING_KEY); } catch { /* ignore */ }
    clearPersistedUi();
    setIdentity(null);
    setProfile(null);
    queryClient.clear();
    navigate("/login", { replace: true });
  }, [navigate, queryClient]);

  const openCompany = useCallback(async (companyId: string) => {
    const before = getCompanyId(), actedBefore = getActAs(), mine = ++turn.current;
    const isParent = Boolean(profile?.isParent);
    // Nothing of the previous company may stay on screen or in the tab.
    // The parent's own company list is not a company's data: it stays, so the list beside the page does not reload.
    const forget = () => { queryClient.removeQueries({ predicate: q => !(isParent && q.queryKey[0] === "parent") }); clearQueryCache(); clearPersistedUi(); };
    const enter = (next: Profile) => { warm(next); setProfile(next); navigate(landingPath(next)); };

    setCompanyId(companyId);
    if (isParent && !companyId) {
      // Back to the parent dashboard: nothing new to find out, so it opens at once. The server checks its data requests as always.
      forget();
      enter({ ...profile!, role: "ADMIN", permissions: [...PERMISSIONS], landing: "parent", companyId: "", companyName: "", viewOnly: false, sharedFeatures: false, actingAs: undefined, userCode: undefined, name: profile!.actingAs ? undefined : profile!.name });
      return;
    }
    // From the parent dashboard no company's data is on screen, so the company's page can load together with the access check.
    // (Between two companies it cannot: both use the same query keys.)
    const early = isParent && !before;
    if (early) { forget(); loginWarmup?.("ADMIN", "/"); }
    try {
      const next = await loadProfile(false);
      if (mine !== turn.current) return;
      if (next.companyId !== companyId) throw new ApiError("FORBIDDEN", "You cannot open that company.");
      if (!early) forget();
      enter(next);
    } catch (err) {
      if (mine !== turn.current) return;
      setCompanyId(before);
      setActAs(actedBefore);
      if (early) forget();
      toast.error(failureText(err));
    }
  }, [navigate, queryClient, profile]);

  const openUser = useCallback(async (userId: string, companyId?: string) => {
    const before = getActAs(), companyBefore = getCompanyId(), mine = ++turn.current;
    if (companyId) setCompanyId(companyId);
    setActAs(userId);
    try {
      const next = await loadProfile(false);
      if (mine !== turn.current) return;
      // An older Apps Script ignores the choice and would leave the administrator's rights on a "user" screen.
      if ((next.actingAs?.id ?? "") !== userId || (companyId && next.companyId !== companyId)) throw new ApiError("FORBIDDEN", "Could not open that user's panel. Publish the latest Apps Script and try again.");
      queryClient.removeQueries({ predicate: q => q.queryKey[0] !== "parent" });
      clearQueryCache();
      clearPersistedUi();
      warm(next);
      // Together with the page change: the page being left must not be checked against the new permissions.
      startTransition(() => { setProfile(next); navigate(userId || companyId ? landingPath(next) : "/users"); });
    } catch (err) {
      if (mine !== turn.current) return;
      setCompanyId(companyBefore);
      setActAs(before);
      toast.error(failureText(err));
    }
  }, [navigate, queryClient]);

  useEffect(() => {
    const expired = (code?: string) => {
      // Several queries can fail at once: only react the first time.
      if (!signedInRef.current) return;
      signedInRef.current = false;
      const known = code && code !== "UNAUTHENTICATED" ? accessMessage(code, "") : "";
      toast.error(known || "Your session expired. Please sign in again.");
      signOut();
    };
    setUnauthenticatedHandler(expired);
    setWaUnauthenticatedHandler(() => expired());
    return () => { setUnauthenticatedHandler(() => {}); setWaUnauthenticatedHandler(() => {}); };
  }, [signOut]);

  // In a user's panel the screens work with that user's email and name, not the signed-in account's.
  const user = useMemo<User | null>(() => (identity && profile
    ? profile.actingAs ? { ...profile, email: profile.actingAs.email, name: profile.name } : { ...identity, ...profile, name: profile.name || identity.name }
    : null), [identity, profile]);
  const can = useCallback((p: Permission) => Boolean(profile && allows(profile, p)), [profile]);
  const home = profile ? landingPath(profile) : "/";

  const value = useMemo(() => ({
    user, checking, restoring, error, signOut, signIn, requestCode, setPassword, openCompany, openUser, actingAs: profile?.actingAs, home,
    isParent: Boolean(profile?.isParent), companyId: profile?.companyId ?? "", companyName: profile?.companyName ?? "",
    viewOnly: Boolean(profile?.viewOnly), tenancy: Boolean(profile?.tenancy), sharedFeatures: profile?.sharedFeatures ?? true,
    workspaces: profile?.workspaces ?? [], support: profile?.support, supportDesk: profile?.supportDesk,
    isAdmin: profile?.role === "ADMIN", can,
  }), [user, checking, restoring, error, signOut, signIn, requestCode, setPassword, openCompany, openUser, home, profile, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
