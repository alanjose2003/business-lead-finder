import { useState } from "react";
import { useLocation } from "react-router-dom";
import { MessageCircle, X } from "lucide-react";
import { useConversations, useWaSetup } from "../../lib/whatsapp";
import { Inbox } from "./Chat";

/** Floating WhatsApp button (bottom right) that opens the inbox in a chat window. */
export function WhatsAppLauncher() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const setup = useWaSetup();
  const configured = Boolean(setup.data?.configured);
  const conversations = useConversations(configured);
  const unread = (conversations.data ?? []).reduce((n, c) => n + c.unread, 0);

  if (location.pathname.startsWith("/whatsapp")) return null; // the full inbox is already on screen
  if (setup.isError) return null; // functions not deployed here (e.g. plain `npm run dev`)

  return (
    <>
      {open && (
        <div
          role="dialog"
          aria-label="WhatsApp chats"
          className="fixed inset-x-0 bottom-0 z-40 flex h-[85vh] flex-col overflow-hidden rounded-t-2xl border border-ink-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-24 sm:right-6 sm:h-[600px] sm:w-[380px] sm:rounded-2xl"
        >
          <div className="flex items-center justify-between bg-[#075E54] px-4 py-2 text-white">
            <span className="text-sm font-semibold">WhatsApp</span>
            <button onClick={() => setOpen(false)} className="rounded-full p-1 hover:bg-white/10" aria-label="Close chats"><X className="h-4 w-4" /></button>
          </div>
          <div className="min-h-0 flex-1"><Inbox compact /></div>
        </div>
      )}
      <button
        onClick={() => setOpen(o => !o)}
        aria-label={open ? "Close WhatsApp chats" : "Open WhatsApp chats"}
        className="fixed bottom-6 right-6 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-pop transition hover:scale-105 hover:bg-[#1ebe5b]"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-7 w-7" />}
        {!open && unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger-500 px-1 text-[11px] font-bold">{unread > 99 ? "99+" : unread}</span>
        )}
      </button>
    </>
  );
}
