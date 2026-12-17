import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import clsx from "clsx";
import { History, LayoutDashboard, LogOut, Menu, MessageCircle, Search, Settings } from "lucide-react";
import { useAuth } from "../lib/auth";
import { Drawer, focusRing } from "./ui";
import { WhatsAppLauncher } from "./whatsapp/Launcher";
import FollowUpBell from "./FollowUpBell";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/configs", label: "Search Configuration", icon: Search },
  { to: "/executions", label: "Execution History", icon: History },
  { to: "/settings", label: "Settings", icon: Settings },
  { to: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
];

function Brand() {
  return (
    <NavLink to="/" className={clsx("flex shrink-0 items-center gap-2.5 rounded-control", focusRing)}>
      <span className="flex h-8 w-8 items-center justify-center rounded-control bg-brand-600 text-white shadow-card ring-1 ring-brand-700">
        <Search className="h-4 w-4" strokeWidth={2.25} />
      </span>
      <span className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-ink-900">Business Lead Finder</span>
    </NavLink>
  );
}

/**
 * Desktop links. Hover: a soft background and darker text. Active: navy text and a
 * slim underline that slides to the selected link (stays when the cursor leaves).
 */
function TopNav() {
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const update = () => {
      const el = navRef.current?.querySelector<HTMLElement>('a[aria-current="page"]');
      setBar(el ? { left: el.offsetLeft + 10, width: el.offsetWidth - 20 } : null);
    };
    update();
    window.addEventListener("resize", update);
    void document.fonts?.ready.then(update); // link widths change once Inter has loaded
    return () => window.removeEventListener("resize", update);
  }, [pathname]);

  return (
    <nav ref={navRef} aria-label="Main" className="relative flex h-16 items-center gap-0.5">
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          className={({ isActive }) => clsx(
            "group flex items-center gap-2 whitespace-nowrap rounded-control px-3 py-1.5 text-[13.5px] font-medium",
            "transition-[background-color,color] duration-150 ease-soft",
            focusRing,
            isActive ? "text-brand-600" : "text-ink-600 hover:bg-ink-100 hover:text-ink-900",
          )}
        >
          {({ isActive }) => <>
            <Icon className={clsx("h-4 w-4 shrink-0 transition-colors duration-150", isActive ? "text-brand-600" : "text-ink-400 group-hover:text-ink-700")} />
            {label}
          </>}
        </NavLink>
      ))}
      <span
        aria-hidden
        className={clsx("absolute bottom-0 h-[2px] rounded-full bg-brand-600 transition-[left,width,opacity] duration-300 ease-soft", !bar && "opacity-0")}
        style={bar ? { left: bar.left, width: bar.width } : undefined}
      />
    </nav>
  );
}

/** Mobile and tablet menu: a list with a navy marker on the selected page and touch feedback. */
function MobileNav({ onNavigate }: { onNavigate: () => void }) {
  return (
    <nav aria-label="Main" className="space-y-0.5 p-3">
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          onClick={onNavigate}
          className={({ isActive }) => clsx(
            "relative flex items-center gap-3 rounded-control px-3 py-2.5 text-sm font-medium",
            "transition-[background-color,color,transform] duration-150 ease-soft active:scale-[0.99] active:bg-ink-200",
            focusRing,
            isActive
              ? "bg-brand-50 text-brand-600 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-brand-600"
              : "text-ink-700 hover:bg-ink-100 hover:text-ink-900",
          )}
        >
          <Icon className="h-4 w-4 shrink-0" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Attribution({ dark = false }: { dark?: boolean }) {
  return (
    <p className={dark ? "text-xs text-white/45 [&_a]:decoration-white/25 [&_a:hover]:text-gold-400" : "text-xs text-ink-500"}>
      Data ©{" "}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline decoration-ink-300 underline-offset-2 hover:text-ink-700">OpenStreetMap contributors</a>
      {", "}
      <a href="https://overturemaps.org/" target="_blank" rel="noopener noreferrer" className="underline decoration-ink-300 underline-offset-2 hover:text-ink-700">Overture Maps Foundation</a>
      {" · "}Powered by{" "}
      <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer" className="underline decoration-ink-300 underline-offset-2 hover:text-ink-700">Geoapify</a>
    </p>
  );
}

function UserMenu() {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  const initial = (user.name || user.email).charAt(0).toUpperCase();
  return (
    <div className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className={clsx("flex items-center gap-2 rounded-full py-1 pl-1 pr-1 transition-colors hover:bg-ink-100 sm:pr-3", focusRing)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {user.picture
          ? <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full ring-1 ring-ink-200" />
          : <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-600 ring-1 ring-brand-200">{initial}</span>}
        <span className="hidden max-w-40 truncate text-[13px] font-medium text-ink-700 sm:block">{user.name || user.email}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" className="anim-pop absolute right-0 z-40 mt-2 w-60 rounded-card border border-ink-200 bg-white p-1 shadow-pop">
            <div className="border-b border-ink-100 px-3 py-2">
              <div className="truncate text-sm font-medium text-ink-800">{user.name}</div>
              <div className="truncate text-xs text-ink-500">{user.email}</div>
            </div>
            <button
              role="menuitem"
              onClick={() => { setOpen(false); signOut(); }}
              className="mt-1 flex w-full items-center gap-2 rounded-control px-3 py-2 text-sm text-ink-700 transition-colors hover:bg-ink-100"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function Layout({ children }: { children?: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-20 border-b border-ink-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6 lg:px-8">
          <button className={clsx("-ml-1 rounded-control p-2 text-ink-600 transition-colors hover:bg-ink-100 active:bg-ink-200 xl:hidden", focusRing)} onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <Brand />
          <div className="hidden min-w-0 flex-1 justify-center xl:flex">
            <TopNav />
          </div>
          <div className="ml-auto flex items-center gap-1 sm:gap-2 xl:ml-0">
            <FollowUpBell />
            <UserMenu />
          </div>
        </div>
      </header>

      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Menu" side="left" width="max-w-72">
        <MobileNav onNavigate={() => setMobileOpen(false)} />
      </Drawer>

      <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
        {/* key: each page fades in when it opens */}
        <div key={pathname} className="anim-page mx-auto max-w-7xl">{children ?? <Outlet />}</div>
      </main>

      <footer className="border-t border-ink-200 bg-white px-4 py-3 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl"><Attribution /></div>
      </footer>
      <WhatsAppLauncher />
    </div>
  );
}
