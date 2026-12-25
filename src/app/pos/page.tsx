"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Barcode,
  CheckCircle2,
  CreditCard,
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import { completeSale, fetchSales } from "@/lib/repository";
import {
  calculateCartTotals,
  formatPKR,
  paisaToInputString,
  pkrToPaisa,
} from "@/lib/money";
import { generateIdempotencyKey, getDeviceId, cn } from "@/lib/utils";
import { formatPKTDateTime } from "@/lib/timezone";
import {
  ThermalReceipt,
  printThermalReceipt,
} from "@/components/receipt/thermal-receipt";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select } from "@/components/ui/primitives";
import type {
  CartItem,
  OfflineSalePayload,
  PaymentMethod,
  Product,
  Sale,
} from "@/types/database";

const QUICK_CASH_NOTES_PKR = [100, 500, 1000, 5000];

/**
 * Computes smart rounded Pakistani Rupee quick-tap cash amounts
 * (e.g. for Rs. 24,000 -> [25000, 30000]; for Rs. 1,850 -> [2000, 5000]).
 */
function getSmartCashSuggestions(totalPaisa: number): number[] {
  const totalPkr = Math.ceil(totalPaisa / 100);
  if (totalPkr <= 0) return [];
  const candidates = new Set<number>();
  const steps = [500, 1000, 2000, 5000, 10000];
  for (const step of steps) {
    const rounded = Math.ceil(totalPkr / step) * step;
    if (rounded > totalPkr) candidates.add(rounded);
    if (candidates.size >= 3) break;
  }
  return Array.from(candidates).sort((a, b) => a - b).slice(0, 3);
}

export default function PosCheckoutPage() {
  const {
    products,
    customers,
    settings,
    connectionState,
    refreshData,
    queueSaleOffline,
  } = useApp();

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);
  const scanBufferRef = useRef("");
  const scanTimesRef = useRef<number[]>([]);
  const scanIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cashSnapshotRef = useRef<string | null>(null);
  // Refs keep the global HID listener mounted ONCE so Windows 10 Chrome never drops keystrokes mid-scan
  const scannerCtxRef = useRef<{
    activeProducts: Product[];
    amountReceivedPkr: string;
    historyOpen: boolean;
    receiptSale: Sale | null;
    processScannedCode: (code: string, allowFuzzy?: boolean) => boolean;
    focusBarcodeInput: () => void;
  }>({
    activeProducts: [],
    amountReceivedPkr: "",
    historyOpen: false,
    receiptSale: null,
    processScannedCode: () => false,
    focusBarcodeInput: () => {},
  });

  const [scanInput, setScanInput] = useState("");
  const [scanError, setScanError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [orderDiscountPkr, setOrderDiscountPkr] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [customerId, setCustomerId] = useState<string>("");
  const [amountReceivedPkr, setAmountReceivedPkr] = useState("");
  const [saleNotes, setSaleNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Stable idempotency key for the active cart attempt — prevents double sales on repeated clicks
  const [checkoutKey, setCheckoutKey] = useState(() => generateIdempotencyKey("sale"));

  // Receipt preview & reprint history
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [receiptWidth, setReceiptWidth] = useState<58 | 80>(settings.receipt_paper_width);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [recentSales, setRecentSales] = useState<Sale[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("all");

  const sym = settings.currency_symbol;

  useEffect(() => {
    setReceiptWidth(settings.receipt_paper_width);
  }, [settings.receipt_paper_width]);

  // Autofocus barcode input when POS opens
  const focusBarcodeInput = useCallback(() => {
    requestAnimationFrame(() => {
      barcodeInputRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    focusBarcodeInput();
  }, [focusBarcodeInput]);

  const activeProducts = useMemo(
    () => products.filter((p) => p.is_active),
    [products]
  );

  const uniqueCategories = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of activeProducts) {
      if (p.category_id && p.category_name) {
        map.set(p.category_id, p.category_name);
      }
    }
    return Array.from(map.entries());
  }, [activeProducts]);

  // Filtered quick-pick catalog grid
  const searchResults = useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (categoryFilter !== "all" && p.category_id !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.internal_barcode.toLowerCase().includes(q) ||
        (p.manufacturer_barcode?.toLowerCase().includes(q) ?? false) ||
        p.size_spec.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, scanInput, categoryFilter]);

  const addProductToCart = useCallback(
    (product: Product) => {
      setScanError(null);
      setCart((prev) => {
        const idx = prev.findIndex((item) => item.product.id === product.id);
        const currentQty = idx >= 0 ? prev[idx]!.quantity : 0;
        const nextQty = currentQty + 1;

        if (!settings.allow_negative_stock && nextQty > product.stock_qty) {
          toast.error(
            `Only ${product.stock_qty} in stock for "${product.name} (${product.size_spec})".`
          );
          return prev;
        }

        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx]!, quantity: nextQty };
          return updated;
        }
        return [...prev, { product, quantity: 1, line_discount_paisa: 0 }];
      });
      setSelectedProductId(product.id);
    },
    [settings.allow_negative_stock]
  );

  // Shared lookup helper used by both the barcode input AND the global HID scanner listener
  const processScannedCode = useCallback(
    (rawCode: string, allowSingleFuzzy = false): boolean => {
      const raw = rawCode.trim();
      if (!raw) return false;
      const lower = raw.toLowerCase();

      const exactMatch =
        activeProducts.find((p) => p.internal_barcode.toLowerCase() === lower) ??
        activeProducts.find((p) => p.manufacturer_barcode?.toLowerCase() === lower) ??
        activeProducts.find((p) => p.sku.toLowerCase() === lower);

      if (exactMatch) {
        addProductToCart(exactMatch);
        setScanInput("");
        setScanError(null);
        return true;
      }

      if (allowSingleFuzzy) {
        const looksLikeBarcode = /^[A-Z0-9-]{5,}$/i.test(raw) && !raw.includes(" ");
        if (!looksLikeBarcode && searchResults.length === 1 && searchResults[0]) {
          addProductToCart(searchResults[0]);
          setScanInput("");
          setScanError(null);
          return true;
        }
      }

      setScanError(`Barcode or SKU "${raw}" was not found. No item was added.`);
      toast.error(`Product not found for barcode "${raw}"`);
      setScanInput("");
      return false;
    },
    [activeProducts, addProductToCart, searchResults]
  );

  // Handles USB HID barcode scanner Enter key (when input has text, adds item; when EMPTY, completes valid sale)
  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = scanInput.trim();
    if (!raw) {
      if (canCompleteSale && !receiptSale && !historyOpen) {
        void handleCompleteSale();
      }
      return;
    }

    processScannedCode(raw, true);
    focusBarcodeInput();
  };

  const updateCartQty = (productId: string, nextQty: number) => {
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      if (selectedProductId === productId) setSelectedProductId(null);
      return;
    }
    setCart((prev) =>
      prev.map((item) => {
        if (item.product.id !== productId) return item;
        if (!settings.allow_negative_stock && nextQty > item.product.stock_qty) {
          toast.error(`Only ${item.product.stock_qty} available for ${item.product.name}.`);
          return item;
        }
        const maxLine = item.product.retail_price_paisa * nextQty;
        return {
          ...item,
          quantity: nextQty,
          line_discount_paisa: Math.min(item.line_discount_paisa, maxLine),
        };
      })
    );
  };

  const updateLineDiscount = (productId: string, pkrValue: string) => {
    const discPaisa = Math.max(0, pkrToPaisa(pkrValue));
    setCart((prev) =>
      prev.map((item) => {
        if (item.product.id !== productId) return item;
        const maxLine = item.product.retail_price_paisa * item.quantity;
        return { ...item, line_discount_paisa: Math.min(maxLine, discPaisa) };
      })
    );
  };

  const removeCartItem = useCallback((productId: string) => {
    setCart((prev) => prev.filter((i) => i.product.id !== productId));
    setSelectedProductId((curr) => (curr === productId ? null : curr));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    setSelectedProductId(null);
    setOrderDiscountPkr("");
    setAmountReceivedPkr("");
    setPaymentMethod("cash");
    setCustomerId("");
    setSaleNotes("");
    setScanError(null);
    setCheckoutKey(generateIdempotencyKey("sale"));
    focusBarcodeInput();
  }, [focusBarcodeInput]);

  const orderDiscountPaisa = useMemo(
    () => Math.max(0, pkrToPaisa(orderDiscountPkr)),
    [orderDiscountPkr]
  );

  const rawCashInput = amountReceivedPkr.trim();
  const isCashBlank = rawCashInput === "";

  const amountTenderedPaisa = useMemo(
    () => (isCashBlank ? 0 : Math.max(0, pkrToPaisa(rawCashInput))),
    [isCashBlank, rawCashInput]
  );

  const totals = useMemo(
    () =>
      calculateCartTotals({
        items: cart.map((c) => ({
          quantity: c.quantity,
          unit_price_paisa: c.product.retail_price_paisa,
          unit_cost_paisa: c.product.avg_cost_paisa,
          line_discount_paisa: c.line_discount_paisa,
        })),
        order_discount_paisa: orderDiscountPaisa,
        tax_enabled: settings.tax_enabled,
        tax_rate_pct: settings.tax_rate_pct,
        amount_tendered_paisa:
          paymentMethod === "cash" && isCashBlank ? undefined : amountTenderedPaisa,
      }),
    [
      cart,
      orderDiscountPaisa,
      settings.tax_enabled,
      settings.tax_rate_pct,
      paymentMethod,
      isCashBlank,
      amountTenderedPaisa,
    ]
  );

  // For cash sales, blank box means EXACT cash so checkout is always 1 click fast!
  const effectiveCashTenderedPaisa = useMemo(() => {
    if (paymentMethod === "cash" && isCashBlank) return totals.total_paisa;
    return amountTenderedPaisa;
  }, [paymentMethod, isCashBlank, totals.total_paisa, amountTenderedPaisa]);

  const effectiveChangePaisa = Math.max(0, effectiveCashTenderedPaisa - totals.total_paisa);
  const effectiveShortfallPaisa = Math.max(0, totals.total_paisa - effectiveCashTenderedPaisa);
  const smartCashSuggestions = useMemo(
    () => getSmartCashSuggestions(totals.total_paisa),
    [totals.total_paisa]
  );

  const canCompleteSale = useMemo(() => {
    if (cart.length === 0 || submitting) return false;
    if (paymentMethod === "cash") {
      return effectiveCashTenderedPaisa >= totals.total_paisa;
    }
    if (paymentMethod === "credit") {
      return Boolean(customerId);
    }
    return (
      Boolean(customerId) &&
      amountTenderedPaisa > 0 &&
      amountTenderedPaisa < totals.total_paisa
    );
  }, [
    cart.length,
    submitting,
    paymentMethod,
    effectiveCashTenderedPaisa,
    amountTenderedPaisa,
    totals.total_paisa,
    customerId,
  ]);

  const handleCompleteSale = useCallback(async () => {
    if (submitLockRef.current || cart.length === 0) return;

    if (paymentMethod === "cash" && effectiveCashTenderedPaisa < totals.total_paisa) {
      toast.error("Still need more cash to complete this sale.");
      return;
    }

    if ((paymentMethod === "credit" || paymentMethod === "mixed") && !customerId) {
      toast.error("Select a customer for credit or mixed payment sales.");
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);

    const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;

    const payload: OfflineSalePayload = {
      idempotency_key: checkoutKey,
      device_id: getDeviceId(),
      client_created_at: new Date().toISOString(),
      source: "online",
      payment_method: paymentMethod,
      customer_id: customerId || null,
      customer_name: selectedCustomer?.name ?? null,
      order_discount_paisa: orderDiscountPaisa,
      amount_tendered_paisa:
        paymentMethod === "credit" ? 0 : effectiveCashTenderedPaisa,
      notes: saleNotes.trim() || null,
      estimated_total_paisa: totals.total_paisa,
      items: cart.map((c) => ({
        product_id: c.product.id,
        product_name: c.product.name,
        size_spec: c.product.size_spec,
        barcode: c.product.internal_barcode,
        quantity: c.quantity,
        expected_unit_price_paisa: c.product.retail_price_paisa,
        line_discount_paisa: c.line_discount_paisa,
      })),
    };

    try {
      // Offline mode: queue safely in IndexedDB and clearly warn user
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await queueSaleOffline(payload);
        toast.warning(
          "Sale queued OFFLINE in this browser. It is NOT yet saved on the server until synced."
        );
        clearCart();
        return;
      }

      const result = await completeSale(payload);
      if (result.status === "conflict") {
        toast.error("Transaction flagged for conflict review.");
        return;
      }

      if (result.sale) {
        setReceiptSale(result.sale);
      }

      toast.success(
        result.duplicate
          ? `Sale ${result.receipt_number} was already recorded (duplicate prevented).`
          : `Sale ${result.receipt_number} completed!`
      );
      clearCart();
      await refreshData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to complete sale.";
      // Offer clear offline fallback if network error occurred
      if (msg.toLowerCase().includes("fetch") || msg.toLowerCase().includes("network")) {
        await queueSaleOffline(payload);
        toast.warning(
          "Network error — sale safely queued locally for sync. Not yet confirmed on server."
        );
        clearCart();
      } else {
        toast.error(msg);
      }
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }, [
    cart,
    paymentMethod,
    effectiveCashTenderedPaisa,
    totals.total_paisa,
    customerId,
    customers,
    checkoutKey,
    orderDiscountPaisa,
    saleNotes,
    queueSaleOffline,
    clearCart,
    refreshData,
  ]);

  // Keep refs updated with latest state without tearing down the global scanner listener
  scannerCtxRef.current = {
    activeProducts,
    amountReceivedPkr,
    historyOpen,
    receiptSale,
    processScannedCode,
    focusBarcodeInput,
  };

  // Global USB HID barcode scanner listener — rock-solid on both macOS AND Windows 10 Chrome!
  // Uses refs so React re-renders never detach the listener mid-scan.
  useEffect(() => {
    const clearIdleTimer = () => {
      if (scanIdleTimerRef.current) {
        clearTimeout(scanIdleTimerRef.current);
        scanIdleTimerRef.current = null;
      }
    };

    const resetBuffer = () => {
      clearIdleTimer();
      scanBufferRef.current = "";
      scanTimesRef.current = [];
      cashSnapshotRef.current = null;
    };

    const findExactProduct = (rawCode: string, list: Product[]) => {
      const lower = rawCode.replace(/[\r\n\t\s]+/g, "").toLowerCase();
      if (!lower) return undefined;
      return list.find(
        (p) =>
          p.internal_barcode.toLowerCase() === lower ||
          p.manufacturer_barcode?.toLowerCase() === lower ||
          p.sku.toLowerCase() === lower
      );
    };

    // Fallback decoder for Windows 10 Chrome when IME/layout returns "Process" or "Unidentified"
    const extractScannerChar = (e: KeyboardEvent): string | null => {
      if (e.key && e.key.length === 1) return e.key;
      if (e.code) {
        if (/^Key[A-Z]$/.test(e.code)) {
          const ch = e.code.slice(3);
          return e.shiftKey ? ch : ch.toLowerCase();
        }
        if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
        if (/^Numpad[0-9]$/.test(e.code)) return e.code.slice(6);
        if (e.code === "Minus" || e.code === "NumpadSubtract") return "-";
      }
      return null;
    };

    const onScanCapture = (e: KeyboardEvent) => {
      const ctx = scannerCtxRef.current;
      // Allow Ctrl+J (LF suffix sent by some Windows USB scanners), block other OS shortcuts
      const isCtrlJ = e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "j";
      if (ctx.receiptSale || ctx.historyOpen || e.metaKey || e.altKey || (e.ctrlKey && !isCtrlJ)) {
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      // Barcode input handles its own form submit directly
      if (activeEl && activeEl === barcodeInputRef.current) {
        resetBuffer();
        return;
      }

      const tag = (activeEl?.tagName ?? "").toLowerCase();
      const isFormControl = tag === "input" || tag === "textarea" || tag === "select";
      const now = performance.now();
      const times = scanTimesRef.current;
      const lastTime = times.length > 0 ? times[times.length - 1]! : 0;

      // Generous 500ms idle reset for Windows 10 USB hubs / wireless scanners
      if (times.length > 0 && now - lastTime > 500) {
        resetBuffer();
      }

      const isTerminator =
        e.key === "Enter" ||
        e.code === "NumpadEnter" ||
        e.key === "Tab" ||
        isCtrlJ;

      if (isTerminator) {
        const code = scanBufferRef.current.replace(/[\r\n\t]+/g, "").trim();
        const t = scanTimesRef.current;
        if (code.length >= 4 && t.length >= 4) {
          const avgInterval = (t[t.length - 1]! - t[0]!) / Math.max(1, t.length - 1);
          const matched = findExactProduct(code, ctx.activeProducts);

          // Outside text boxes: ALWAYS treat buffered code as a scan (no fragile speed gate!).
          // Inside text boxes (like Cash Received): require rapid scanner speed OR exact barcode match.
          const shouldCapture = !isFormControl
            ? Boolean(matched) || avgInterval <= 220
            : Boolean(matched) && avgInterval <= 220;

          if (shouldCapture) {
            e.preventDefault();
            e.stopPropagation();

            // If scan leaked into Cash Received, restore the previous typed cash amount
            if (activeEl?.id === "cash-received" && cashSnapshotRef.current !== null) {
              setAmountReceivedPkr(cashSnapshotRef.current);
            }

            resetBuffer();
            ctx.processScannedCode(code, false);
            ctx.focusBarcodeInput();
            return;
          }
        }
        resetBuffer();
        return;
      }

      const ch = extractScannerChar(e);
      if (!ch) return;

      if (scanBufferRef.current.length === 0 && activeEl?.id === "cash-received") {
        cashSnapshotRef.current = ctx.amountReceivedPkr;
      }

      scanBufferRef.current += ch;
      scanTimesRef.current.push(now);

      // Fallback for Windows scanners configured WITHOUT an Enter/Tab suffix:
      // if focus is NOT inside a text box and the buffer matches a real barcode, auto-add after 250ms
      clearIdleTimer();
      if (!isFormControl && scanBufferRef.current.length >= 4) {
        scanIdleTimerRef.current = setTimeout(() => {
          const currentCtx = scannerCtxRef.current;
          const buffered = scanBufferRef.current.replace(/[\r\n\t]+/g, "").trim();
          const matched = findExactProduct(buffered, currentCtx.activeProducts);
          if (matched) {
            resetBuffer();
            currentCtx.processScannedCode(buffered, false);
            currentCtx.focusBarcodeInput();
          } else {
            resetBuffer();
          }
        }, 250);
      }
    };

    // Keep barcode input auto-focused when clicking non-interactive POS background
    const onPointerUp = (e: PointerEvent) => {
      const ctx = scannerCtxRef.current;
      if (ctx.receiptSale || ctx.historyOpen) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          "input, textarea, select, button, a, label, [role='dialog'], [role='button']"
        )
      ) {
        return;
      }
      ctx.focusBarcodeInput();
    };

    window.addEventListener("keydown", onScanCapture, true);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      clearIdleTimer();
      window.removeEventListener("keydown", onScanCapture, true);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  // Global keyboard shortcuts: F2, F4, Escape, Delete
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        focusBarcodeInput();
      } else if (e.key === "F4") {
        e.preventDefault();
        if (canCompleteSale && !receiptSale) {
          void handleCompleteSale();
        }
      } else if (e.key === "Escape") {
        if (receiptSale) {
          setReceiptSale(null);
          focusBarcodeInput();
        } else if (historyOpen) {
          setHistoryOpen(false);
        }
      } else if (e.key === "Enter" && canCompleteSale && !receiptSale && !historyOpen) {
        const el = document.activeElement;
        const tag = (el?.tagName ?? "").toLowerCase();
        // Skip buttons/links/selects/textareas and skip inputs (handled explicitly by barcode & cash inputs)
        if (!["button", "a", "select", "textarea", "input"].includes(tag)) {
          e.preventDefault();
          void handleCompleteSale();
        }
      } else if (e.key === "Delete" && selectedProductId) {
        const tag = (document.activeElement?.tagName ?? "").toLowerCase();
        if (tag !== "input" && tag !== "textarea" && tag !== "select") {
          e.preventDefault();
          removeCartItem(selectedProductId);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    focusBarcodeInput,
    canCompleteSale,
    handleCompleteSale,
    receiptSale,
    historyOpen,
    selectedProductId,
    removeCartItem,
  ]);

  const openRecentReceipts = async () => {
    setHistoryOpen(true);
    try {
      const list = await fetchSales(20);
      setRecentSales(list);
    } catch {
      toast.error("Could not load recent receipts.");
    }
  };

  return (
    <div className="space-y-4">
      {/* Offline warning banner */}
      {connectionState === "offline" && (
        <div className="no-print flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-700" />
          <p>
            <strong>Offline Mode:</strong> Using cached catalog. Sales completed now are queued in this browser until connectivity returns — they are <strong>not</strong> yet saved to the server.
          </p>
        </div>
      )}

      <div className="no-print grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* LEFT COLUMN: Barcode Scanner + Product Catalog Quick Pick */}
        <div className="space-y-4 xl:col-span-7">
          <Card className="border-2 border-brand-navy/15 shadow-sm">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Barcode className="h-5 w-5 text-brand-amber-dark" />
                  <h1 className="text-base font-bold text-brand-navy">
                    Scan Barcode or Search Product
                  </h1>
                </div>
                <div className="flex items-center gap-2">
                    <Badge variant="success" className="hidden sm:inline-flex gap-1.5 text-[10px]">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" />
                      Scanner Ready
                    </Badge>
                    <Badge variant="outline" className="hidden md:inline-flex font-mono text-[10px]">
                      F2: Focus
                    </Badge>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={openRecentReceipts}
                    >
                      <History className="h-4 w-4" />
                      Reprint
                    </Button>
                </div>
              </div>

              <form onSubmit={handleBarcodeSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-3.5 h-5 w-5 text-slate-400" />
                  <Input
                    ref={barcodeInputRef}
                    data-testid="pos-barcode-input"
                    autoFocus
                    value={scanInput}
                    onChange={(e) => {
                      setScanInput(e.target.value);
                      if (scanError) setScanError(null);
                    }}
                    placeholder="Scan USB barcode (e.g. BAO100001) or type oil name / SKU..."
                    className="h-12 pl-11 pr-4 font-mono text-base font-medium border-2 border-slate-300 focus-visible:border-brand-amber"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                <Button type="submit" variant="default" size="lg" className="shrink-0">
                  Add
                </Button>
              </form>

              {scanError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {scanError}
                </div>
              )}

              {/* Category quick-filter pills */}
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setCategoryFilter("all")}
                  className={cn(
                    "whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition",
                    categoryFilter === "all"
                      ? "bg-brand-navy text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  )}
                >
                  All ({activeProducts.length})
                </button>
                {uniqueCategories.map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCategoryFilter(id)}
                    className={cn(
                      "whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition",
                      categoryFilter === id
                        ? "bg-brand-navy text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    )}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Quick-Pick Product Tiles */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
            {searchResults.slice(0, 24).map((p) => {
              const out = p.stock_qty <= 0;
              const low = !out && p.stock_qty <= p.min_stock_threshold;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={out && !settings.allow_negative_stock}
                  onClick={() => {
                    addProductToCart(p);
                    focusBarcodeInput();
                  }}
                  className={cn(
                    "flex flex-col justify-between rounded-lg border bg-white p-3 text-left transition shadow-sm hover:border-brand-amber hover:shadow",
                    out && !settings.allow_negative_stock && "cursor-not-allowed opacity-50"
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-1.5">
                      <p className="text-sm font-semibold leading-snug text-brand-navy line-clamp-2">
                        {p.name}
                      </p>
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {p.size_spec}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-slate-500">
                      {p.internal_barcode}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between pt-2 border-t border-slate-100">
                    <span className="text-sm font-bold tabular-nums text-brand-navy">
                      {formatPKR(p.retail_price_paisa, { symbol: sym })}
                    </span>
                    <Badge variant={out ? "destructive" : low ? "warning" : "success"} className="text-[10px]">
                      {out ? "Out" : `${p.stock_qty}`}
                    </Badge>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT COLUMN: Active Cart & Payment Panel */}
        <div className="xl:col-span-5">
          <Card className="sticky top-20 flex flex-col border-2 border-brand-navy/15 shadow-md">
            {/* Cart Header */}
            <div className="flex items-center justify-between border-b bg-brand-navy px-4 py-3 text-white rounded-t-lg">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-5 w-5 text-amber-400" />
                <span className="font-bold">Current Sale</span>
                <Badge className="bg-amber-500 text-slate-950 font-bold">
                  {totals.item_count}
                </Badge>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={clearCart}
                  className="flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>

            {/* Cart Items */}
            <div className="max-h-[340px] min-h-[160px] overflow-y-auto divide-y px-3">
              {cart.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center px-4 text-center text-muted-foreground">
                  <Barcode className="h-8 w-8 text-slate-300 mb-2" />
                  <p className="text-sm font-semibold text-slate-700">Ready to sell</p>
                  <p className="mt-1 text-xs leading-relaxed">
                    1. Scan barcode or tap a product<br />
                    2. Tap <strong>Exact Amount</strong> or enter cash<br />
                    3. Press <strong>Complete Sale (F4)</strong>
                  </p>
                </div>
              ) : (
                cart.map((item) => {
                  const lineGross = item.product.retail_price_paisa * item.quantity;
                  const lineNet = lineGross - item.line_discount_paisa;
                  const isSelected = selectedProductId === item.product.id;
                  return (
                    <div
                      key={item.product.id}
                      onClick={() => setSelectedProductId(item.product.id)}
                      className={cn(
                        "py-3 space-y-2 transition-colors rounded px-1",
                        isSelected && "bg-amber-50/70"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-brand-navy leading-tight">
                            {item.product.name}{" "}
                            <span className="text-xs font-normal text-muted-foreground">
                              ({item.product.size_spec})
                            </span>
                          </p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {formatPKR(item.product.retail_price_paisa, { symbol: sym })} each
                          </p>
                        </div>
                        <p className="font-bold text-sm tabular-nums text-brand-navy shrink-0">
                          {formatPKR(lineNet, { symbol: sym })}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {/* Qty Controls */}
                        <div className="flex items-center rounded-md border bg-white">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateCartQty(item.product.id, item.quantity - 1);
                            }}
                            className="p-1.5 hover:bg-slate-100 rounded-l-md"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            value={item.quantity}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              updateCartQty(item.product.id, Number(e.target.value))
                            }
                            className="w-12 border-x text-center text-sm font-semibold tabular-nums focus:outline-none"
                            aria-label={`Quantity for ${item.product.name}`}
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateCartQty(item.product.id, item.quantity + 1);
                            }}
                            className="p-1.5 hover:bg-slate-100 rounded-r-md"
                            aria-label="Increase quantity"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {/* Line Discount */}
                        <div className="flex items-center gap-1 text-[11px] text-slate-600">
                          <span>Disc:</span>
                          <Input
                            type="number"
                            min={0}
                            placeholder="0"
                            value={
                              item.line_discount_paisa > 0
                                ? paisaToInputString(item.line_discount_paisa)
                                : ""
                            }
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              updateLineDiscount(item.product.id, e.target.value)
                            }
                            className="h-7 w-20 text-right text-xs tabular-nums"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeCartItem(item.product.id);
                          }}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-destructive"
                          aria-label={`Remove ${item.product.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Totals & Payment Controls */}
            <div className="border-t bg-slate-50 p-4 space-y-3 rounded-b-lg">
              <div className="space-y-1 text-sm tabular-nums">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>{formatPKR(totals.subtotal_paisa, { symbol: sym })}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-slate-600">
                  <span>Extra Discount ({sym})</span>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    value={orderDiscountPkr}
                    onChange={(e) => setOrderDiscountPkr(e.target.value)}
                    className="h-7 w-28 bg-white text-right text-xs tabular-nums"
                  />
                </div>
                {totals.total_discount_paisa > 0 && (
                  <div className="flex justify-between text-xs font-medium text-emerald-700">
                    <span>Total Discount</span>
                    <span>-{formatPKR(totals.total_discount_paisa, { symbol: sym })}</span>
                  </div>
                )}
                {settings.tax_enabled && (
                  <div className="flex justify-between text-slate-600">
                    <span>Tax ({settings.tax_rate_pct}%)</span>
                    <span>{formatPKR(totals.tax_paisa, { symbol: sym })}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-300 pt-2 text-xl font-extrabold text-brand-navy">
                  <span>Grand Total</span>
                  <span data-testid="pos-grand-total">
                    {formatPKR(totals.total_paisa, { symbol: sym })}
                  </span>
                </div>
              </div>

              {/* Payment Method Tabs — Clear Plain Labels */}
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ["cash", "Cash · نقد"],
                    ["credit", "Udhar · ادھار"],
                    ["mixed", "Half Cash"],
                  ] as Array<[PaymentMethod, string]>
                ).map(([method, label]) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    className={cn(
                      "flex items-center justify-center gap-1 rounded-md border-2 py-2.5 text-xs font-bold transition",
                      paymentMethod === method
                        ? "border-brand-navy bg-brand-navy text-white shadow-sm"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    )}
                  >
                    {method === "credit" && <CreditCard className="h-3.5 w-3.5" />}
                    {label}
                  </button>
                ))}
              </div>

              {/* Customer Selector (required for credit/mixed, optional for cash) */}
              <div className="space-y-1">
                <Label className="text-[10px]">
                  Customer {paymentMethod === "cash" ? "(Optional)" : "(Required for Credit)"}
                </Label>
                <Select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="h-9 text-xs"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.balance_paisa > 0
                        ? ` (Due: ${formatPKR(c.balance_paisa, { symbol: sym })})`
                        : ""}
                    </option>
                  ))}
                </Select>
              </div>

              {/* Cash Received & Change Due — Ultra-Simple Visual System */}
              {paymentMethod !== "credit" && (
                <div className="space-y-2.5 rounded-lg border-2 border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="cash-received" className="text-[11px] font-bold text-brand-navy">
                      {paymentMethod === "mixed"
                        ? `Cash Given Now (${sym})`
                        : `Customer Gave (${sym}) · رقم ملی`}
                    </Label>
                    {!isCashBlank && (
                      <button
                        type="button"
                        onClick={() => setAmountReceivedPkr("")}
                        className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
                      >
                        ✕ Clear
                      </button>
                    )}
                  </div>

                  {/* Smart One-Tap Rounded Amounts (for Cash) */}
                  {paymentMethod === "cash" && totals.total_paisa > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      <button
                        type="button"
                        onClick={() => setAmountReceivedPkr("")}
                        className={cn(
                          "rounded-lg border-2 px-2 py-2.5 text-center text-xs font-extrabold transition tabular-nums",
                          isCashBlank || amountTenderedPaisa === totals.total_paisa
                            ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                            : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:border-emerald-500"
                        )}
                      >
                        ✓ Exact
                        <span className="block text-[11px] font-bold">
                          {formatPKR(totals.total_paisa, { symbol: sym })}
                        </span>
                      </button>
                      {smartCashSuggestions.slice(0, 2).map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setAmountReceivedPkr(String(amt))}
                          className={cn(
                            "rounded-lg border-2 px-2 py-2.5 text-center text-xs font-extrabold transition tabular-nums",
                            amountTenderedPaisa === amt * 100
                              ? "border-brand-navy bg-brand-navy text-white shadow-sm"
                              : "border-slate-200 bg-slate-50 text-brand-navy hover:border-brand-amber hover:bg-amber-50"
                          )}
                        >
                          Note Given
                          <span className="block text-[12px]">
                            {sym} {amt.toLocaleString("en-PK")}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Big Clean Manual Input (no confusing spinner arrows) */}
                  <Input
                    id="cash-received"
                    data-testid="pos-cash-received"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    placeholder={
                      paymentMethod === "cash" && totals.total_paisa > 0
                        ? `Leave blank for exact (${formatPKR(totals.total_paisa, { symbol: sym })})`
                        : "Enter cash amount"
                    }
                    value={amountReceivedPkr}
                    onChange={(e) => setAmountReceivedPkr(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && canCompleteSale && !receiptSale && !historyOpen) {
                        e.preventDefault();
                        void handleCompleteSale();
                      }
                    }}
                    className="no-spinner h-12 bg-slate-50 text-center text-xl font-extrabold tabular-nums border-2 border-slate-300 focus-visible:border-brand-amber placeholder:text-xs placeholder:font-medium"
                  />

                  {/* Pakistani Currency Note Adders */}
                  <div className="grid grid-cols-4 gap-1.5">
                    {QUICK_CASH_NOTES_PKR.map((note) => (
                      <button
                        key={note}
                        type="button"
                        onClick={() => {
                          const current = Number(amountReceivedPkr || 0);
                          setAmountReceivedPkr(String(current + note));
                        }}
                        className="rounded-md border border-slate-300 bg-white py-1.5 text-xs font-bold text-slate-800 hover:bg-amber-50 hover:border-brand-amber tabular-nums"
                      >
                        +{note.toLocaleString("en-PK")}
                      </button>
                    ))}
                  </div>

                  {/* Huge Color-Coded Change / Still Needed Banner */}
                  {paymentMethod === "cash" && totals.total_paisa > 0 && (
                    isCashBlank || effectiveCashTenderedPaisa === totals.total_paisa ? (
                      <div className="flex items-center justify-between rounded-lg border-2 border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-emerald-900">
                        <span className="text-xs font-bold">✓ Exact Cash · بقایا نہیں</span>
                        <span className="text-sm font-extrabold tabular-nums">{sym} 0</span>
                      </div>
                    ) : effectiveCashTenderedPaisa > totals.total_paisa ? (
                      <div className="flex items-center justify-between rounded-lg border-2 border-emerald-600 bg-emerald-600 px-3.5 py-3 text-white shadow-sm">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-100">
                            ↩ Change Due · بقایا واپس کریں
                          </p>
                        </div>
                        <span className="text-2xl font-black tabular-nums">
                          {formatPKR(effectiveChangePaisa, { symbol: sym })}
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between rounded-lg border-2 border-red-500 bg-red-50 px-3.5 py-3 text-red-800">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide">
                            ⚠ Still Need · مزید رقم
                          </p>
                        </div>
                        <span className="text-xl font-black tabular-nums">
                          {formatPKR(effectiveShortfallPaisa, { symbol: sym })}
                        </span>
                      </div>
                    )
                  )}

                  {paymentMethod === "mixed" && amountTenderedPaisa > 0 && amountTenderedPaisa < totals.total_paisa && (
                    <div className="flex justify-between rounded-lg border-2 border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-bold text-amber-900 tabular-nums">
                      <span>Added to Udhar (ادھار)</span>
                      <span className="text-sm font-extrabold">
                        {formatPKR(totals.total_paisa - amountTenderedPaisa, { symbol: sym })}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Primary Complete Sale CTA — Bright Green When Ready! */}
              <Button
                type="button"
                size="xl"
                data-testid="pos-complete-sale"
                disabled={!canCompleteSale}
                onClick={handleCompleteSale}
                className={cn(
                  "w-full text-base font-extrabold shadow-md",
                  canCompleteSale
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "bg-slate-300 text-slate-500"
                )}
              >
                <CheckCircle2 className="h-6 w-6" />
                {submitting
                  ? "Saving Bill..."
                  : totals.total_paisa > 0
                    ? `✓ Complete Sale · ${formatPKR(totals.total_paisa, { symbol: sym })}`
                    : "Add a Product First"}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {/* Thermal Receipt Print Preview Dialog */}
      <Dialog
        open={!!receiptSale}
        onOpenChange={(open) => {
          if (!open) {
            setReceiptSale(null);
            focusBarcodeInput();
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between pr-6">
              <span>Receipt Preview</span>
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={receiptWidth === 58 ? "default" : "outline"}
                  onClick={() => setReceiptWidth(58)}
                  className="h-7 px-2 text-xs"
                >
                  58mm
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={receiptWidth === 80 ? "default" : "outline"}
                  onClick={() => setReceiptWidth(80)}
                  className="h-7 px-2 text-xs"
                >
                  80mm
                </Button>
              </div>
            </DialogTitle>
            <DialogDescription>
              Sale {receiptSale?.receipt_number} saved. Printing does not duplicate the transaction.
            </DialogDescription>
          </DialogHeader>

          {receiptSale && (
            <div className="max-h-[55vh] overflow-y-auto rounded-lg border bg-white p-3">
              <ThermalReceipt sale={receiptSale} settings={settings} paperWidth={receiptWidth} />
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setReceiptSale(null);
                focusBarcodeInput();
              }}
            >
              Done (Esc)
            </Button>
            <Button
              type="button"
              variant="accent"
              onClick={() => printThermalReceipt(receiptWidth)}
            >
              <Printer className="h-4 w-4" />
              Print Receipt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hidden dedicated print container used strictly during @media print */}
      {receiptSale && (
        <div className="hidden thermal-print-root">
          <ThermalReceipt sale={receiptSale} settings={settings} paperWidth={receiptWidth} />
        </div>
      )}

      {/* Recent Receipts Reprint Modal */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Reprint Previous Receipt</DialogTitle>
            <DialogDescription>
              Select a completed sale to preview or reprint its thermal receipt safely.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 overflow-y-auto divide-y rounded-md border">
            {recentSales.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No recent sales.</p>
            ) : (
              recentSales.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setHistoryOpen(false);
                    setReceiptSale(s);
                  }}
                  className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50"
                >
                  <div>
                    <p className="font-mono text-xs font-bold text-brand-navy">
                      {s.receipt_number}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatPKTDateTime(s.created_at)} · {s.payment_method.toUpperCase()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm tabular-nums">
                      {formatPKR(s.total_paisa, { symbol: sym })}
                    </span>
                    <Printer className="h-4 w-4 text-slate-400" />
                  </div>
                </button>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

