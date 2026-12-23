"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  FileDown,
  Info,
  Printer,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import {
  LABEL_PRESETS,
  generateBarcodeLabelPdf,
  type LabelSheetPreset,
} from "@/lib/barcode-pdf";
import { formatPKR } from "@/lib/money";
import { Code128Barcode } from "@/components/barcode/code128-barcode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/primitives";
import type { Product } from "@/types/database";

function BarcodesContent() {
  const searchParams = useSearchParams();
  const { products, settings } = useApp();

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [presetId, setPresetId] = useState(LABEL_PRESETS[0]!.id);
  const [customLayout, setCustomLayout] = useState<LabelSheetPreset>({ ...LABEL_PRESETS[0]! });
  const [showSku, setShowSku] = useState(true);
  const [showPrice, setShowPrice] = useState(false);
  const [showCutGuides, setShowCutGuides] = useState(true);
  const [showShopHeader, setShowShopHeader] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Pre-select product when navigated from Products page
  useEffect(() => {
    const pid = searchParams.get("product");
    if (pid && products.some((p) => p.id === pid)) {
      setSelected((prev) => ({ ...prev, [pid]: prev[pid] ?? 4 }));
    }
  }, [searchParams, products]);

  const activeProducts = useMemo(() => products.filter((p) => p.is_active), [products]);

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return activeProducts;
    return activeProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.internal_barcode.toLowerCase().includes(q)
    );
  }, [activeProducts, query]);

  const selectedItems = useMemo(() => {
    return Object.entries(selected)
      .filter(([, qty]) => qty > 0)
      .map(([id, quantity]) => ({
        product: activeProducts.find((p) => p.id === id),
        quantity,
      }))
      .filter((x): x is { product: Product; quantity: number } => Boolean(x.product));
  }, [selected, activeProducts]);

  const totalStickers = selectedItems.reduce((sum, x) => sum + x.quantity, 0);
  const labelsPerPage = Math.max(1, customLayout.columns * customLayout.rows);
  const totalPages = Math.max(1, Math.ceil(totalStickers / labelsPerPage));

  const flatStickers = useMemo(() => {
    const list: Product[] = [];
    for (const item of selectedItems) {
      for (let i = 0; i < item.quantity; i++) {
        list.push(item.product);
      }
    }
    return list;
  }, [selectedItems]);

  function selectPreset(id: string) {
    setPresetId(id);
    const found = LABEL_PRESETS.find((p) => p.id === id);
    if (found) setCustomLayout({ ...found });
  }

  function setProductQty(productId: string, qty: number) {
    const safe = Math.max(0, Math.min(500, Math.trunc(qty)));
    setSelected((prev) => {
      const next = { ...prev };
      if (safe === 0) delete next[productId];
      else next[productId] = safe;
      return next;
    });
  }

  function handleExportPdf() {
    if (selectedItems.length === 0) {
      toast.error("Select at least one product to generate barcode stickers.");
      return;
    }
    setExporting(true);
    try {
      const pdf = generateBarcodeLabelPdf(selectedItems, {
        preset: customLayout,
        showSku,
        showPrice,
        showCutGuides,
        shopHeader: showShopHeader ? settings.shop_name : undefined,
      });
      pdf.save(`butt-auto-oil-barcodes-${totalStickers}labels.pdf`);
      toast.success(`Exported print-ready PDF (${totalPages} page${totalPages > 1 ? "s" : ""}).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate PDF.");
    } finally {
      setExporting(false);
    }
  }

  function handleBrowserPrint() {
    if (selectedItems.length === 0) {
      toast.error("Select at least one product first.");
      return;
    }
    document.body.classList.add("printing-labels");
    const cleanup = () => {
      document.body.classList.remove("printing-labels");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 1500);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-brand-navy">
            Barcode Labels & PDF Sheets
          </h1>
          <p className="text-sm text-muted-foreground">
            Generate print-ready A4 Code 128 sticker sheets using each product&apos;s exact saved barcode.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={handleBrowserPrint} disabled={totalStickers === 0}>
            <Printer className="h-4 w-4" />
            Print Sheet
          </Button>
          <Button variant="accent" onClick={handleExportPdf} disabled={totalStickers === 0 || exporting}>
            <FileDown className="h-4 w-4" />
            {exporting ? "Generating PDF..." : `Download PDF (${totalStickers} stickers)`}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Controls */}
        <div className="no-print space-y-5 xl:col-span-5">
          {/* Product Selector */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>1. Select Products & Quantities</CardTitle>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const next: Record<string, number> = {};
                      for (const p of activeProducts) {
                        if (p.stock_qty > 0) next[p.id] = p.stock_qty;
                      }
                      setSelected(next);
                      toast.success("Filled sticker counts to match current stock.");
                    }}
                    className="h-7 text-xs"
                  >
                    Fill All Stock
                  </Button>
                  {totalStickers > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelected({})}
                      className="h-7 text-xs text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear
                    </Button>
                  )}
                </div>
              </div>
              <CardDescription>
                Existing barcodes are reprinted verbatim — no new barcode values are generated.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Filter products..."
                  className="pl-9"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              <div className="max-h-72 overflow-y-auto rounded-md border divide-y">
                {filteredProducts.map((p) => {
                  const qty = selected[p.id] ?? 0;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-brand-navy">
                          {p.name}{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            ({p.size_spec})
                          </span>
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {p.internal_barcode} · {p.sku}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Input
                          type="number"
                          min={0}
                          max={500}
                          value={qty}
                          onChange={(e) => setProductQty(p.id, Number(e.target.value))}
                          className="h-8 w-16 text-center tabular-nums"
                          aria-label={`Sticker quantity for ${p.name}`}
                        />
                        {qty === 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 px-2 text-xs"
                            onClick={() => setProductQty(p.id, Math.max(1, p.stock_qty || 1))}
                          >
                            Stock
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2 text-xs">
                <span>
                  Selected: <strong>{selectedItems.length}</strong> products
                </span>
                <span>
                  Total stickers: <strong>{totalStickers}</strong> ({totalPages} A4 page
                  {totalPages > 1 ? "s" : ""})
                </span>
              </div>
            </CardContent>
          </Card>

          {/* Page Layout & Dimensions */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle>2. Sheet Dimensions (mm)</CardTitle>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => selectPreset(presetId)}
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label>A4 Sheet Preset</Label>
                <Select value={presetId} onChange={(e) => selectPreset(e.target.value)}>
                  {LABEL_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name} — {preset.labelWidthMm}×{preset.labelHeightMm} mm
                    </option>
                  ))}
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label className="text-[10px]">Label W (mm)</Label>
                  <Input
                    type="number"
                    step="0.5"
                    value={customLayout.labelWidthMm}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, labelWidthMm: Math.max(20, Number(e.target.value)) }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Label H (mm)</Label>
                  <Input
                    type="number"
                    step="0.5"
                    value={customLayout.labelHeightMm}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, labelHeightMm: Math.max(15, Number(e.target.value)) }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Columns</Label>
                  <Input
                    type="number"
                    min={1}
                    max={6}
                    value={customLayout.columns}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, columns: Math.max(1, Number(e.target.value)) }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Rows</Label>
                  <Input
                    type="number"
                    min={1}
                    max={15}
                    value={customLayout.rows}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, rows: Math.max(1, Number(e.target.value)) }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Top Margin</Label>
                  <Input
                    type="number"
                    step="0.5"
                    value={customLayout.marginTopMm}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, marginTopMm: Math.max(0, Number(e.target.value)) }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Left Margin</Label>
                  <Input
                    type="number"
                    step="0.5"
                    value={customLayout.marginLeftMm}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, marginLeftMm: Math.max(0, Number(e.target.value)) }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Gap X (mm)</Label>
                  <Input
                    type="number"
                    step="0.5"
                    value={customLayout.gapXMm}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, gapXMm: Math.max(0, Number(e.target.value)) }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Gap Y (mm)</Label>
                  <Input
                    type="number"
                    step="0.5"
                    value={customLayout.gapYMm}
                    onChange={(e) =>
                      setCustomLayout((s) => ({ ...s, gapYMm: Math.max(0, Number(e.target.value)) }))
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showShopHeader}
                    onChange={(e) => setShowShopHeader(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Show shop name
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSku}
                    onChange={(e) => setShowSku(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Show SKU
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showPrice}
                    onChange={(e) => setShowPrice(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Show retail price
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCutGuides}
                    onChange={(e) => setShowCutGuides(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Show cut guides
                </label>
              </div>
            </CardContent>
          </Card>

          {/* Printing Shop Guide */}
          <Card className="border-amber-200 bg-amber-50/70">
            <CardContent className="p-4 text-xs text-amber-950 space-y-1.5">
              <p className="flex items-center gap-1.5 font-semibold">
                <Info className="h-4 w-4 text-amber-700" />
                Instructions for Local Printing Shop (Lahore)
              </p>
              <ul className="list-disc pl-4 space-y-1 leading-relaxed">
                <li>
                  Export the PDF above and send it via WhatsApp or USB to any print shop.
                </li>
                <li>
                  Ask for <strong>matte white adhesive sticker paper (A4)</strong> — glossy laminated labels can cause glare for barcode scanners.
                </li>
                <li>
                  Tell the operator to print at <strong>100% Actual Size (DO NOT Fit to Page)</strong>.
                </li>
                <li>
                  Test-scan <strong>1 label</strong> with your USB scanner before ordering bulk rolls.
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>

        {/* Right Physical A4 Preview */}
        <div className="xl:col-span-7">
          <Card className="overflow-hidden print:border-0 print:shadow-none print:rounded-none">
            <CardHeader className="no-print pb-3 flex flex-row items-center justify-between">
              <div>
                <CardTitle>3. A4 Sheet Preview</CardTitle>
                <CardDescription>
                  {customLayout.pageWidthMm}×{customLayout.pageHeightMm} mm sheet · {labelsPerPage} labels/page
                </CardDescription>
              </div>
              <Badge variant="accent">Page 1 of {totalPages}</Badge>
            </CardHeader>
            <CardContent className="bg-slate-200/70 p-4 overflow-x-auto print:bg-white print:p-0 print:overflow-visible">
              {flatStickers.length === 0 ? (
                <div className="flex h-80 flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-white text-center p-6">
                  <p className="text-sm font-semibold text-slate-700">
                    No labels selected yet
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Enter sticker quantities on the left to preview your print-ready A4 Code 128 sheet.
                  </p>
                </div>
              ) : (
                <div
                  className="label-print-sheet mx-auto bg-white shadow-md"
                  style={{
                    width: `${customLayout.pageWidthMm}mm`,
                    minHeight: `${customLayout.pageHeightMm}mm`,
                    paddingTop: `${customLayout.marginTopMm}mm`,
                    paddingLeft: `${customLayout.marginLeftMm}mm`,
                    zoom: 0.72,
                  }}
                >
                  <div
                    className="grid"
                    style={{
                      gridTemplateColumns: `repeat(${customLayout.columns}, ${customLayout.labelWidthMm}mm)`,
                      columnGap: `${customLayout.gapXMm}mm`,
                      rowGap: `${customLayout.gapYMm}mm`,
                    }}
                  >
                    {flatStickers.slice(0, labelsPerPage).map((p, idx) => (
                      <div
                        key={`${p.id}-${idx}`}
                        className="flex flex-col items-center justify-between overflow-hidden bg-white text-black"
                        style={{
                          width: `${customLayout.labelWidthMm}mm`,
                          height: `${customLayout.labelHeightMm}mm`,
                          padding: "1.8mm 2mm",
                          border: showCutGuides ? "0.2mm dashed #cbd5e1" : "none",
                        }}
                      >
                        <div className="w-full text-center leading-tight">
                          {showShopHeader && (
                            <p className="text-[7px] font-bold uppercase tracking-wider text-slate-600">
                              {settings.shop_name}
                            </p>
                          )}
                          <p className="truncate text-[9px] font-bold text-slate-900">
                            {p.name} ({p.size_spec})
                          </p>
                        </div>

                        <div className="flex w-full flex-1 items-center justify-center overflow-hidden">
                          <Code128Barcode
                            value={p.internal_barcode}
                            width={1.5}
                            height={Math.max(24, customLayout.labelHeightMm * 1.1)}
                            fontSize={10}
                            className="max-h-full max-w-full"
                          />
                        </div>

                        {(showSku || showPrice) && (
                          <div className="flex w-full items-center justify-between text-[7.5px] leading-none text-slate-800">
                            <span className="truncate font-mono">
                              {showSku ? `SKU: ${p.sku}` : ""}
                            </span>
                            <span className="font-bold tabular-nums">
                              {showPrice ? formatPKR(p.retail_price_paisa, { symbol: settings.currency_symbol }) : ""}
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function BarcodesPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading barcode designer...</div>}>
      <BarcodesContent />
    </Suspense>
  );
}

