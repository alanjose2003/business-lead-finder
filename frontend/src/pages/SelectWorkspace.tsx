import CompanyLogo from "../components/CompanyLogo";
import { Navigate } from "react-router-dom";
import { Building2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { Button, Card } from "../components/ui";

/** Shown only to an account that belongs to more than one company. */
export default function SelectWorkspace() {
  const { workspaces, openCompany, signOut, companyId, home } = useAuth();
  const open = workspaces.filter(w => w.status === "ACTIVE");
  if (companyId || !open.length) return <Navigate to={home === "/select" ? "/login" : home} replace />;
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <Card title="Choose a Company" className="w-full max-w-md">
        <div className="space-y-2">
          {open.map(w => (
            <button key={w.company_id} onClick={() => void openCompany(w.company_id)} className="flex w-full items-center gap-3 rounded-control border border-white/12 px-3 py-2.5 text-left hover:border-gold-400/60 hover:bg-white/10">
              {w.logo_url ? <CompanyLogo logo={w.logo_url} name={w.name} className="h-10 w-10 rounded-lg" /> : <Building2 className="h-6 w-6 text-gold-300" />}
              <span className="min-w-0 flex-1 truncate font-medium">{w.name}</span>
              <span className="text-xs text-ink-500">{w.role === "ADMIN" ? "Administrator" : "User"}</span>
            </button>
          ))}
          <Button variant="ghost" onClick={signOut} className="w-full">Sign Out</Button>
        </div>
      </Card>
    </div>
  );
}
