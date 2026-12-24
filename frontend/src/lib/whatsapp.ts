import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, decodeToken, getValidToken } from "./api";
import type { Lead } from "./types";

/* WhatsApp lives in Apps Script (apps-script/WhatsApp.js): every call goes through the same signed-in api() as the rest of the dashboard. */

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
  leadName?: string;
  leadId?: string;
  leadCategory?: string;
  leadStatus?: string;
  hasFailed?: boolean;
  windowOpen: boolean;
  windowEndsAt: number;
};

export type WaTemplate = { name: string; language: string; category: string; body: string; params: number };

export type ConsentEvent = { status: "opted_in" | "opted_out"; method: string; note: string; by: string; at: number };
export type ConsentRecord = ConsentEvent & { waId: string; history: ConsentEvent[] };

export type WaSetup = { configured: boolean; missing: string[]; webhookPath: string; canImport?: boolean };

/** Kept for the sign-in code: api() already signs the user out on UNAUTHENTICATED. */
export function setWaUnauthenticatedHandler(_fn: () => void) { /* nothing to do */ }

const noRetry = (count: number, err: unknown) =>
  !(err instanceof ApiError && ["UNAUTHENTICATED", "FORBIDDEN", "NOT_CONFIGURED", "NOT_DEPLOYED", "NOT_FOUND"].includes(err.code)) && count < 1;

export function useWaSetup(enabled = true) {
  return useQuery({ queryKey: ["wa", "setup"], queryFn: () => api<WaSetup>("waStatus"), enabled, staleTime: 5 * 60_000, retry: noRetry });
}

/** Conversation list: every 20 seconds while a chat list is open, every 90 seconds when only the unread badge needs it (each check is a full Apps Script call). */
export function useConversations(enabled = true, watching = true) {
  return useQuery({
    queryKey: ["wa", "conversations"],
    queryFn: () => api<WaConversation[]>("waConversations"),
    enabled,
    refetchInterval: watching ? 20_000 : 90_000,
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
      const data = await api<{ conversation: WaConversation; messages: WaMessage[] }>("waMessages", { conversation: key, markRead: true });
      qc.setQueryData<WaConversation[]>(["wa", "conversations"], list => list?.map(c => (c.key === key ? { ...c, unread: 0 } : c)));
      return data;
    },
    enabled: Boolean(key),
    refetchInterval: 8_000,
    staleTime: 4_000,
    retry: noRetry,
  });
}

export function useTemplates(enabled: boolean) {
  return useQuery({ queryKey: ["wa", "templates"], queryFn: () => api<WaTemplate[]>("waTemplates"), enabled, staleTime: 5 * 60_000, retry: noRetry });
}

export type WaTemplateStatus = { name: string; language: string; category: string; status: string; reason: string };
export type NewTemplate = { name: string; language: string; category: "MARKETING" | "UTILITY"; text: string; examples: string[] };

/** Every template with its approval status (pending, approved, rejected). */
export function useTemplateStatuses(enabled: boolean) {
  return useQuery({ queryKey: ["wa", "template-statuses"], queryFn: () => api<WaTemplateStatus[]>("waTemplateStatuses"), enabled, staleTime: 30_000, retry: noRetry });
}

/** Sends a new template to Meta for approval. */
export function useCreateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewTemplate) => api<{ name: string; language: string; status: string }>("waCreateTemplate", input),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["wa", "template-statuses"] }); void qc.invalidateQueries({ queryKey: ["wa", "templates"] }); },
  });
}

/* ---------- leads: linking, activity, search ---------- */

export type LeadSummary = { id: string; name: string; phone: string; category: string; status: string; city: string; country: string };

export function useLeadSearch(q: string) {
  const term = q.trim();
  return useQuery({ queryKey: ["wa", "lead-search", term], queryFn: () => api<LeadSummary[]>("waLeadSearch", { q: term }), enabled: term.length >= 2, staleTime: 30_000 });
}
export function useLeadsForNumber(waId: string) {
  return useQuery({ queryKey: ["wa", "leads-for", waId], queryFn: () => api<LeadSummary[]>("waLeadsForNumber", { waId }), enabled: Boolean(waId), staleTime: 60_000 });
}
export function useLinkLead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { conversation: string; leadId: string }) => api<WaConversation>("waLinkLead", v),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["wa"] }); },
  });
}

export type LeadActivity =
  | { linked: false }
  | { linked: true; key: string; status: "Open" | "Closed"; unread: number; lastContactedAt: number; lastMessageAt: number; hasFailed: boolean;
      lastIncoming: { text: string; at: number; status: string } | null; lastOutgoing: { text: string; at: number; status: string } | null };

/** The lead's WhatsApp conversation as stored (shown in the Business Information popup). */
export function useLeadActivity(leadId: string | undefined, enabled = true) {
  return useQuery({ queryKey: ["wa", "lead-activity", leadId], queryFn: () => api<LeadActivity>("waLeadActivity", { leadId }), enabled: Boolean(leadId) && enabled, staleTime: 15_000, retry: noRetry });
}

/* ---------- settings: connection status ---------- */

export type WaConfigStatus = {
  configured: boolean; missing: string[];
  connection: "not_configured" | "untested" | "connected" | "failed";
  phone: string; verifiedName: string; lastTestAt: number; lastError: string;
  webhook: "not_verified" | "verified" | "receiving"; webhookVerifiedAt: number; lastWebhookAt: number;
};
export function useConfigStatus() {
  return useQuery({ queryKey: ["wa", "config"], queryFn: () => api<WaConfigStatus>("waConfigStatus"), staleTime: 15_000 });
}
export function useTestConnection() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api<WaConfigStatus>("waTestConnection"), onSuccess: d => { qc.setQueryData(["wa", "config"], d); } });
}

/* ---------- local message drafts (free text, no Meta approval) ---------- */

export const LOCAL_TEMPLATE_CATEGORIES = ["Business Introduction", "Website Development", "Follow-up", "Promotion", "Custom"] as const;
export type LocalTemplate = { id: string; name: string; category: string; content: string; description: string; source: string; created: string; updated: string };
export type LocalTemplateInput = { id?: string; name: string; category: string; content: string; description: string };

export function useLocalTemplates() {
  return useQuery({ queryKey: ["wa", "local-templates"], queryFn: () => api<LocalTemplate[]>("waLocalTemplates"), staleTime: 60_000, retry: noRetry });
}
export function useSaveLocalTemplate() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: LocalTemplateInput) => api<LocalTemplate>("waSaveLocalTemplate", v), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["wa", "local-templates"] }); } });
}
export function useDeleteLocalTemplate() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api<{ deleted: boolean }>("waDeleteLocalTemplate", { id }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["wa", "local-templates"] }); } });
}

export const TEMPLATE_VARIABLES = ["business_name", "category", "location", "contact_person", "phone_number", "your_name"] as const;

/** The signed-in user's name for {{your_name}}. */
export function myName(): string {
  const p = decodeToken(getValidToken() ?? "");
  return (p?.name || p?.email?.split("@")[0] || "").trim();
}

/**
 * Fills {{business_name}}, {{category}}, {{location}}, {{contact_person}}, {{phone_number}}, {{your_name}} from the lead.
 * Anything missing (or not a known variable) is dropped, never shown as {{…}}, and the spacing around it is tidied.
 */
export function fillVariables(text: string, lead?: Partial<Lead> | null, yourName = ""): string {
  const place = [lead?.city, lead?.district, lead?.state].filter((v, i, all): v is string => Boolean(v) && all.indexOf(v) === i).join(", ");
  const values: Record<string, string> = {
    business_name: lead?.business_name ?? "", category: lead?.subcategory || lead?.category || "", location: place,
    contact_person: "", phone_number: lead?.phone ?? "", your_name: yourName,
  };
  return text
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (values[k.toLowerCase()] ?? "").trim())
    .replace(/[ \t]+([,.!?;:])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    .trim();
}

export type LeadRef = { id: string; name: string };

export type SendInput =
  | { to: string; text: string; lead?: LeadRef }
  | { to: string; template: { name: string; language: string; params: string[] }; lead?: LeadRef };

export function useSend() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendInput) => api<{ message: WaMessage; conversation: string }>("waSend", input),
    onSuccess: ({ message, conversation }) => {
      qc.setQueryData<{ conversation: WaConversation; messages: WaMessage[] }>(["wa", "thread", conversation], old =>
        old && !old.messages.some(m => m.id === message.id) ? { ...old, messages: [...old.messages, message] } : old);
      void qc.invalidateQueries({ queryKey: ["wa", "conversations"] });
    },
  });
}

/** Opt-in / opt-out records for these numbers (digits with country code). */
export function useConsents(waIds: string[]) {
  const ids = [...new Set(waIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["wa", "consent", ids.join(",")],
    queryFn: () => api<{ records: Record<string, ConsentRecord>; methods: string[] }>("waConsentGet", { waIds: ids.join(",") }),
    enabled: ids.length > 0,
    staleTime: 15_000,
    retry: noRetry,
  });
}

export type ConsentInput = { waId: string; status: "opted_in" | "opted_out"; method?: string; note?: string; confirm?: boolean };

export function useRecordConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ConsentInput) => api<ConsentRecord>("waConsentSet", input),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["wa", "consent"] }); },
  });
}

/**
 * The WhatsApp id (digits with country code) for a phone number from the
 * sheet, or '' when it cannot be a WhatsApp number (landlines, toll-free,
 * local numbers). Indian 10-digit mobiles get 91.
 */
export function toWaId(phone: string, country: string): string {
  const raw = phone.trim();
  const digits = raw.replace(/\D/g, "");
  const india = !country || /india/i.test(country);
  if (raw.startsWith("+") && digits.length >= 8 && digits.length <= 15) return digits;
  if (india && /^[6-9]\d{9}$/.test(digits)) return "91" + digits;
  if (india && /^91[6-9]\d{9}$/.test(digits)) return digits;
  return "";
}

/**
 * wa.me link that opens a chat in the user's own WhatsApp app (no API, no rules
 * broken: the user writes from their own phone). Indian 10-digit mobiles get 91.
 * '' for landlines and numbers that cannot be a WhatsApp number.
 */
export function waMeLink(phone: string, country: string): string {
  const id = toWaId(phone, country);
  return id ? "https://wa.me/" + id : "";
}
