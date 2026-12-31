import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { X } from "lucide-react";
import { useConversations, useWaSetup } from "../../lib/whatsapp";
import { Inbox } from "./Chat";
import { usePersistedState } from "../../lib/hooks";

type Pos = { x: number; y: number };
const SIZE = 56;            // button diameter in px
const DRAG_THRESHOLD = 5;   // px of movement before a press counts as a drag

/** The WhatsApp logo. */
function WhatsAppLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.84 9.84 0 0 0 19.07 4.9 9.83 9.83 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.18-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.24-8.23 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.22-8.23 8.22Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.42h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.23-.16-.48-.29Z" />
    </svg>
  );
}

/** Floating WhatsApp button (bottom right) that opens a panel with every lead and chat. */
export function WhatsAppLauncher() {
  const [open, setOpen] = useState(false);
  // Draggable: the button can be placed anywhere inside the page content (the container it is rendered in).
  const [pos, setPos] = usePersistedState<Pos | null>("overview.whatsappPos", null);
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const clamp = (p: Pos): Pos => {
    const el = layer.current;
    if (!el) return p;
    return { x: Math.min(Math.max(0, p.x), Math.max(0, el.clientWidth - SIZE)), y: Math.min(Math.max(0, p.y), Math.max(0, el.clientHeight - SIZE)) };
  };
  // First time: bottom right of what is on screen. Always: keep it inside the page when the window is resized.
  useLayoutEffect(() => {
    const el = layer.current;
    if (!el) return;
    const place = () => setPos(p => {
      if (p) return clamp(p);
      const r = el.getBoundingClientRect();
      const visibleBottom = Math.min(r.bottom, window.innerHeight) - r.top;
      return clamp({ x: el.clientWidth - SIZE - 16, y: visibleBottom - SIZE - 16 });
    });
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = layer.current;
    if (!el || !pos) return;
    const box = el.getBoundingClientRect();
    drag.current = { dx: e.clientX - box.left - pos.x, dy: e.clientY - box.top - pos.y, sx: e.clientX, sy: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current, el = layer.current;
    if (!d || !el) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < DRAG_THRESHOLD) return; // still a click
    if (!d.moved) { d.moved = true; document.body.style.userSelect = "none"; }
    const box = el.getBoundingClientRect();
    setPos(clamp({ x: e.clientX - box.left - d.dx, y: e.clientY - box.top - d.dy }));
  };
  const endDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    document.body.style.userSelect = "";
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d?.moved) suppressClick.current = true; // the click that follows a drag must not open the panel
  };
  const onClick = () => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    setOpen(o => !o);
  };
  useEffect(() => () => { document.body.style.userSelect = ""; }, []);
  // Escape closes the chats panel, like every other pop-up.
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  // The Overview's own data loads first: WhatsApp starts checking a few seconds later, so the two never compete for Apps Script.
  const [ready, setReady] = useState(false);
  useEffect(() => { const t = setTimeout(() => setReady(true), 4000); return () => clearTimeout(t); }, []);
  const setup = useWaSetup(ready);
  const configured = Boolean(setup.data?.configured);
  const conversations = useConversations(configured, open);
  const unread = (conversations.data ?? []).reduce((n, c) => n + c.unread, 0);

  // Dashboard notifications: a new incoming message, or a message that could not be delivered (the first load is only the baseline).
  const seen = useRef<Map<string, { unread: number; failed: boolean }> | null>(null);
  useEffect(() => {
    const list = conversations.data;
    if (!list) return;
    const prev = seen.current;
    const next = new Map(list.map(c => [c.key, { unread: c.unread, failed: Boolean(c.hasFailed) }]));
    seen.current = next;
    if (!prev) return;
    for (const c of list) {
      const before = prev.get(c.key);
      const name = c.leadName || c.name || (c.waId ? "+" + c.waId : "a customer");
      if (c.unread > (before?.unread ?? 0)) toast(`New WhatsApp message from ${name}`, { description: c.lastText.slice(0, 80) });
      if (c.hasFailed && !before?.failed) toast.error(`A WhatsApp message to ${name} was not delivered`);
    }
  }, [conversations.data]);

  if (setup.isError) return null; // functions not deployed here (e.g. plain `npm run dev`)

  return (
    <>
      {open && (
        <div
          role="dialog"
          aria-label="WhatsApp chats"
          className="fixed inset-x-0 bottom-0 z-40 flex h-[85vh] flex-col overflow-hidden rounded-t-2xl border border-ink-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-6 sm:right-6 sm:h-[620px] sm:w-[400px] sm:rounded-2xl"
        >
          <div className="flex items-center justify-between bg-[#075E54] px-4 py-2 text-white">
            <span className="text-sm font-semibold">WhatsApp</span>
            <button onClick={() => setOpen(false)} className="rounded-full p-1 hover:bg-white/10" aria-label="Close chats"><X className="h-4 w-4" /></button>
          </div>
          <div className="min-h-0 flex-1"><Inbox compact defaultTab="leads" /></div>
        </div>
      )}
      {/* Overlay over the page content: it never blocks clicks except on the button itself */}
      <div ref={layer} className="pointer-events-none absolute inset-0 z-30">
        {pos && (
          <button
            type="button"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onClick={onClick}
            style={{ left: pos.x, top: pos.y, width: SIZE, height: SIZE, touchAction: "none" }}
            aria-label={open ? "Close WhatsApp chats" : "Open WhatsApp chats (drag to move)"}
            title="WhatsApp: click to open, drag to move"
            className="pointer-events-auto group absolute flex cursor-grab select-none items-center justify-center rounded-full bg-gradient-to-br from-[#4ae08a] via-[#25D366] to-[#128C7E] text-white shadow-[0_10px_24px_-6px_rgba(18,140,126,0.6),0_2px_6px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(0,0,0,0.12)] transition-[transform,box-shadow,filter] duration-300 ease-out hover:-translate-y-0.5 hover:scale-105 hover:shadow-[0_16px_32px_-6px_rgba(18,140,126,0.7),0_4px_10px_rgba(0,0,0,0.2),inset_0_1px_0_rgba(255,255,255,0.5),inset_0_-2px_4px_rgba(0,0,0,0.12)] active:scale-95 active:cursor-grabbing"
          >
            {/* soft gloss across the top half */}
            <span aria-hidden className="pointer-events-none absolute inset-x-1 top-0.5 h-1/2 rounded-full bg-gradient-to-b from-white/30 to-transparent" />
            {open ? <X className="relative h-6 w-6 drop-shadow" /> : <WhatsAppLogo className="relative h-8 w-8 drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]" />}
            {!open && unread > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger-500 px-1 text-[11px] font-bold">{unread > 99 ? "99+" : unread}</span>
            )}
          </button>
        )}
      </div>
    </>
  );
}
