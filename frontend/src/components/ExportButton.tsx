import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { api } from "../lib/api";
import type { ListParams, Paged } from "../lib/types";
import { downloadText } from "../lib/format";
import { Button, showError } from "./ui";

const PAGE_SIZE = 100;   // the most one list request returns
const MAX_ROWS = 5000;   // the same limit as the Qualified Leads export

/** One CSV cell, written the way the Qualified Leads export writes it (Apps Script csvCell_). */
export function cell(column: string, value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  // Excel drops the leading 0 of a landline like "04842345678": write it as ="04842345678"
  if (column === "phone" && /^0\d+$/.test(s)) return `"=""${s}"""`;
  // Stop spreadsheet formula injection, but keep phone numbers readable
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+\d\s(),-]+$/.test(s))) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Downloads everything a list shows under its current filters and search, not just the page on screen. */
export default function ExportButton<T extends object>({ action, params, columns, name, disabled }: {
  action: "listWebsites" | "listReview";
  params: ListParams;
  columns: (keyof T & string)[];
  /** Start of the file name. */
  name: string;
  disabled?: boolean;
}) {
  const run = useMutation({
    mutationFn: async () => {
      const rows: T[] = [];
      for (let page = 1; rows.length < MAX_ROWS; page++) {
        const r = await api<Paged<T>>(action, { ...params, page, pageSize: PAGE_SIZE });
        rows.push(...r.items);
        if (!r.items.length || rows.length >= r.total) break;
      }
      return rows.slice(0, MAX_ROWS);
    },
    onSuccess: (rows) => {
      const lines = [columns.join(","), ...rows.map((r) => columns.map((c) => cell(c, r[c])).join(","))];
      // The BOM makes Excel read Malayalam and Hindi text correctly
      downloadText(`${name}-${new Date().toLocaleDateString("en-CA")}.csv`, "﻿" + lines.join("\r\n"));
      toast.success(`Exported ${rows.length} business${rows.length === 1 ? "" : "es"}.`);
    },
    onError: showError,
  });

  return (
    <Button size="sm" icon={<Download className="h-4 w-4" />} loading={run.isPending} disabled={disabled} onClick={() => run.mutate()}>
      Export CSV
    </Button>
  );
}
