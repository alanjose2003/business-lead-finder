import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import clsx from "clsx";
import { CalendarClock, Globe, History, LayoutDashboard, LogOut, Menu, ScrollText, Settings as SettingsIcon, Users as UsersIcon } from "lucide-react";
import logo from "../assets/creztio-logo.jpg";
import clearLogo from "../assets/creztio-logo-clear.png";
import { useAuth } from "../lib/auth";
import { ROLE_LABEL, type Permission } from "../lib/roles";
import { Drawer, focusRing } from "./ui";
import FollowUpBell from "./FollowUpBell";
import SupportButton from "./SupportButton";
import SupportBell from "./SupportBell";
import CompanyLogo from "./CompanyLogo";

// only the parent account needs it, so everyone else never downloads it
const CompanyList = lazy(() => import("./CompanyList"));
const ActivityLog = lazy(() => import("./ActivityLog"));
const RunStatus = lazy(() => import("./RunStatus"));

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
export function Brand({ compact = false }: { /** a company name sits next to it: drop the product name to make room */ compact?: boolean }) {
  const { isAdmin, isParent } = useAuth();
  const companyUser = !isAdmin && !isParent; // their logo has no background of its own
  return (
    <div className="brand-link flex shrink-0 select-none items-center gap-3">
      <img src={companyUser ? clearLogo : logo} alt="Creztio" width={1581} height={314} draggable={false} className={clsx(!companyUser && "logo-on-dark", "hidden h-[23px] w-auto select-none sm:block")} />
      <span aria-hidden className={clsx("hidden h-6 w-px bg-gradient-to-b from-transparent via-gold-400/70 to-transparent sm:block", compact && "2xl:block xl:hidden")} />
      <span className={clsx(compact && "xl:hidden 2xl:inline", "brand-name whitespace-nowrap text-[15px] font-semibold tracking-tight")}>Business Lead Finder</span>
    </div>
  );
}

type Box = { left: number; width: number };
const boxOf = (el: HTMLElement): Box => ({ left: el.offsetLeft, width: el.offsetWidth });

/**
 * Desktop links on the dark header.
 * Hover: a soft highlight slides from link to link following the cursor (or keyboard focus).
 * Active: a gold underline under the current page.
 */
function TopNav() {
  const NAV = useNav();
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const [active, setActive] = useState<Box | null>(null);
  const [hover, setHover] = useState<Box | null>(null);
  const [visible, setVisible] = useState(false);
  const [glide, setGlide] = useState(false);

  useLayoutEffect(() => {
    const update = () => {
      const el = navRef.current?.querySelector<HTMLElement>('a[aria-current="page"]');
      setActive(el ? boxOf(el) : null);
    };
    update();
    window.addEventListener("resize", update);
    void document.fonts?.ready.then(update);
    return () => window.removeEventListener("resize", update);
  }, [pathname, NAV.length]);

  const point = (el: HTMLElement) => { setGlide(visible); setHover(boxOf(el)); setVisible(true); };
  const leave = () => setVisible(false);

  return (
    <nav
      ref={navRef} aria-label="Main" className="relative flex h-14 items-center gap-0.5"
      onMouseLeave={leave}
      onBlur={e => { if (!navRef.current?.contains(e.relatedTarget as Node)) leave(); }}
    >
      <span
        aria-hidden
        className={clsx(
          "pointer-events-none absolute top-1/2 h-9 -translate-y-1/2 rounded-full bg-gold-400/[0.10] ring-1 ring-inset ring-gold-400/25",
          glide ? "transition-[left,width,opacity] duration-300 ease-soft" : "transition-opacity duration-200 ease-soft",
          visible && hover ? "opacity-100" : "opacity-0",
        )}
        style={hover ?? undefined}
      />
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          onMouseEnter={e => point(e.currentTarget)}
          onFocus={e => point(e.currentTarget)}
          className={({ isActive }) => clsx(
            "group relative flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-2 text-[13.5px] font-medium",
            "transition-colors duration-200 ease-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400/60",
            isActive ? "text-gold-200" : "text-white/75 hover:text-white",
          )}
        >
          {({ isActive }) => <>
            <Icon className={clsx("h-4 w-4 shrink-0 transition-colors duration-200", isActive ? "text-gold-400" : "text-white/55 group-hover:text-gold-200")} />
            {label}
          </>}
        </NavLink>
      ))}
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
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline decoration-ink-300 underline-offset-2 hover:text-ink-700">OpenStreetMap Contributors</a>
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
      "items-center rounded-full px-2 py-0.5 text-[12px] font-semibold",
      admin ? (light ? "bg-gold-200/60 text-gold-600 ring-1 ring-gold-400/60" : "bg-gold-500/15 text-gold-200 ring-1 ring-gold-400/40")
        : (light ? "bg-ink-100 text-ink-600 ring-1 ring-ink-200" : "bg-white/10 text-white/70 ring-1 ring-white/15"),
      light && "inline-flex", className,
    )}>{ROLE_LABEL[role]}</span>
  );
}

export function UserMenu() {
  const { user, signOut, workspaces, companyId, isParent, openCompany, can } = useAuth();
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState(false);
  const [runs, setRuns] = useState(false);
  const others = isParent ? [] : workspaces.filter(w => w.company_id !== companyId && w.status === "ACTIVE");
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
        <span className={clsx("hidden max-w-40 truncate text-[13px] font-medium text-white/85 sm:block", companyId && "xl:hidden 2xl:block")}>{user.name || user.email}</span>
        <RoleTag role={user.role} className={clsx("hidden sm:inline-flex", companyId && "xl:hidden 2xl:inline-flex")} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" className="anim-pop user-menu card-dark absolute right-0 z-40 mt-2 w-60 rounded-card p-1">
            <div className="border-b border-white/10 px-3 py-2">
              <div className="truncate text-sm font-medium text-ink-800">{user.name}</div>
              <div className="truncate text-xs text-ink-500">{user.email}</div>
              <RoleTag role={user.role} className="mt-1.5 inline-flex" />
              {user.userCode && user.role !== "ADMIN" && !isParent && <div className="tabular mt-1 text-xs text-ink-600">User ID: {user.userCode}</div>}
            </div>
            {isParent && (
              <button role="menuitem" onClick={() => { setOpen(false); setLogs(true); }}
                className="mt-1 flex w-full items-center gap-2 rounded-control px-3 py-2 text-sm text-ink-700 transition-colors hover:bg-white/10">
                <ScrollText className="h-4 w-4" /> Logs
              </button>
            )}
            {/* the status of each search run; the parent panel itself has no runs, only an open company does */}
            {can("VIEW_EXECUTION_HISTORY") && (!isParent || Boolean(companyId)) && (
              <button role="menuitem" onClick={() => { setOpen(false); setRuns(true); }}
                className="mt-1 flex w-full items-center gap-2 rounded-control px-3 py-2 text-sm text-ink-700 transition-colors hover:bg-white/10">
                <History className="h-4 w-4" /> Run Status
              </button>
            )}
            {others.map(w => (
              <button key={w.company_id} role="menuitem" onClick={() => { setOpen(false); void openCompany(w.company_id); }}
                className="mt-1 flex w-full items-center gap-2 rounded-control px-3 py-2 text-left text-sm text-ink-700 transition-colors hover:bg-white/10">
                Switch to {w.name}
              </button>
            ))}
            <button
              role="menuitem"
              onClick={() => { setOpen(false); signOut(); }}
              className="mt-1 flex w-full items-center gap-2 rounded-control px-3 py-2 text-sm text-ink-700 transition-colors hover:bg-white/10"
            >
              <LogOut className="h-4 w-4" /> Sign Out
            </button>
          </div>
        </>
      )}
      {logs && <Suspense fallback={null}><ActivityLog onClose={() => setLogs(false)} /></Suspense>}
      {runs && <Suspense fallback={null}><RunStatus onClose={() => setRuns(false)} /></Suspense>}
    </div>
  );
}

const PARENT_NAV = [
  { to: "/parent", label: "Overview" },
];

/** The parent company's top bar, the same whether its dashboard or one of the companies is on screen. */
export function ParentHeader() {
  const { companyId, openCompany } = useAuth();
  const navigate = useNavigate();
  // from inside a company, its pages have to be left first
  const go = async (to: string) => { await openCompany(""); navigate(to); };
  return (
    <header className="top-bar sticky top-0 z-20">
      <div className="mx-auto flex min-h-14 max-w-[1840px] flex-wrap items-center gap-x-4 px-4 sm:px-6 lg:px-8">
        <Brand />
        <nav aria-label="Parent" className="order-last flex w-full justify-start gap-1 pb-2 md:order-none md:w-auto md:flex-1 md:pb-0">
          {PARENT_NAV.map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === "/parent"} onClick={e => { if (companyId) { e.preventDefault(); void go(n.to); } }}
              className={({ isActive }) => clsx("rounded-full px-3.5 py-1.5 text-[13.5px] font-medium", focusRing, isActive ? "bg-gold-400/10 text-gold-200 ring-1 ring-inset ring-gold-400/30" : "text-white/75 hover:text-white")}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1 sm:gap-2 md:ml-0"><SupportBell /><SupportButton /><UserMenu /></div>
      </div>
    </header>
  );
}

export default function Layout({ children }: { children?: ReactNode }) {
  const { companyId, companyName, viewOnly, isParent, isAdmin, workspaces, actingAs, openUser, user } = useAuth();
  // the parent keeps its own top bar and company list; the open company lives in a container beside the list
  const framed = isParent && Boolean(companyId);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();
  // While anything scrolls, rows under the pointer stop reacting to hover (see index.css): scrolling moves rows under a still
  // mouse, and restyling dozens of them on every frame is what made long lists in pop-ups stutter.
  useEffect(() => {
    let t = 0;
    const root = document.documentElement;
    const on = () => { if (!root.classList.contains("is-scrolling")) root.classList.add("is-scrolling"); window.clearTimeout(t); t = window.setTimeout(() => root.classList.remove("is-scrolling"), 120); };
    document.addEventListener("scroll", on, { capture: true, passive: true });
    return () => { document.removeEventListener("scroll", on, true); window.clearTimeout(t); root.classList.remove("is-scrolling"); };
  }, []);
  // Every card sheen (and the daily card foil) runs on the same clock, so they glide together instead of each starting when it appeared.
  useEffect(() => {
    let t = 0;
    const sync = () => {
      for (const a of document.getAnimations()) {
        const n = (a as CSSAnimation).animationName;
        if ((n === "card-sheen" || n === "anim-foil") && a.startTime !== 0) a.startTime = 0;
      }
    };
    // Only react when a dark card is added (not to every text change, which would run constantly while numbers count up).
    const hasCard = (n: Node) => n instanceof Element && (n.matches(".card-dark, .anim-foil") || n.querySelector(".card-dark, .anim-foil") !== null);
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
      {framed ? <ParentHeader /> : (
        <>
          <header className="top-bar sticky top-0 z-20">
            {/* wide screens: three columns, so the links sit in the true centre whatever is beside them */}
            <div className="mx-auto flex h-14 max-w-[1500px] items-center gap-4 px-4 sm:px-6 lg:px-8 xl:grid xl:grid-cols-[1fr_auto_1fr]">
              <button className={clsx("-ml-1 rounded-control p-2 text-white/80 transition-colors hover:bg-white/10 hover:text-white active:bg-white/15 xl:hidden", focusRing)} onClick={() => setMobileOpen(true)} aria-label="Open menu">
                <Menu className="h-5 w-5" />
              </button>
              <div className="flex min-w-0 items-center gap-3">
                <Brand compact={Boolean(companyId) && isAdmin} />
                {viewOnly && <span className="whitespace-nowrap rounded-full bg-white/10 px-2 py-0.5 text-[12px] font-semibold text-white/70">View Only</span>}
              </div>
              <div className="hidden justify-center xl:flex">
                <TopNav />
              </div>
              <div className="ml-auto flex items-center justify-end gap-1 sm:gap-2 xl:ml-0">
                <FollowUpBell />
                <SupportButton />
                <UserMenu />
              </div>
            </div>
          </header>
          <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Menu" side="left" width="max-w-72">
            <MobileNav onNavigate={() => setMobileOpen(false)} />
          </Drawer>
        </>
      )}

      <main className="flex-1 px-4 py-4 sm:px-6 lg:px-8">
        {framed ? (
          <div className="mx-auto flex max-w-[1840px] flex-col gap-4 lg:flex-row">
            <Suspense fallback={<div className="lg:w-72 lg:shrink-0" />}><CompanyList /></Suspense>
            <section aria-label={`${companyName} dashboard`} className="flex min-w-0 flex-1 flex-col rounded-card border border-gold-400/40 bg-forest-950/15 shadow-pop lg:h-[calc(100dvh-7.6rem)]">
              <div className="relative z-10 flex items-center gap-3 rounded-t-card border-b border-gold-400/30 bg-forest-950 px-3 text-white">
                <span className="flex min-w-0 shrink items-center gap-2">
                  <CompanyLogo logo={workspaces.find(w => w.company_id === companyId)?.logo_url} name={companyName} className="h-8 w-8 rounded-lg text-xs" />
                  <span className="max-w-32 truncate text-[13px] font-semibold 2xl:max-w-52">{companyName}</span>
                  {viewOnly && <span className="rounded-full bg-white/10 px-2 py-0.5 text-[12px] font-semibold text-white/70">View Only</span>}
                </span>
                <div className="flex min-w-0 flex-1 overflow-x-auto"><div className="mx-auto"><TopNav /></div></div>
                <FollowUpBell />
              </div>
              {actingAs && (
                <div role="status" className="flex flex-wrap items-center gap-2 border-b border-gold-400/30 bg-gold-200 px-3 py-1.5 text-[13px] text-forest-950">
                  <span className="min-w-0 flex-1 truncate">You are in <b>{user?.name || actingAs.email}</b>'s panel. Changes are saved as theirs.</span>
                  <button type="button" onClick={() => void openUser("")} className={clsx("rounded-full bg-forest-950 px-3 py-1 text-xs font-semibold text-gold-200", focusRing)}>Back to Admin View</button>
                </div>
              )}
              <div key={pathname} className="anim-page min-h-0 flex-1 overflow-y-auto p-3">
                <Suspense fallback={<div className="min-h-[40vh]" role="status" aria-label="Loading" />}>{children ?? <Outlet />}</Suspense>
              </div>
            </section>
          </div>
        ) : (
          /* key: each page fades in when it opens */
          <div key={pathname} className="anim-page mx-auto max-w-[1500px]">
            <Suspense fallback={<div className="min-h-[40vh]" role="status" aria-label="Loading" />}>{children ?? <Outlet />}</Suspense>
          </div>
        )}
      </main>

      <footer className="border-t border-gold-400/25 bg-forest-950 px-4 py-2 sm:px-6 lg:px-8">
        <div className={clsx("mx-auto", framed ? "max-w-[1840px]" : "max-w-[1500px]")}><Attribution dark /></div>
      </footer>
    </div>
  );
}
