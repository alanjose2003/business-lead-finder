import { API_URL } from "./config";

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const TOKEN_KEY = "blf_id_token";
let onUnauthenticated: ((code?: string) => void) | null = null;

/** Called when the server no longer accepts the sign-in. The code tells why (UNAUTHENTICATED, ACCOUNT_INACTIVE, NOT_APPROVED). */
export function setUnauthenticatedHandler(fn: (code?: string) => void) { onUnauthenticated = fn; }

const COMPANY_KEY = "blf_company";
/** The company workspace this tab is in ('' = none: the parent dashboard, or before companies exist). Only a request: the server checks it. */
export function getCompanyId(): string { try { return sessionStorage.getItem(COMPANY_KEY) || ""; } catch { return ""; } }
export function setCompanyId(id: string) {
  if (id !== getCompanyId()) setActAs("");   // a user's panel belongs to one company
  try { if (id) sessionStorage.setItem(COMPANY_KEY, id); else sessionStorage.removeItem(COMPANY_KEY); } catch { /* ignore */ }
}

const ACT_KEY = "blf_act_as";
/** The user whose panel the parent is working in ('' = own view). Only a request: the server checks it. */
export function getActAs(): string { try { return sessionStorage.getItem(ACT_KEY) || ""; } catch { return ""; } }
export function setActAs(userId: string) { try { if (userId) sessionStorage.setItem(ACT_KEY, userId); else sessionStorage.removeItem(ACT_KEY); } catch { /* ignore */ } }

export function saveToken(token: string) { sessionStorage.setItem(TOKEN_KEY, token); }
export function clearToken() { sessionStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem("blf.qc"); setCompanyId(""); }

/** Reads the sign-in token's payload (display/expiry only; the backend does the real check). */
export function decodeToken(token: string): { email: string; name?: string; picture?: string; exp: number } | null {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(atob(part).split("").map(c => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2)).join(""));
    return JSON.parse(json);
  } catch { return null; }
}

/** Returns a stored token that is still valid for at least 60 seconds, else null. */
export function getValidToken(): string | null {
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  const payload = decodeToken(token);
  if (!payload || payload.exp * 1000 < Date.now() + 60_000) { clearToken(); return null; }
  return token;
}

/** The parent company's own requests: about all companies, so they are sent without the open one. */
const PARENT_ACTIONS = new Set(["listCompanies", "getCompany", "createCompany", "updateCompany", "updateCompanyStatus", "getParentOverview", "getParentPerformance", "getCompanyDetail", "listActivities"]);

/** Edits that take the sheet lock once, before writing: a "busy" answer means nothing was changed. */
const RETRY_WHEN_BUSY = new Set(["updateLead", "updateReview", "deleteLeads", "deleteBusinesses", "saveConfig", "deleteConfig"]);

/**
 * Calls the Apps Script API. Content-Type text/plain avoids a CORS preflight,
 * which Apps Script cannot answer. The response is always HTTP 200 with { ok, data | error }.
 */
export async function api<T = unknown>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const idToken = getValidToken();
  if (!idToken) { onUnauthenticated?.(); throw new ApiError("UNAUTHENTICATED", "Please sign in."); }
  const own = PARENT_ACTIONS.has(action);
  const request = { action, idToken, params, company_id: own ? undefined : getCompanyId() || undefined, act_as: own ? undefined : getActAs() || undefined };
  let body = await post<T>(request);
  if (!body.ok && body.error?.code === "BUSY" && RETRY_WHEN_BUSY.has(action)) {
    await new Promise((done) => setTimeout(done, 1500));
    body = await post<T>(request);
  }
  if (!body.ok) {
    const code = body.error?.code ?? "SERVER_ERROR";
    // An account that was switched off, or never approved, is signed out like an expired sign-in.
    if (code === "UNAUTHENTICATED" || code === "ACCOUNT_INACTIVE" || code === "NOT_APPROVED") { clearToken(); onUnauthenticated?.(code); }
    // The company was switched off or the membership removed while working: the auth provider signs out with the reason.
    else if (code === "COMPANY_INACTIVE" || code === "NO_WORKSPACE") onUnauthenticated?.(code);
    throw new ApiError(code, body.error?.message ?? "Something went wrong.");
  }
  return body.data as T;
}

/** The requests that need no sign-in: signing in, asking for a code and setting a password. */
export async function signInApi<T>(action: "login" | "requestPasswordCode" | "setPassword", params: Record<string, string>): Promise<T> {
  const send = () => post<T>({ action, params });
  // Signing in twice is harmless, so a dropped connection is tried once more. A code or a new password is never sent twice.
  const body = action === "login" ? await onceMore(send) : await send();
  if (body.ok) return body.data as T;
  if (body.error?.code === "UNKNOWN_ACTION") throw new ApiError("UNKNOWN_ACTION", "Password sign-in is not on the server yet. Publish the updated Apps Script first.");
  throw new ApiError(body.error?.code ?? "SERVER_ERROR", body.error?.message ?? "Something went wrong.");
}

/** A connection problem, not an answer about the account. */
export const isConnectionError = (code?: string) => code === "NETWORK" || code === "BAD_RESPONSE" || code === "BAD_GATEWAY";

async function onceMore<T>(send: () => Promise<Reply<T>>): Promise<Reply<T>> {
  try {
    const body = await send();
    if (body.ok || !isConnectionError(body.error?.code)) return body;
  } catch { /* try again */ }
  return send();
}

/** Opens the connection to the server while the sign-in form is being filled in. No data, no sign-in. */
export const wakeServer = () => { void fetch(API_URL).catch(() => {}); };

type Reply<T> = { ok: boolean; data?: T; error?: { code: string; message: string } };

async function post<T>(request: Record<string, unknown>): Promise<Reply<T>> {
  let res: Response;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(request),
    });
  } catch {
    throw new ApiError("NETWORK", "Cannot reach the server. Check your internet connection.");
  }
  try { return await res.json(); } catch {
    // Not an answer from the app: the host gave up waiting, or Google sent its own busy or error page.
    throw new ApiError("BAD_RESPONSE", "The server is busy or took too long to answer. Refresh to check whether your change was saved, then try again.");
  }
}
