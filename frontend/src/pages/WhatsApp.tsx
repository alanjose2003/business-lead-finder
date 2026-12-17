import { Inbox } from "../components/whatsapp/Chat";
import { PageHeader } from "../components/ui";

export default function WhatsAppPage() {
  return (
    <div>
      <PageHeader
        title="WhatsApp"
        description="Chats with people who message your WhatsApp Business number. You can reply within 24 hours of their last message (first 1,000 replies a month free, then Meta charges); after that only approved templates."
      />
      <div className="h-[calc(100vh-14rem)] min-h-[480px] overflow-hidden rounded-card border border-ink-200 bg-white">
        <Inbox />
      </div>
    </div>
  );
}
