"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Boxes, ClipboardList, Plus, Trash2, Truck } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import {
  fetchPurchases,
  fetchStockMovements,
  receivePurchase,
} from "@/lib/repository";
import {
  calculateWeightedAverageCost,
  formatPKR,
  paisaToInputString,
  pkrToPaisa,
} from "@/lib/money";
import { formatPKTDateTime, getPKTDateKey } from "@/lib/timezone";
import { generateIdempotencyKey, cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/primitives";
import type { Purchase, StockMovement } from "@/types/database";

interface DraftPurchaseLine {
  key: string;
  product_id: string;
  quantity: number;
  unit_cost_pkr: string;
}

function InventoryContent() {
  const searchParams = useSearchParams();
  const { products, suppliers, settings, profile, refreshData } = useApp();
  const isOwner = (profile?.role ?? "cashier") === "owner";
  const sym = settings.currency_symbol;

  const [tab, setTab] = useState<"receive" | "movements" | "history">(
    searchParams.get("tab") === "receive" ? "receive" : "movements"
  );
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(getPKTDateKey());
  const [paidPkr, setPaidPkr] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftPurchaseLine[]>([]);
  const [purchaseKey, setPurchaseKey] = useState(() => generateIdempotencyKey("pur"));
  const [submitting, setSubmitting] = useState(false);

  const loadHistory = async () => {
    try {
      const [m, p] = await Promise.all([fetchStockMovements(200), fetchPurchases()]);
      setMovements(m);
      setPurchases(p);
    } catch {
      // handled silently
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    if (!supplierId && suppliers[0]) setSupplierId(suppliers[0].id);
  }, [suppliers, supplierId]);

  const activeProducts = useMemo(() => products.filter((p) => p.is_active), [products]);

  const addLine = () => {
    const firstProd = activeProducts[0];
    setLines((prev) => [
      ...prev,
      {
        key: generateIdempotencyKey("line"),
        product_id: firstProd?.id ?? "",
        quantity: 1,
        unit_cost_pkr: firstProd ? paisaToInputString(firstProd.purchase_cost_paisa) : "0",
      },
    ]);
  };

  const totalCostPaisa = useMemo(
    () =>
      lines.reduce(
        (sum, l) => sum + Math.max(0, Math.trunc(l.quantity)) * Math.max(0, pkrToPaisa(l.unit_cost_pkr)),
        0
      ),
    [lines]
  );

  const paidPaisa = Math.max(0, pkrToPaisa(paidPkr || "0"));
  const payableDuePaisa = Math.max(0, totalCostPaisa - paidPaisa);

  const handleReceiveStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId) return toast.error("Select a supplier.");
    if (!invoiceNumber.trim()) return toast.error("Enter the supplier invoice number.");
    if (lines.length === 0) return toast.error("Add at least one product line.");
    if (paidPaisa > totalCostPaisa) return toast.error("Paid amount cannot exceed invoice total.");

    setSubmitting(true);
    try {
      await receivePurchase({
        idempotency_key: purchaseKey,
        supplier_id: supplierId,
        invoice_number: invoiceNumber.trim(),
        purchase_date: purchaseDate,
        paid_paisa: paidPaisa,
        notes: notes.trim() || null,
        items: lines.map((l) => ({
          product_id: l.product_id,
          quantity: Math.max(1, Math.trunc(l.quantity)),
          unit_cost_paisa: Math.max(0, pkrToPaisa(l.unit_cost_pkr)),
        })),
      });
      toast.success("Stock received! Inventory and weighted-average costs updated.");
      setInvoiceNumber("");
      setPaidPkr("");
      setNotes("");
      setLines([]);
      setPurchaseKey(generateIdempotencyKey("pur"));
      await Promise.all([refreshData(), loadHistory()]);
      setTab("history");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to receive stock.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOwner) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <h2 className="text-lg font-semibold text-brand-navy">Owner Access Required</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Only the Owner/Admin can receive supplier stock or view purchase costs.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-brand-navy">
            Inventory & Purchasing
          </h1>
          <p className="text-sm text-muted-foreground">
            Receive supplier invoices with automatic weighted-average costing & immutable stock ledger.
          </p>
        </div>

        <div className="flex rounded-lg border bg-white p-1">
          {[
            { id: "receive", label: "Receive Stock", icon: Truck },
            { id: "movements", label: "Stock Ledger", icon: ClipboardList },
            { id: "history", label: "Purchases", icon: Boxes },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition",
                  tab === item.id
                    ? "bg-brand-navy text-white"
                    : "text-slate-600 hover:bg-slate-100"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {tab === "receive" && (
        <Card>
          <CardHeader>
            <CardTitle>Receive Stock from Supplier</CardTitle>
            <CardDescription>
              Updates stock on hand, recalculates weighted-average unit cost, and appends immutable ledger entries.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleReceiveStock} className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Supplier *</Label>
                  <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Supplier Invoice # *</Label>
                  <Input
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="INV-2026-0412"
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Purchase Date *</Label>
                  <Input
                    type="date"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label>Received Items</Label>
                  <Button type="button" variant="outline" size="sm" onClick={addLine}>
                    <Plus className="h-4 w-4" />
                    Add Product Line
                  </Button>
                </div>

                {lines.length === 0 ? (
                  <div className="rounded-lg border-2 border-dashed p-6 text-center text-sm text-muted-foreground">
                    Click &ldquo;Add Product Line&rdquo; to enter received oils, filters, or fluids.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {lines.map((line) => {
                      const prod = activeProducts.find((p) => p.id === line.product_id);
                      const newAvg = prod
                        ? calculateWeightedAverageCost(
                            prod.stock_qty,
                            prod.avg_cost_paisa,
                            line.quantity,
                            pkrToPaisa(line.unit_cost_pkr)
                          )
                        : 0;
                      return (
                        <div
                          key={line.key}
                          className="grid grid-cols-1 gap-2 rounded-lg border bg-slate-50 p-3 md:grid-cols-12 md:items-end"
                        >
                          <div className="md:col-span-5 space-y-1">
                            <Label className="text-[10px]">Product</Label>
                            <Select
                              value={line.product_id}
                              onChange={(e) => {
                                const nextProd = activeProducts.find((p) => p.id === e.target.value);
                                setLines((prev) =>
                                  prev.map((x) =>
                                    x.key === line.key
                                      ? {
                                          ...x,
                                          product_id: e.target.value,
                                          unit_cost_pkr: nextProd
                                            ? paisaToInputString(nextProd.purchase_cost_paisa)
                                            : x.unit_cost_pkr,
                                        }
                                      : x
                                  )
                                );
                              }}
                            >
                              {activeProducts.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.size_spec}) — Stock: {p.stock_qty}
                                </option>
                              ))}
                            </Select>
                          </div>

                          <div className="md:col-span-2 space-y-1">
                            <Label className="text-[10px]">Qty</Label>
                            <Input
                              type="number"
                              min={1}
                              value={line.quantity}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x) =>
                                    x.key === line.key ? { ...x, quantity: Number(e.target.value) } : x
                                  )
                                )
                              }
                            />
                          </div>

                          <div className="md:col-span-2 space-y-1">
                            <Label className="text-[10px]">Unit Cost ({sym})</Label>
                            <Input
                              type="number"
                              step="0.01"
                              min={0}
                              value={line.unit_cost_pkr}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x) =>
                                    x.key === line.key ? { ...x, unit_cost_pkr: e.target.value } : x
                                  )
                                )
                              }
                            />
                          </div>

                          <div className="md:col-span-2 text-right">
                            <p className="text-[10px] text-muted-foreground">New Avg Cost</p>
                            <p className="text-xs font-bold tabular-nums text-brand-navy">
                              {formatPKR(newAvg, { symbol: sym })}
                            </p>
                          </div>

                          <div className="md:col-span-1 flex justify-end">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => setLines((prev) => prev.filter((x) => x.key !== line.key))}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 rounded-lg border bg-slate-50 p-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Amount Paid Now ({sym})</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="0"
                    value={paidPkr}
                    onChange={(e) => setPaidPkr(e.target.value)}
                  />
                  <button
                    type="button"
                    className="text-[11px] font-semibold text-brand-amber-dark hover:underline"
                    onClick={() => setPaidPkr(paisaToInputString(totalCostPaisa))}
                  >
                    Mark Fully Paid
                  </button>
                </div>

                <div className="space-y-1.5">
                  <Label>Notes (Optional)</Label>
                  <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery remarks..." />
                </div>

                <div className="space-y-1 text-right tabular-nums">
                  <p className="text-xs text-muted-foreground">Invoice Total</p>
                  <p className="text-2xl font-bold text-brand-navy">
                    {formatPKR(totalCostPaisa, { symbol: sym })}
                  </p>
                  {payableDuePaisa > 0 && (
                    <p className="text-xs font-semibold text-amber-700">
                      Payable Balance: {formatPKR(payableDuePaisa, { symbol: sym })}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" variant="accent" size="lg" disabled={submitting}>
                  {submitting ? "Saving Receipt..." : "Confirm & Receive Stock"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {tab === "movements" && (
        <Card>
          <CardHeader>
            <CardTitle>Immutable Stock Movement Ledger</CardTitle>
            <CardDescription>
              Every sale, purchase receipt, refund, and manual adjustment is permanently recorded.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time (PKT)</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Delta</TableHead>
                  <TableHead className="text-right">Before → After</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {movements.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                      No stock movements recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  movements.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatPKTDateTime(m.created_at)}
                      </TableCell>
                      <TableCell className="font-medium text-brand-navy">
                        {m.product_name ?? m.product_id}
                        {m.size_spec && (
                          <span className="ml-1 text-xs text-muted-foreground">({m.size_spec})</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize text-[10px]">
                          {m.movement_type.replace(/_/g, " ")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-bold tabular-nums">
                        <span className={m.quantity_delta > 0 ? "text-emerald-700" : "text-red-700"}>
                          {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {m.stock_before} → <strong>{m.stock_after}</strong>
                      </TableCell>
                      <TableCell className="text-xs text-slate-600">{m.reason}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {tab === "history" && (
        <Card>
          <CardHeader>
            <CardTitle>Purchase Receipts History</CardTitle>
            <CardDescription>Confirmed supplier invoices and payables</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Invoice #</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead className="text-right">Total Cost</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Payable Due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {purchases.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                      No purchases recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  purchases.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="text-xs">{p.purchase_date}</TableCell>
                      <TableCell className="font-mono text-xs font-semibold">
                        {p.invoice_number}
                      </TableCell>
                      <TableCell>{p.supplier_name ?? p.supplier_id}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatPKR(p.total_cost_paisa, { symbol: sym })}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700">
                        {formatPKR(p.paid_paisa, { symbol: sym })}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {p.payable_due_paisa > 0 ? (
                          <Badge variant="warning">
                            {formatPKR(p.payable_due_paisa, { symbol: sym })}
                          </Badge>
                        ) : (
                          <Badge variant="success">Settled</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading inventory...</div>}>
      <InventoryContent />
    </Suspense>
  );
}

