import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { useAuth } from "./auth";

export type SupportMessage = { message_id: string; from_support: boolean; sender_name: string; body: string; created_at: string };
export type SupportThread = { thread_id: string; company_name: string; user_email: string; user_name: string; unread: number; last_at: string; messages: SupportMessage[] };
export type SupportData = { desk: boolean; unread: number; threads: SupportThread[] };

/** Complaints and replies, for the support panel. Not asked for at all on servers without it. */
export function useSupport() {
  const { supportDesk } = useAuth();
  return useQuery({
    queryKey: ["support"],
    queryFn: () => api<SupportData>("listSupportMessages"),
    enabled: supportDesk !== undefined,
    refetchInterval: supportDesk ? 60_000 : 3 * 60_000,
    refetchOnWindowFocus: true,
  });
}

/** Lets a bell open the support panel on one conversation. */
export const OPEN_SUPPORT = "blf:open-support";
export const openSupport = (threadId: string) => window.dispatchEvent(new CustomEvent(OPEN_SUPPORT, { detail: threadId }));

export const when = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
