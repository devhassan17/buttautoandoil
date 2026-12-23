"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Barcode,
  Boxes,
  PackagePlus,
  Receipt,
  ShoppingCart,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import { fetchSales } from "@/lib/repository";
import { formatPKR } from "@/lib/money";
import { formatPKTDateTime, isSamePKTDay } from "@/lib/timezone";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/primitives";
import type { Sale } from "@/types/database";

export default function DashboardPage() {
  const { products, customers, settings, loading } = useApp();
  const [sales, setSales] = useState<Sale[]>([]);
  const [salesLoading, setSalesLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetchSales(200)
      .then((rows) => {
        if (active) setSales(rows);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setSalesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // All metrics computed directly from database records (never hardcoded!)
  const metrics = useMemo(() => {
    const todayCompleted = sales.filter(
      (s) => s.status === "completed" && isSamePKTDay(s.created_at)
    );
    const todayRevenue = todayCompleted.reduce((acc, s) => acc + s.total_paisa, 0);
    const todayCogs = todayCompleted.reduce((acc, s) => acc + s.cogs_paisa, 0);
    const todayGrossProfit = todayCompleted.reduce(
      (acc, s) => acc + (s.subtotal_paisa - s.discount_paisa - s.cogs_paisa),
      0
    );

    const activeProducts = products.filter((p) => p.is_active);
    const lowStock = activeProducts.filter((p) => p.stock_qty <= p.min_stock_threshold);
    const outOfStock = activeProducts.filter((p) => p.stock_qty <= 0);
    const inventoryValuationCost = activeProducts.reduce(
      (acc, p) => acc + Math.max(0, p.stock_qty) * p.avg_cost_paisa,
      0
    );
    const outstandingReceivables = customers.reduce(
      (acc, c) => acc + Math.max(0, c.balance_paisa),
      0
    );

    return {
      todayRevenue,
      todayCount: todayCompleted.length,
      todayCogs,
      todayGrossProfit,
      lowStock,
      outOfStock,
      inventoryValuationCost,
      outstandingReceivables,
      totalActiveSkus: activeProducts.length,
    };
  }, [sales, products, customers]);

  const sym = settings.currency_symbol;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-brand-navy">
          Welcome back — {settings.shop_name}
        </h1>
        <p className="text-sm text-muted-foreground">
          Tap a button below to start a sale, add a product, or print barcode stickers.
        </p>
      </div>

      {/* Big Easy Quick Actions */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Link
          href="/pos"
          className="flex flex-col items-center justify-center gap-2 rounded-xl bg-brand-amber p-5 text-center text-white shadow-sm transition hover:bg-brand-amber-dark"
        >
          <ShoppingCart className="h-7 w-7" />
          <span className="text-base font-bold">New Sale (POS)</span>
          <span className="text-[11px] text-amber-100">Scan &amp; print bill</span>
        </Link>
        <Link
          href="/products?new=1"
          className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-slate-200 bg-white p-5 text-center text-brand-navy shadow-sm transition hover:border-brand-amber"
        >
          <PackagePlus className="h-7 w-7 text-brand-amber-dark" />
          <span className="text-base font-bold">Add Product</span>
          <span className="text-[11px] text-muted-foreground">Auto SKU &amp; barcode</span>
        </Link>
        <Link
          href="/barcodes"
          className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-slate-200 bg-white p-5 text-center text-brand-navy shadow-sm transition hover:border-brand-amber"
        >
          <Barcode className="h-7 w-7 text-brand-navy" />
          <span className="text-base font-bold">Print Stickers</span>
          <span className="text-[11px] text-muted-foreground">Download A4 PDF</span>
        </Link>
        <Link
          href="/inventory?tab=receive"
          className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-slate-200 bg-white p-5 text-center text-brand-navy shadow-sm transition hover:border-brand-amber"
        >
          <Boxes className="h-7 w-7 text-emerald-700" />
          <span className="text-base font-bold">Add Stock</span>
          <span className="text-[11px] text-muted-foreground">Receive supplier bill</span>
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="border-l-4 border-l-brand-amber">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide">
              Today&apos;s Sales
              <Receipt className="h-4 w-4 text-brand-amber-dark" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums">
              {salesLoading ? "—" : formatPKR(metrics.todayRevenue, { symbol: sym })}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {metrics.todayCount} completed sale{metrics.todayCount === 1 ? "" : "s"} today (PKT)
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-emerald-600">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide">
              Gross Profit Estimate
              <TrendingUp className="h-4 w-4 text-emerald-700" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums text-emerald-700">
              {salesLoading ? "—" : formatPKR(metrics.todayGrossProfit, { symbol: sym })}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Net sales minus recorded weighted-avg COGS
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-brand-navy">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide">
              Inventory Value (At Cost)
              <Wallet className="h-4 w-4 text-brand-navy" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums">
              {loading ? "—" : formatPKR(metrics.inventoryValuationCost, { symbol: sym })}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Across {metrics.totalActiveSkus} active sellable products
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-amber-500">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide">
              Low Stock Alerts
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums">
              {loading ? "—" : metrics.lowStock.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {metrics.outOfStock.length} out of stock ·{" "}
            <Link href="/products?filter=low" className="font-semibold text-brand-amber-dark hover:underline">
              Review items
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Outstanding Balance Summary Banner */}
      <Card className="bg-brand-navy text-white">
        <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/10">
              <Users className="h-5 w-5 text-amber-400" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                Outstanding Customer Balances (Receivables)
              </p>
              <p className="text-2xl font-bold tabular-nums">
                {formatPKR(metrics.outstandingReceivables, { symbol: sym })}
              </p>
            </div>
          </div>
          <Button asChild variant="secondary" size="sm">
            <Link href="/customers">
              Open Credit Ledger
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Recent Transactions */}
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Recent Transactions</CardTitle>
              <CardDescription>Latest completed & refunded sales</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/reports">
                All history <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            {sales.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center px-4">
                <ShoppingCart className="h-8 w-8 text-slate-300 mb-2" />
                <p className="text-sm font-medium text-slate-700">No sales recorded yet</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Open the POS Checkout to scan your first oil bottle or filter.
                </p>
                <Button asChild variant="accent" size="sm" className="mt-4">
                  <Link href="/pos">Start First Sale</Link>
                </Button>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Receipt</TableHead>
                    <TableHead>Time (PKT)</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sales.slice(0, 8).map((sale) => (
                    <TableRow key={sale.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        {sale.receipt_number}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatPKTDateTime(sale.created_at)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">
                          {sale.payment_method}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={sale.status === "refunded" ? "destructive" : "success"} className="capitalize">
                          {sale.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatPKR(sale.total_paisa, { symbol: sym })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {/* Low Stock Watchlist */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Low Stock Items</CardTitle>
            <CardDescription>Products at or below threshold</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {metrics.lowStock.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted-foreground">
                All products are well stocked.
              </p>
            ) : (
              <ul className="divide-y">
                {metrics.lowStock.slice(0, 7).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-brand-navy">
                        {p.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {p.brand} · {p.size_spec} · Min {p.min_stock_threshold}
                      </p>
                    </div>
                    <Badge variant={p.stock_qty <= 0 ? "destructive" : "warning"}>
                      {p.stock_qty <= 0 ? "Out" : `${p.stock_qty} left`}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

