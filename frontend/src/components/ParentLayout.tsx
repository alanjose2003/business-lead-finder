import { useState } from "react";
import { Outlet, useOutletContext } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../lib/auth";
import { useDebounced } from "../lib/hooks";
import { monthRange, panelQuery, validRange, type PanelData, type Period } from "../lib/panel";
import { useParentOverview, type ParentOverviewData } from "../lib/parent";
import { Attribution, ParentHeader } from "./Layout";
import CompanyList from "./CompanyList";
import { Card, ErrorState, Skeleton } from "./ui";

export type ParentPanel = {
  overview: ParentOverviewData; data?: PanelData; error: unknown; retry: () => void;
  /** the figures shown still belong to the period chosen before */ updating: boolean;
  period: Period; setPeriod: (p: Period) => void;
  custom: { start: string; end: string }; setCustom: (c: { start: string; end: string }) => void; valid: boolean;
};
export const useParentPanel = () => useOutletContext<ParentPanel>();

/** The parent company's frame. The company list and the page beside it appear together. No WhatsApp or follow-up bell: those belong to a company. */
export default function ParentLayout() {
  const client = useQueryClient();
  const { companyId } = useAuth();
  const [period, setPeriod] = useState<Period>("this");
  const [custom, setCustom] = useState(() => { const { start, end } = monthRange("this"); return { start, end }; });
  const typed = useDebounced(custom, 500);   // a date being typed is not asked for digit by digit
  const range = period === "custom" ? { ...typed, due: typed.end } : monthRange(period);
  const valid = period !== "custom" || validRange({ ...custom, due: custom.end });
  const q = useQuery({ ...panelQuery(client, range), enabled: !companyId && validRange(range) });   // leaving for a company must not ask again
  const overview = useParentOverview().data;
  const retry = () => void q.refetch();

  const ready = overview && (q.data || q.error);
  const panel: ParentPanel | undefined = overview && {
    overview, data: q.data, error: q.data ? null : q.error, retry, updating: q.isPlaceholderData || !valid, period, setPeriod, custom, setCustom, valid,
  };
  return (
    <div className="flex min-h-full flex-col">
      <ParentHeader />
      <main className="flex-1 px-4 py-4 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-[1840px] flex-col gap-4 lg:flex-row">
          {ready ? <><CompanyList /><div className="anim-page min-w-0 flex-1"><Outlet context={panel} /></div></>
            : q.error ? <div className="flex-1"><ErrorState error={q.error} onRetry={retry} /></div>
            : <Loading />}
        </div>
      </main>
      <footer className="border-t border-gold-400/25 bg-forest-950 px-4 py-2 sm:px-6 lg:px-8"><div className="mx-auto max-w-[1840px]"><Attribution dark /></div></footer>
    </div>
  );
}

/** The page's outline, so nothing moves when the figures arrive. */
function Loading() {
  const cards = (n: number, height: string) => Array.from({ length: n }, (_, i) => <Card key={i} compact className={height}><Skeleton className="h-3 w-2/5" /><Skeleton className="mt-3 h-6 w-1/4" /></Card>);
  return (
    <>
      <span role="status" className="sr-only">Loading the dashboard…</span>
      <Card title="Companies" compact className="lg:h-[calc(100dvh-7.6rem)] lg:w-72 lg:shrink-0">
        <div className="space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-14" />)}</div>
      </Card>
      <div className="flex min-w-0 flex-1 flex-col gap-3 lg:h-[calc(100dvh-7.6rem)]">
        <div className="grid shrink-0 grid-cols-2 gap-3 md:grid-cols-[1fr_1fr_1.5fr_1fr]">{cards(4, "h-24")}</div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 rounded-card border border-gold-400/50 bg-forest-950/35 p-3">
          <div className="grid shrink-0 grid-cols-3 gap-3">{cards(3, "h-20")}</div>
          <Card compact className="min-h-40 flex-1 [&>div]:h-full"><Skeleton className="h-full min-h-32" /></Card>
        </div>
      </div>
    </>
  );
}
