import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, clearToken, getValidToken } from "./api";

/* Types returned by the Netlify Functions in netlify/functions/whatsapp-*.mts */

export type WaStatus = "pending" | "sent" | "delivered" | "read" | "played" | "failed";

export type WaMessage = {
  id: string;
  direction: "in" | "out";
  type: string;
  text: string;
  timestamp: number;
  status?: WaStatus;
  error?: string;
  sentBy?: string;
};

export type WaConversation = {
  key: string;
  waId: string;
  userId: string;
  name: string;
  lastText: string;
  lastDirection: "in" | "out";
  lastMessageAt: number;
  lastInboundAt: number;
  unread: number;
  consentAt?: number;
  windowOpen: boolean;
  windowEndsAt: number;
};

export type WaTemplate = { name: string; language: string; category: string; body: string; params: number };

export type WaSetup = { configured: boolean; missing: string[]; webhookPath: string };

let unauthenticated: (() => void) | null = null;
export function setWaUnauthenticatedHandler(fn: () => void) { unauthenticated = fn; }

/** Calls /api/whatsapp/* with the Google ID token. Same { ok, data | error } shape as the Apps Script API. */
async function waApi<T>(path: string, init?: { method?: "GET" | "POST"; body?: unknown }): Promise<T> {
  const token = getValidToken();
  if (!token) { unauthenticated?.(); throw new ApiError("UNAUTHENTICATED", "Please sign in."); }
  let res: Response;
  try {
    res = await fetch("/api/whatsapp/" + path, {
      method: init?.method ?? "GET",
      headers: { Authorization: "Bearer " + token, ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError("NETWORK", "Cannot reach the server. Check your internet connection.");
  }
  let body: { ok: boolean; data?: T; error?: { code: string; message: string } };
  try { body = await res.json(); } catch {
    throw new ApiError("NOT_DEPLOYED", res.status === 404
      ? "The WhatsApp functions are not running here. Use the Netlify site, or `npx -p netlify-cli netlify dev` locally."
      : "The server sent an unexpected response.");
  }
  if (!body.ok) {
    const code = body.error?.code ?? "SERVER_ERROR";
    if (code === "UNAUTHENTICATED") { clearToken(); unauthenticated?.(); }
    throw new ApiError(code, body.error?.message ?? "Something went wrong.");
  }
  return body.data as T;
}

const noRetry = (count: number, err: unknown) =>
  !(err instanceof ApiError && ["UNAUTHENTICATED", "FORBIDDEN", "NOT_CONFIGURED", "NOT_DEPLOYED", "NOT_FOUND"].includes(err.code)) && count < 1;

export function useWaSetup() {
  return useQuery({ queryKey: ["wa", "setup"], queryFn: () => waApi<WaSetup>("status"), staleTime: 5 * 60_000, retry: noRetry });
}

/** Conversation list, refreshed every 15 seconds while the tab is visible. */
export function useConversations(enabled = true) {
  return useQuery({
    queryKey: ["wa", "conversations"],
    queryFn: () => waApi<WaConversation[]>("conversations"),
    enabled,
    refetchInterval: 15_000,
    staleTime: 5_000,
    retry: noRetry,
  });
}

/** One conversation, refreshed every 5 seconds while open; opening it marks it read. */
export function useThread(key: string | null) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["wa", "thread", key],
    queryFn: async () => {
      const data = await waApi<{ conversation: WaConversation; messages: WaMessage[] }>(
        "messages?conversation=" + encodeURIComponent(key!) + "&markRead=1");
      qc.setQueryData<WaConversation[]>(["wa", "conversations"], list => list?.map(c => (c.key === key ? { ...c, unread: 0 } : c)));
      return data;
    },
    enabled: Boolean(key),
    refetchInterval: 5_000,
    staleTime: 2_000,
    retry: noRetry,
  });
}

export function useTemplates(enabled: boolean) {
  return useQuery({ queryKey: ["wa", "templates"], queryFn: () => waApi<WaTemplate[]>("templates"), enabled, staleTime: 5 * 60_000, retry: noRetry });
}

export type SendInput =
  | { to: string; text: string }
  | { to: string; template: { name: string; language: string; params: string[] }; consent?: boolean };

export function useSend() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendInput) => waApi<{ message: WaMessage; conversation: string }>("send", { method: "POST", body: input }),
    onSuccess: ({ message, conversation }) => {
      qc.setQueryData<{ conversation: WaConversation; messages: WaMessage[] }>(["wa", "thread", conversation], old =>
        old && !old.messages.some(m => m.id === message.id) ? { ...old, messages: [...old.messages, message] } : old);
      void qc.invalidateQueries({ queryKey: ["wa", "conversations"] });
    },
  });
}

/**
 * wa.me link that opens a chat in the user's own WhatsApp app (no API, no rules
 * broken: the user writes from their own phone). Indian 10-digit mobiles get 91.
 * '' for landlines and numbers that cannot be a WhatsApp number.
 */
export function waMeLink(phone: string, country: string): string {
  const raw = phone.trim();
  const digits = raw.replace(/\D/g, "");
  const india = !country || /india/i.test(country);
  if (raw.startsWith("+") && digits.length >= 8 && digits.length <= 15) return "https://wa.me/" + digits;
  if (india && /^[6-9]\d{9}$/.test(digits)) return "https://wa.me/91" + digits;
  if (india && /^91[6-9]\d{9}$/.test(digits)) return "https://wa.me/" + digits;
  return "";
}
