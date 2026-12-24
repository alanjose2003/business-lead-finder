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

export function saveToken(token: string) { sessionStorage.setItem(TOKEN_KEY, token); }
export function clearToken() { sessionStorage.removeItem(TOKEN_KEY); }

/** Reads the Google ID token payload (display/expiry only; the backend does the real check). */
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

/**
 * Calls the Apps Script API. Content-Type text/plain avoids a CORS preflight,
 * which Apps Script cannot answer. The response is always HTTP 200 with { ok, data | error }.
 */
export async function api<T = unknown>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const idToken = getValidToken();
  if (!idToken) { onUnauthenticated?.(); throw new ApiError("UNAUTHENTICATED", "Please sign in."); }
  let res: Response;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, idToken, params }),
    });
  } catch {
    throw new ApiError("NETWORK", "Cannot reach the server. Check your internet connection.");
  }
  let body: { ok: boolean; data?: T; error?: { code: string; message: string } };
  try { body = await res.json(); } catch { throw new ApiError("BAD_RESPONSE", "The server sent an unexpected response."); }
  if (!body.ok) {
    const code = body.error?.code ?? "SERVER_ERROR";
    // An account that was switched off, or never approved, is signed out like an expired sign-in.
    if (code === "UNAUTHENTICATED" || code === "ACCOUNT_INACTIVE" || code === "NOT_APPROVED") { clearToken(); onUnauthenticated?.(code); }
    throw new ApiError(code, body.error?.message ?? "Something went wrong.");
  }
  return body.data as T;
}
