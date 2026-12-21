import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { ApiError } from "./lib/api";
import { AuthProvider, useAuth } from "./lib/auth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import Leads from "./pages/Leads";
import Review from "./pages/Review";
import Configs from "./pages/Configs";
import Executions from "./pages/Executions";
import SettingsPage from "./pages/Settings";
import SocialDiscoveryPage from "./pages/SocialDiscovery";
import WhatsAppPage from "./pages/WhatsApp";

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
  const { user } = useAuth();
  return user ? <>{children}</> : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Protected><Layout /></Protected>}>
              <Route index element={<Overview />} />
              <Route path="leads" element={<Leads />} />
              <Route path="review" element={<Review />} />
              <Route path="configs" element={<Configs />} />
              <Route path="executions" element={<Executions />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="social" element={<SocialDiscoveryPage />} />
              <Route path="whatsapp" element={<WhatsAppPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
      <Toaster
        position="top-right"
        closeButton
        toastOptions={{
          // Matches the design tokens (index.css): white surface, warm border, Inter.
          style: { fontFamily: "var(--font-sans)", borderRadius: "var(--radius-card)", border: "1px solid var(--color-ink-200)", boxShadow: "var(--shadow-pop)", color: "var(--color-ink-800)" },
        }}
      />
    </QueryClientProvider>
  );
}
