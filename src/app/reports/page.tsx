"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Download, Printer, RotateCcw, Trash2, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import {
  deleteSalesByIds,
  fetchPurchases,
  fetchSales,
  refundSale,
} from "@/lib/repository";
import { formatPKR, paisaToInputString } from "@/lib/money";
import { formatPKTDateTime, getPKTDateKey } from "@/lib/timezone";
import { downloadCsv, cn } from "@/lib/utils";
import {
  ThermalReceipt,
  printThermalReceipt,
} from "@/components/receipt/thermal-receipt";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/primitives";
import type { Purchase, Sale } from "@/types/database";

type PeriodFilter = "today" | "week" | "month" | "all";

export default function ReportsPage() {
  const { products, settings, refreshData } = useApp();
  const sym = settings.currency_symbol;

  const [period, setPeriod] = useState<PeriodFilter>("month");
  const [sales, setSales] = useState<Sale[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [refundTarget, setRefundTarget] = useState<Sale | null>(null);
  const [refundReason, setRefundReason] = useState("");
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteDialogIds, setDeleteDialogIds] = useState<string[] | null>(null);
  const [deleteMode, setDeleteMode] = useState<"restore_stock" | "clear_only">("restore_stock");
  const [deleting, setDeleting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [s, p] = await Promise.all([fetchSales(500), fetchPurchases()]);
      setSales(s);
      setPurchases(p);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    setSelectedIds([]);
  }, [period]);

  const filteredSales = useMemo(() => {
    const todayKey = getPKTDateKey();
    const nowMs = Date.now();
    return sales.filter((s) => {
      if (period === "all") return true;
      if (period === "today") return getPKTDateKey(s.created_at) === todayKey;
      const ageDays = (nowMs - new Date(s.created_at).getTime()) / (1000 * 60 * 60 * 24);
      if (period === "week") return ageDays <= 7;
      return ageDays <= 30;
    });
  }, [sales, period]);

  const completedSales = useMemo(
    () => filteredSales.filter((s) => s.status === "completed"),
    [filteredSales]
  );

  const summary = useMemo(() => {
    const revenue = completedSales.reduce((sum, s) => sum + s.total_paisa, 0);
    const netSalesExTax = completedSales.reduce(
      (sum, s) => sum + (s.subtotal_paisa - s.discount_paisa),
      0
    );
    const cogs = completedSales.reduce((sum, s) => sum + s.cogs_paisa, 0);
    const grossProfit = netSalesExTax - cogs;
    const marginPct = netSalesExTax > 0 ? (grossProfit / netSalesExTax) * 100 : 0;
    const discounts = completedSales.reduce((sum, s) => sum + s.discount_paisa, 0);
    const purchaseTotal = purchases.reduce((sum, p) => sum + p.total_cost_paisa, 0);

    const byMethod: Record<string, number> = { cash: 0, credit: 0, mixed: 0 };
    const byProduct = new Map<string, { name: string; qty: number; revenue: number; cogs: number }>();
    const byBrand = new Map<string, { qty: number; revenue: number }>();
    const byCategory = new Map<string, { qty: number; revenue: number }>();

    for (const sale of completedSales) {
      byMethod[sale.payment_method] = (byMethod[sale.payment_method] ?? 0) + sale.total_paisa;
      for (const item of sale.items ?? []) {
        const key = item.product_id;
        const curr = byProduct.get(key) ?? {
          name: `${item.product_name_snapshot} (${item.size_snapshot})`,
          qty: 0,
          revenue: 0,
          cogs: 0,
        };
        curr.qty += item.quantity;
        curr.revenue += item.line_total_paisa;
        curr.cogs += item.line_cogs_paisa;
        byProduct.set(key, curr);

        const brandKey = item.brand_snapshot || "Other";
        const bCurr = byBrand.get(brandKey) ?? { qty: 0, revenue: 0 };
        bCurr.qty += item.quantity;
        bCurr.revenue += item.line_total_paisa;
        byBrand.set(brandKey, bCurr);

        const catKey = item.category_snapshot || "Uncategorized";
        const cCurr = byCategory.get(catKey) ?? { qty: 0, revenue: 0 };
        cCurr.qty += item.quantity;
        cCurr.revenue += item.line_total_paisa;
        byCategory.set(catKey, cCurr);
      }
    }

    return {
      revenue,
      cogs,
      grossProfit,
      marginPct,
      discounts,
      purchaseTotal,
      byMethod,
      topProducts: Array.from(byProduct.values()).sort((a, b) => b.revenue - a.revenue),
      brands: Array.from(byBrand.entries()).sort((a, b) => b[1].revenue - a[1].revenue),
      categories: Array.from(byCategory.entries()).sort((a, b) => b[1].revenue - a[1].revenue),
    };
  }, [completedSales, purchases]);

  const allVisibleSelected =
    filteredSales.length > 0 && filteredSales.every((s) => selectedIds.includes(s.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredSales.map((s) => s.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConfirmDelete = async () => {
    if (!deleteDialogIds || deleteDialogIds.length === 0) return;
    setDeleting(true);
    try {
      const res = await deleteSalesByIds(deleteDialogIds, deleteMode);
      toast.success(
        `Deleted ${res.deleted_sales} order${res.deleted_sales === 1 ? "" : "s"}${
          deleteMode === "restore_stock" ? " and restored stock counts." : "."
        }`
      );
      setDeleteDialogIds(null);
      setSelectedIds((prev) => prev.filter((id) => !deleteDialogIds.includes(id)));
      await Promise.all([loadData(), refreshData()]);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to delete orders. Make sure migration 007 is run in Supabase."
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleRefund = async () => {
    if (!refundTarget) return;
    if (refundReason.trim().length < 3) {
      return toast.error("Enter a refund reason (at least 3 characters).");
    }
    try {
      await refundSale(refundTarget.id, refundReason.trim());
      toast.success(`Sale ${refundTarget.receipt_number} refunded and stock restored.`);
      setRefundTarget(null);
      setRefundReason("");
      await Promise.all([loadData(), refreshData()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refund failed.");
    }
  };

  const exportSalesCsv = () => {
    downloadCsv(
      `butt-auto-sales-${period}.csv`,
      ["receipt_number", "date_pkt", "status", "payment_method", "subtotal_pkr", "discount_pkr", "total_pkr", "cogs_pkr", "gross_profit_pkr"],
      filteredSales.map((s) => [
        s.receipt_number,
        formatPKTDateTime(s.created_at),
        s.status,
        s.payment_method,
        paisaToInputString(s.subtotal_paisa),
        paisaToInputString(s.discount_paisa),
        paisaToInputString(s.total_paisa),
        paisaToInputString(s.cogs_paisa),
        paisaToInputString(s.subtotal_paisa - s.discount_paisa - s.cogs_paisa),
      ])
    );
  };

  const exportLowStockCsv = () => {
    const low = products.filter((p) => p.is_active && p.stock_qty <= p.min_stock_threshold);
    downloadCsv(
      "butt-auto-low-stock.csv",
      ["name", "brand", "sku", "size_spec", "stock_qty", "min_stock_threshold"],
      low.map((p) => [p.name, p.brand, p.sku, p.size_spec, p.stock_qty, p.min_stock_threshold])
    );
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-brand-navy">
            Reports & Profit Analysis
          </h1>
          <p className="text-sm text-muted-foreground">
            Gross profit uses frozen weighted-average COGS recorded at the exact moment of each sale.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border bg-white p-1">
            {(
              [
                ["today", "Today"],
                ["week", "7 Days"],
                ["month", "30 Days"],
                ["all", "All"],
              ] as Array<[PeriodFilter, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setPeriod(val)}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-semibold transition",
                  period === val ? "bg-brand-navy text-white" : "text-slate-600 hover:bg-slate-100"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={exportSalesCsv}>
            <Download className="h-4 w-4" /> Sales CSV
          </Button>
          <Button variant="outline" size="sm" onClick={exportLowStockCsv}>
            <Download className="h-4 w-4" /> Low Stock CSV
          </Button>
        </div>
      </div>

      {/* Profit & Sales KPIs */}
      <div className="no-print grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase">Total Revenue</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {loading ? "—" : formatPKR(summary.revenue, { symbol: sym })}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {completedSales.length} completed sale{completedSales.length === 1 ? "" : "s"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase">Recorded COGS</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {loading ? "—" : formatPKR(summary.cogs, { symbol: sym })}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Weighted-average cost basis
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-emerald-600">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold uppercase">
              Gross Profit
              <TrendingUp className="h-4 w-4 text-emerald-700" />
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums text-emerald-700">
              {loading ? "—" : formatPKR(summary.grossProfit, { symbol: sym })}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Margin: <strong>{summary.marginPct.toFixed(1)}%</strong> (excludes unrecorded expenses)
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase">Purchases Total</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {loading ? "—" : formatPKR(summary.purchaseTotal, { symbol: sym })}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Across {purchases.length} supplier invoice{purchases.length === 1 ? "" : "s"}
          </CardContent>
        </Card>
      </div>

      {/* Breakdowns */}
      <div className="no-print grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Payment Method Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm tabular-nums">
            {["cash", "credit", "mixed"].map((method) => {
              const val = summary.byMethod[method] ?? 0;
              const pct = summary.revenue > 0 ? Math.round((val / summary.revenue) * 100) : 0;
              return (
                <div key={method} className="space-y-1">
                  <div className="flex justify-between">
                    <span className="capitalize font-medium">{method}</span>
                    <span className="font-semibold">{formatPKR(val, { symbol: sym })} ({pct}%)</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-brand-amber rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Sales by Brand</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm tabular-nums">
            {summary.brands.length === 0 ? (
              <p className="text-xs text-muted-foreground">No sales in selected period.</p>
            ) : (
              summary.brands.slice(0, 6).map(([brand, data]) => (
                <div key={brand} className="flex justify-between border-b last:border-0 pb-1.5">
                  <span className="font-medium">{brand} ({data.qty})</span>
                  <span className="font-semibold">{formatPKR(data.revenue, { symbol: sym })}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Sales by Category</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm tabular-nums">
            {summary.categories.length === 0 ? (
              <p className="text-xs text-muted-foreground">No sales in selected period.</p>
            ) : (
              summary.categories.slice(0, 6).map(([cat, data]) => (
                <div key={cat} className="flex justify-between border-b last:border-0 pb-1.5">
                  <span className="font-medium">{cat} ({data.qty})</span>
                  <span className="font-semibold">{formatPKR(data.revenue, { symbol: sym })}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Transaction & Refund History */}
      <Card className="no-print">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Transaction &amp; Refund History</CardTitle>
            <CardDescription>
              Check orders to delete one, several, or all — or reprint and refund any bill.
            </CardDescription>
          </div>
          {filteredSales.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedIds.length > 0 ? (
                <>
                  <Badge variant="warning" className="px-2.5 py-1 text-xs font-bold">
                    {selectedIds.length} selected
                  </Badge>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      setDeleteMode("restore_stock");
                      setDeleteDialogIds([...selectedIds]);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Selected ({selectedIds.length})
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedIds([])}
                  >
                    Clear
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:bg-red-50 hover:text-destructive"
                  onClick={() => {
                    setDeleteMode("restore_stock");
                    setDeleteDialogIds(filteredSales.map((s) => s.id));
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete All ({filteredSales.length})
                </Button>
              )}
            </div>
          )}
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="Select all orders"
                    className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-brand-amber"
                  />
                </TableHead>
                <TableHead>Receipt</TableHead>
                <TableHead>Date (PKT)</TableHead>
                <TableHead>Payment</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Profit</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredSales.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                    No transactions in this period.
                  </TableCell>
                </TableRow>
              ) : (
                filteredSales.map((s) => {
                  const profit = s.subtotal_paisa - s.discount_paisa - s.cogs_paisa;
                  const isChecked = selectedIds.includes(s.id);
                  return (
                    <TableRow key={s.id} className={isChecked ? "bg-amber-50/70" : undefined}>
                      <TableCell>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(s.id)}
                          aria-label={`Select order ${s.receipt_number}`}
                          className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-brand-amber"
                        />
                      </TableCell>
                      <TableCell className="font-mono text-xs font-semibold">
                        {s.receipt_number}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatPKTDateTime(s.created_at)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">
                          {s.payment_method}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={s.status === "refunded" ? "destructive" : "success"} className="capitalize">
                          {s.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatPKR(s.total_paisa, { symbol: sym })}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700">
                        {s.status === "refunded" ? "—" : formatPKR(profit, { symbol: sym })}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setReceiptSale(s)}
                            title="Reprint receipt"
                          >
                            <Printer className="h-4 w-4" />
                          </Button>
                          {s.status === "completed" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setRefundTarget(s);
                                setRefundReason("");
                              }}
                              className="text-amber-700"
                              title="Refund sale"
                            >
                              <RotateCcw className="h-4 w-4" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setDeleteMode("restore_stock");
                              setDeleteDialogIds([s.id]);
                            }}
                            className="text-destructive hover:bg-red-50"
                            title="Delete order"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Delete Selected / Single / All Orders Dialog */}
      <Dialog
        open={!!deleteDialogIds && deleteDialogIds.length > 0}
        onOpenChange={(o) => !o && setDeleteDialogIds(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">
              Delete {deleteDialogIds?.length ?? 0} Order
              {(deleteDialogIds?.length ?? 0) === 1 ? "" : "s"}?
            </DialogTitle>
            <DialogDescription>
              This permanently removes the selected order
              {(deleteDialogIds?.length ?? 0) === 1 ? "" : "s"}, receipt
              {(deleteDialogIds?.length ?? 0) === 1 ? "" : "s"}, and payment record
              {(deleteDialogIds?.length ?? 0) === 1 ? "" : "s"}. Products, customers, and suppliers stay untouched.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 text-sm">
            <label className="flex items-start gap-2 rounded-md border bg-slate-50 p-3 cursor-pointer">
              <input
                type="radio"
                name="delete-order-mode"
                checked={deleteMode === "restore_stock"}
                onChange={() => setDeleteMode("restore_stock")}
                className="mt-1"
              />
              <span>
                <strong>Restore stock back to products (Recommended)</strong>
                <span className="block text-xs text-muted-foreground">
                  Returns sold items to inventory and reverses credit balance on selected order(s).
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 rounded-md border bg-slate-50 p-3 cursor-pointer">
              <input
                type="radio"
                name="delete-order-mode"
                checked={deleteMode === "clear_only"}
                onChange={() => setDeleteMode("clear_only")}
                className="mt-1"
              />
              <span>
                <strong>Delete order(s) only, keep current stock</strong>
                <span className="block text-xs text-muted-foreground">
                  Removes the bill without changing current stock counts.
                </span>
              </span>
            </label>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogIds(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={handleConfirmDelete}
            >
              {deleting
                ? "Deleting..."
                : `Delete ${deleteDialogIds?.length ?? 0} Order${
                    (deleteDialogIds?.length ?? 0) === 1 ? "" : "s"
                  }`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Refund Modal */}
      <Dialog open={!!refundTarget} onOpenChange={(o) => !o && setRefundTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refund Sale — {refundTarget?.receipt_number}</DialogTitle>
            <DialogDescription>
              Restores all items back to inventory and reverses customer credit ledger entries. Historical records are retained permanently.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Mandatory Refund Reason</Label>
            <Input
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="e.g. Wrong viscosity grade purchased, unopened seal"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefundTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleRefund}>
              Confirm Refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reprint Receipt Preview */}
      <Dialog open={!!receiptSale} onOpenChange={(o) => !o && setReceiptSale(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reprint Receipt {receiptSale?.receipt_number}</DialogTitle>
          </DialogHeader>
          {receiptSale && (
            <div className="max-h-[55vh] overflow-y-auto rounded-lg border bg-white p-3">
              <ThermalReceipt sale={receiptSale} settings={settings} />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReceiptSale(null)}>
              Close
            </Button>
            <Button
              variant="accent"
              onClick={() => printThermalReceipt(settings.receipt_paper_width)}
            >
              <Printer className="h-4 w-4" /> Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {receiptSale && (
        <div className="hidden thermal-print-root">
          <ThermalReceipt sale={receiptSale} settings={settings} />
        </div>
      )}
    </div>
  );
}

