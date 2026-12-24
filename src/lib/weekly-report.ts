import { paisaToInputString } from "./money";
import { formatPKTDateTime, getPKTDateKey } from "./timezone";
import { downloadCsv } from "./utils";
import type { Sale } from "@/types/database";

const AUTO_ENABLED_KEY = "bao_weekly_auto_download_enabled";
const LAST_DOWNLOAD_KEY = "bao_weekly_last_download_at";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function isWeeklyAutoDownloadEnabled(): boolean {
  if (typeof window === "undefined") return true;
  const val = window.localStorage.getItem(AUTO_ENABLED_KEY);
  return val !== "false"; // Enabled by default
}

export function setWeeklyAutoDownloadEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(AUTO_ENABLED_KEY, enabled ? "true" : "false");
}

export function getLastWeeklyDownloadAt(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(LAST_DOWNLOAD_KEY);
}

export function markWeeklyReportDownloaded(): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LAST_DOWNLOAD_KEY, new Date().toISOString());
}

export function isWeeklyReportDue(): boolean {
  if (!isWeeklyAutoDownloadEnabled()) return false;
  const last = getLastWeeklyDownloadAt();
  if (!last) return true;
  const elapsed = Date.now() - new Date(last).getTime();
  return !Number.isFinite(elapsed) || elapsed >= SEVEN_DAYS_MS;
}

/**
 * Generates and downloads a weekly (last 7 days) CSV report straight into the browser Downloads folder.
 * Returns the number of sales included.
 */
export function downloadWeeklySalesReportCsv(
  sales: Sale[],
  options: { onlyIfHasSales?: boolean; markTimestamp?: boolean } = {}
): number {
  const { onlyIfHasSales = false, markTimestamp = true } = options;
  const cutoff = Date.now() - SEVEN_DAYS_MS;
  const weeklySales = sales.filter((s) => new Date(s.created_at).getTime() >= cutoff);

  if (onlyIfHasSales && weeklySales.length === 0) {
    return 0;
  }

  const completed = weeklySales.filter((s) => s.status === "completed");
  const totalRevenue = completed.reduce((acc, s) => acc + s.total_paisa, 0);
  const totalDiscount = completed.reduce((acc, s) => acc + s.discount_paisa, 0);
  const totalCogs = completed.reduce((acc, s) => acc + s.cogs_paisa, 0);
  const totalProfit = completed.reduce(
    (acc, s) => acc + (s.subtotal_paisa - s.discount_paisa - s.cogs_paisa),
    0
  );

  const dateTag = getPKTDateKey();
  const rows: Array<Array<unknown>> = weeklySales.map((s) => [
    s.receipt_number,
    formatPKTDateTime(s.created_at),
    s.status,
    s.payment_method,
    s.customer_name_snapshot ?? "Walk-in",
    paisaToInputString(s.subtotal_paisa),
    paisaToInputString(s.discount_paisa),
    paisaToInputString(s.total_paisa),
    paisaToInputString(s.cogs_paisa),
    paisaToInputString(s.subtotal_paisa - s.discount_paisa - s.cogs_paisa),
  ]);

  rows.push([]);
  rows.push([
    "WEEKLY SUMMARY",
    `${completed.length} completed orders`,
    "",
    "",
    "",
    "",
    paisaToInputString(totalDiscount),
    paisaToInputString(totalRevenue),
    paisaToInputString(totalCogs),
    paisaToInputString(totalProfit),
  ]);

  downloadCsv(
    `butt-auto-oil-weekly-report-${dateTag}.csv`,
    [
      "Receipt #",
      "Date (PKT)",
      "Status",
      "Payment Method",
      "Customer",
      "Subtotal (PKR)",
      "Discount (PKR)",
      "Total (PKR)",
      "COGS (PKR)",
      "Gross Profit (PKR)",
    ],
    rows
  );

  if (markTimestamp) {
    markWeeklyReportDownloaded();
  }
  return weeklySales.length;
}

