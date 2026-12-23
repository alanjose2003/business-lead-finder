import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Inbox } from "../components/whatsapp/Chat";
import { PageHeader, showError } from "../components/ui";
import { api } from "../lib/api";
import type { Lead } from "../lib/types";

export default function WhatsAppPage() {
  // /whatsapp?lead=<business_id> (the WhatsApp Chat button on a lead) opens that lead's conversation.
  const [params] = useSearchParams();
  const leadId = params.get("lead") ?? "";
  const lead = useQuery({
    queryKey: ["lead", leadId],
    queryFn: () => api<Lead>("getLead", { business_id: leadId }),
    enabled: Boolean(leadId),
    staleTime: 60_000,
  });
  if (lead.error) showError(lead.error);

  return (
    <div>
      <PageHeader title="WhatsApp Inbox" />
      <div className="h-[calc(100vh-11rem)] min-h-[480px] overflow-hidden rounded-card border border-ink-200 bg-white">
        <Inbox startLead={leadId ? lead.data ?? null : null} />
      </div>
    </div>
  );
}
