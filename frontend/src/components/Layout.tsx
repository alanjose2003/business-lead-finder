import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import clsx from "clsx";
import { CalendarClock, Globe, History, LayoutDashboard, LogOut, Menu, Settings as SettingsIcon, Users as UsersIcon } from "lucide-react";
import logo from "../assets/creztio-logo.jpg";
import { useAuth } from "../lib/auth";
import { ROLE_LABEL, type Permission } from "../lib/roles";
import { Drawer, focusRing } from "./ui";
import FollowUpBell from "./FollowUpBell";

type NavItem = { to: string; label: string; icon: typeof History; /** shown when the account has this permission (none = everyone) */ needs?: Permission };

/** The links this account may use. The server refuses the data of the others too; this only keeps the bar honest. */
function useNav(): NavItem[] {
  const { can, isAdmin } = useAuth();
  const items: NavItem[] = [
    { to: "/", label: "Overview", icon: LayoutDashboard, needs: "VIEW_OVERVIEW" },
    { to: "/executions", label: "Execution History", icon: History, needs: "VIEW_EXECUTION_HISTORY" },
    // Administrators: schedule and system limits. Everyone else: their own notification settings.
    { to: "/settings", label: can("MANAGE_GLOBAL_SETTINGS") ? "Scheduler" : "Settings", icon: can("MANAGE_GLOBAL_SETTINGS") ? CalendarClock : SettingsIcon },
    // In the website this page explains and links the desktop app; in the desktop app it is the browser
    { to: "/browser", label: "Browser", icon: Globe },
    { to: "/users", label: "User Management", icon: UsersIcon, needs: "MANAGE_USERS" },
  ];
  return items.filter(i => (i.needs ? can(i.needs) : true) && (i.to !== "/users" || isAdmin));
}

/** Company logo (white on black: blends into the dark header) and the product name. */
function Brand() {
  return (
    <NavLink to="/" className={clsx("brand-link group flex shrink-0 items-center gap-3 rounded-control", focusRing)} aria-label="Business Lead Finder, Overview">
      <img src={logo} alt="Creztio" width={1581} height={314} draggable={false} className="logo-on-dark hidden h-[18px] w-auto select-none sm:block" />
      <span aria-hidden className="hidden h-6 w-px bg-gradient-to-b from-transparent via-gold-400/70 to-transparent sm:block" />
      <span className="brand-name whitespace-nowrap text-[15px] font-semibold tracking-tight">Business Lead Finder</span>
    </NavLink>
  );
}

type Box = { left: number; width: number };
const boxOf = (el: HTMLElement): Box => ({ left: el.offsetLeft, width: el.offsetWidth });

/**
 * Desktop links on the dark header.
 * Hover: a soft highlight slides from link to link following the cursor (or keyboard focus)
 * and fades out when the pointer leaves the bar.
 * Active: a gold underline under the current page; it stays put while other links are hovered.
 */
function TopNav() {
  const NAV = useNav();
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const [active, setActive] = useState<Box | null>(null);
  const [hover, setHover] = useState<Box | null>(null);   // last hovered link (kept while fading out)
  const [visible, setVisible] = useState(false);
  const [glide, setGlide] = useState(false);   // false on first hover: appear in place instead of sliding in

  useLayoutEffect(() => {
    const update = () => {
      const el = navRef.current?.querySelector<HTMLElement>('a[aria-current="page"]');
      setActive(el ? boxOf(el) : null);
    };
    update();
    window.addEventListener("resize", update);
    void document.fonts?.ready.then(update); // link widths change once Inter has loaded
    return () => window.removeEventListener("resize", update);
  }, [pathname, NAV.length]);

  const point = (el: HTMLElement) => {
    setGlide(visible);
    setHover(boxOf(el));
    setVisible(true);
  };
  const leave = () => setVisible(false);

  return (
    <nav
      ref={navRef} aria-label="Main" className="relative flex h-16 items-center gap-0.5"
      onMouseLeave={leave}
      onBlur={e => { if (!navRef.current?.contains(e.relatedTarget as Node)) leave(); }}
    >
      {/* hover highlight */}
      <span
        aria-hidden
        className={clsx(
          "pointer-events-none absolute top-1/2 h-9 -translate-y-1/2 rounded-full bg-gold-400/[0.10] ring-1 ring-inset ring-gold-400/25",
          // one transition class only (two would override each other)
          glide ? "transition-[left,width,opacity] duration-300 ease-soft" : "transition-opacity duration-200 ease-soft",
          visible && hover ? "opacity-100" : "opacity-0",
        )}
        style={hover ?? undefined}
      />
      {NAV.map(({ to, label, icon: Icon }, i) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          style={{ animationDelay: `${120 + i * 55}ms` }}
          onMouseEnter={e => point(e.currentTarget)}
          onFocus={e => point(e.currentTarget)}
          className={({ isActive }) => clsx(
            "nav-in group relative flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-2 text-[13.5px] font-medium",
            "transition-colors duration-200 ease-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400/60",
            isActive ? "text-gold-200" : "text-white/75 hover:text-white",
          )}
        >
          {({ isActive }) => <>
            <Icon className={clsx(
              "h-4 w-4 shrink-0 transition-[color,transform] duration-200 ease-soft group-hover:-translate-y-px",
              isActive ? "text-gold-400" : "text-white/55 group-hover:text-gold-200",
            )} />
            {label}
          </>}
        </NavLink>
      ))}
      {/* active page marker */}
      <span
        aria-hidden
        className={clsx("pointer-events-none absolute bottom-0 h-[2px] rounded-full bg-gold-400 shadow-[0_0_10px_rgb(216_189_130/0.55)] transition-[left,width,opacity] duration-300 ease-soft", !active && "opacity-0")}
        style={active ? { left: active.left + 12, width: active.width - 24 } : undefined}
      />
    </nav>
  );
}

/** Mobile and tablet menu: a list with a gold marker on the selected page and touch feedback. */
function MobileNav({ onNavigate }: { onNavigate: () => void }) {
  const NAV = useNav();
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
              ? "bg-brand-50 text-brand-700 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-gold-500"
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
    <p className={dark ? "text-xs text-white/65 [&_a]:decoration-white/25 [&_a:hover]:text-gold-400" : "text-xs text-ink-500"}>
      Data ©{" "}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline decoration-ink-300 underline-offset-2 hover:text-ink-700">OpenStreetMap contributors</a>
      {", "}
      <a href="https://overturemaps.org/" target="_blank" rel="noopener noreferrer" className="underline decoration-ink-300 underline-offset-2 hover:text-ink-700">Overture Maps Foundation</a>
      {" · "}Powered by{" "}
      <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer" className="underline decoration-ink-300 underline-offset-2 hover:text-ink-700">Geoapify</a>
    </p>
  );
}

/** Small label next to the profile: gold for administrators, plain for users. Same theme for both. */
function RoleTag({ role, light = false, className }: { role: "ADMIN" | "USER"; light?: boolean; className?: string }) {
  const admin = role === "ADMIN";
  return (
    <span className={clsx(
      "items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide",
      admin ? (light ? "bg-gold-200/60 text-gold-600 ring-1 ring-gold-400/60" : "bg-gold-500/15 text-gold-200 ring-1 ring-gold-400/40")
        : (light ? "bg-ink-100 text-ink-600 ring-1 ring-ink-200" : "bg-white/10 text-white/70 ring-1 ring-white/15"),
      light && "inline-flex", className,
    )}>{ROLE_LABEL[role]}</span>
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
        className={clsx("flex items-center gap-2 rounded-full py-1 pl-1 pr-1 transition-colors hover:bg-white/10 active:bg-white/15 sm:pr-3", focusRing, open && "bg-white/10")}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {user.picture
          ? <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full ring-1 ring-gold-400/50" />
          : <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-gold-200 ring-1 ring-gold-400/40">{initial}</span>}
        <span className="hidden max-w-40 truncate text-[13px] font-medium text-white/85 sm:block">{user.name || user.email}</span>
        <RoleTag role={user.role} className="hidden sm:inline-flex" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" className="anim-pop user-menu card-dark absolute right-0 z-40 mt-2 w-60 rounded-card p-1">
            <div className="border-b border-white/10 px-3 py-2">
              <div className="truncate text-sm font-medium text-ink-800">{user.name}</div>
              <div className="truncate text-xs text-ink-500">{user.email}</div>
              <RoleTag role={user.role} className="mt-1.5 inline-flex" />
            </div>
            <button
              role="menuitem"
              onClick={() => { setOpen(false); signOut(); }}
              className="mt-1 flex w-full items-center gap-2 rounded-control px-3 py-2 text-sm text-ink-700 transition-colors hover:bg-white/10"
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
  // Every card sheen runs on the same clock, so they glide together instead of each starting when it appeared.
  useEffect(() => {
    let t = 0;
    const sync = () => {
      for (const a of document.getAnimations()) {
        if ((a as CSSAnimation).animationName === "card-sheen" && a.startTime !== 0) a.startTime = 0;
      }
    };
    // Only react when a dark card is added (not to every text change, which would run constantly while numbers count up).
    const hasCard = (n: Node) => n instanceof Element && (n.classList.contains("card-dark") || n.querySelector(".card-dark") !== null);
    const mo = new MutationObserver((list) => {
      if (!list.some((m) => Array.from(m.addedNodes).some(hasCard))) return;
      clearTimeout(t); t = window.setTimeout(sync, 80);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    sync();
    return () => { mo.disconnect(); clearTimeout(t); };
  }, []);

  return (
    <div className="flex min-h-full flex-col">
      <header className="top-bar sticky top-0 z-20">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-4 px-4 sm:px-6 lg:px-8">
          <button className={clsx("-ml-1 rounded-control p-2 text-white/80 transition-colors hover:bg-white/10 hover:text-white active:bg-white/15 xl:hidden", focusRing)} onClick={() => setMobileOpen(true)} aria-label="Open menu">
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

      <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8">
        {/* key: each page fades in when it opens */}
        <div key={pathname} className="anim-page mx-auto max-w-[1400px]">{children ?? <Outlet />}</div>
      </main>

      <footer className="border-t border-gold-400/25 bg-forest-950 px-4 py-3 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-[1400px]"><Attribution dark /></div>
      </footer>
    </div>
  );
}
