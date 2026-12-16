import { useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import clsx from "clsx";
import { ClipboardCheck, History, LayoutDashboard, LogOut, Menu, MessageCircle, Search, Settings, Tags, Users } from "lucide-react";
import { useAuth } from "../lib/auth";
import { Drawer } from "./ui";
import { WhatsAppLauncher } from "./whatsapp/Launcher";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/leads", label: "Qualified Leads", icon: Users },
  { to: "/lead-statuses", label: "Custom Lead Statuses", icon: Tags },
  { to: "/review", label: "Review Required", icon: ClipboardCheck },
  { to: "/configs", label: "Search Configuration", icon: Search },
  { to: "/executions", label: "Execution History", icon: History },
  { to: "/settings", label: "Automation Settings", icon: Settings },
  { to: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
];

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-4 py-5">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white">
        <Search className="h-5 w-5" />
      </div>
      <div className="leading-tight">
        <div className="text-sm font-semibold text-slate-900">Business Lead Finder</div>
        <div className="text-xs text-slate-500">Businesses without websites</div>
      </div>
    </div>
  );
}

function NavItems({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="space-y-1 px-3">
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          onClick={onNavigate}
          className={({ isActive }) => clsx(
            "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
            isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
          )}
        >
          <Icon className="h-4 w-4 shrink-0" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Attribution() {
  return (
    <p className="text-xs text-slate-500">
      Data ©{" "}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-700">OpenStreetMap contributors</a>
      {", "}
      <a href="https://overturemaps.org/" target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-700">Overture Maps Foundation</a>
      {" · "}Powered by{" "}
      <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-700">Geoapify</a>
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
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 hover:bg-slate-100"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {user.picture
          ? <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-8 w-8 rounded-full" />
          : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-sm font-semibold text-indigo-700">{initial}</span>}
        <span className="hidden max-w-40 truncate text-sm font-medium text-slate-700 sm:block">{user.name || user.email}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 z-40 mt-2 w-60 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
            <div className="border-b border-slate-100 px-3 py-2">
              <div className="truncate text-sm font-medium text-slate-800">{user.name}</div>
              <div className="truncate text-xs text-slate-500">{user.email}</div>
            </div>
            <button
              role="menuitem"
              onClick={() => { setOpen(false); signOut(); }}
              className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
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
  const location = useLocation();
  const current = NAV.find(n => (n.to === "/" ? location.pathname === "/" : location.pathname.startsWith(n.to)));

  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <Brand />
        <NavItems />
      </aside>

      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Menu" side="left" width="max-w-72">
        <NavItems onNavigate={() => setMobileOpen(false)} />
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <button className="rounded-md p-2 text-slate-600 hover:bg-slate-100 md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-base font-semibold text-slate-900">{current?.label ?? "Business Lead Finder"}</span>
          </div>
          <UserMenu />
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl">{children ?? <Outlet />}</div>
        </main>

        <footer className="border-t border-slate-200 bg-white px-4 py-3 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl"><Attribution /></div>
        </footer>
      </div>
      <WhatsAppLauncher />
    </div>
  );
}
