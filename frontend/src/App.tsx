import { useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import { Loader2 } from "lucide-react";
import { ApiError } from "./lib/api";
import { AuthProvider, useAuth } from "./lib/auth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import Leads from "./pages/Leads";
import Review from "./pages/Review";
import Configs from "./pages/Configs";
import Executions from "./pages/Executions";
import BrowserPage from "./pages/Browser";
import SettingsPage from "./pages/Settings";
import UsersPage from "./pages/Users";
import { homePath, type Permission } from "./lib/roles";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Do not retry sign-in or permission problems; retry network blips once.
      retry: (count, err) =>
        !(err instanceof ApiError && ["UNAUTHENTICATED", "FORBIDDEN", "NOT_CONFIGURED", "INVALID_INPUT", "NOT_FOUND"].includes(err.code)) && count < 1,
    },
  },
});

function Protected({ children }: { children: ReactNode }) {
  const { user, restoring } = useAuth();
  // After a refresh the role and permissions are asked from the server again before anything is shown.
  if (restoring) {
    return (
      <div className="flex min-h-full items-center justify-center" role="status">
        <div className="flex items-center gap-3 rounded-full border border-gold-400/40 bg-forest-950/90 px-5 py-3 text-sm font-medium text-gold-200 shadow-[0_18px_40px_-14px_rgba(4,25,29,0.8)]">
          <Loader2 className="h-4 w-4 animate-spin text-gold-400" /> Restoring your session…
        </div>
      </div>
    );
  }
  return user ? <>{children}</> : <Navigate to="/login" replace />;
}

/** Sends a person away from a page their account may not open (the server refuses the data as well). */
function Require({ any, children }: { any: Permission | Permission[]; children: ReactNode }) {
  const { can } = useAuth();
  const list = Array.isArray(any) ? any : [any];
  const allowed = list.some(can);
  useEffect(() => { if (!allowed) toast.error("You do not have access to that page."); }, [allowed]);
  if (allowed) return <>{children}</>;
  return <Navigate to={homePath(can)} replace />; // always a page this account may open
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Protected><Layout /></Protected>}>
              <Route index element={<Require any="VIEW_OVERVIEW"><Overview /></Require>} />
              <Route path="leads" element={<Require any="VIEW_LEADS"><Leads /></Require>} />
              <Route path="review" element={<Require any="VIEW_LEADS"><Review /></Require>} />
              <Route path="configs" element={<Require any={["SEARCH_LEADS", "MANAGE_SEARCH_CONFIG"]}><Configs /></Require>} />
              <Route path="executions" element={<Require any="VIEW_EXECUTION_HISTORY"><Executions /></Require>} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="browser" element={<BrowserPage />} />
              <Route path="users" element={<Require any="MANAGE_USERS"><UsersPage /></Require>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
      <Toaster
        position="top-right"
        closeButton
        style={{
          "--normal-bg": "#072a30", "--normal-text": "#fbf7ec", "--normal-border": "rgba(216,189,130,0.5)",
          "--success-bg": "#072a30", "--success-text": "#8fd5b0", "--success-border": "rgba(82,163,123,0.6)",
          "--error-bg": "#2a1014", "--error-text": "#f2b3b9", "--error-border": "rgba(228,149,157,0.55)",
          "--warning-bg": "#2a2008", "--warning-text": "#f0cf8a", "--warning-border": "rgba(219,160,67,0.55)",
          "--info-bg": "#072a30", "--info-text": "#bcd6ea", "--info-border": "rgba(120,160,200,0.5)",
        } as React.CSSProperties}
        toastOptions={{
          // Matches the design tokens (index.css): deep forest surface, gold edge, Inter.
          style: { fontFamily: "var(--font-sans)", borderRadius: "var(--radius-card)", boxShadow: "0 18px 40px -14px rgba(4,25,29,0.7)" },
        }}
      />
    </QueryClientProvider>
  );
}
