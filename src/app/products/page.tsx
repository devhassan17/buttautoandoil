"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Archive,
  Barcode,
  Download,
  Edit3,
  FileDown,
  ImageDown,
  PackagePlus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import { adjustStock, toggleProductActive, upsertProduct } from "@/lib/repository";
import { formatPKR, paisaToInputString, pkrToPaisa } from "@/lib/money";
import {
  downloadCsv,
  generateNextInternalBarcode,
  generateNextSku,
} from "@/lib/utils";
import {
  LABEL_PRESETS,
  generateBarcodeLabelPdf,
  renderSingleStickerPng,
} from "@/lib/barcode-pdf";
import {
  productSchema,
  stockAdjustmentSchema,
  type ProductFormValues,
} from "@/lib/validators";
import { Code128Barcode } from "@/components/barcode/code128-barcode";
import {
  injectThermalPageSize,
  measureElementHeightMm,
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
import {
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/primitives";
import type { Product } from "@/types/database";

function ProductsContent() {
  const searchParams = useSearchParams();
  const { products, categories, suppliers, settings, refreshData } = useApp();

  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [stockFilter, setStockFilter] = useState(
    searchParams.get("filter") === "low" ? "low" : "active"
  );
  const [editing, setEditing] = useState<Product | null>(null);
  const [dialogOpen, setDialogOpen] = useState(searchParams.get("new") === "1");
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [csvDialogOpen, setCsvDialogOpen] = useState(false);
  const [barcodePreview, setBarcodePreview] = useState<Product | null>(null);
  const [stickerQty, setStickerQty] = useState(12);
  const [showStickerPrice, setShowStickerPrice] = useState(false);
  const [thermalWidth, setThermalWidth] = useState<58 | 80>(settings.receipt_paper_width);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setThermalWidth(settings.receipt_paper_width);
  }, [settings.receipt_paper_width]);

  function handleThermalBarcodePrint() {
    if (!barcodePreview || typeof window === "undefined") return;
    const printRoot = document.querySelector(".thermal-print-root") as HTMLElement | null;
    const target = (printRoot?.firstElementChild as HTMLElement | null) ?? printRoot;
    const heightMm = measureElementHeightMm(target, thermalWidth);
    const removePageStyle = injectThermalPageSize(thermalWidth, heightMm);
    document.body.classList.add("printing-receipt");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("printing-receipt");
      removePageStyle();
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    requestAnimationFrame(() => {
      window.print();
      setTimeout(cleanup, 3000);
    });
  }
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: "",
      brand: "",
      category_id: "",
      supplier_id: "",
      sku: "",
      internal_barcode: "",
      manufacturer_barcode: "",
      size_spec: "4L",
      unit: "Gallon",
      purchase_cost_pkr: 0,
      retail_price_pkr: 0,
      wholesale_price_pkr: "",
      stock_qty: 0,
      min_stock_threshold: settings.default_low_stock_threshold,
      image_url: "",
      is_active: true,
    },
  });

  const adjustForm = useForm({
    resolver: zodResolver(stockAdjustmentSchema),
    defaultValues: { product_id: "", quantity_delta: 0, reason: "" },
  });

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      openNewProduct();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (stockFilter === "active" && !p.is_active) return false;
      if (stockFilter === "archived" && p.is_active) return false;
      if (stockFilter === "low" && (!p.is_active || p.stock_qty > p.min_stock_threshold)) {
        return false;
      }
      if (stockFilter === "out" && (!p.is_active || p.stock_qty > 0)) return false;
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
  }, [products, query, categoryFilter, stockFilter]);

  function openBarcodeModal(p: Product) {
    setBarcodePreview(p);
    setStickerQty(Math.max(1, p.stock_qty > 0 ? p.stock_qty : 12));
  }

  function handleDownloadSinglePng(p: Product) {
    const dataUrl = renderSingleStickerPng(p, {
      shopName: settings.shop_name,
      currencySymbol: settings.currency_symbol,
      showPrice: showStickerPrice,
    });
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `${p.sku}-${p.internal_barcode}-sticker.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Downloaded sticker PNG for ${p.internal_barcode}.`);
  }

  function handleDownloadStickerPdf(p: Product, qty: number) {
    const safeQty = Math.max(1, Math.min(500, Math.trunc(qty || 1)));
    const pdf = generateBarcodeLabelPdf(
      [{ product: p, quantity: safeQty }],
      {
        preset: LABEL_PRESETS[0]!,
        showSku: true,
        showPrice: showStickerPrice,
        showCutGuides: true,
        shopHeader: settings.shop_name,
      }
    );
    pdf.save(`${p.sku}-${p.internal_barcode}-${safeQty}stickers.pdf`);
    toast.success(`Downloaded print-ready A4 sticker PDF (${safeQty} labels).`);
  }

  function openNewProduct() {
    setEditing(null);
    const nextBarcode = generateNextInternalBarcode(products.map((p) => p.internal_barcode));
    const nextSku = generateNextSku(products.map((p) => p.sku), "BAO", "4L");
    form.reset({
      name: "",
      brand: "",
      category_id: categories[0]?.id ?? "",
      supplier_id: suppliers[0]?.id ?? "",
      sku: nextSku,
      internal_barcode: nextBarcode,
      manufacturer_barcode: "",
      size_spec: "4L",
      unit: "Gallon",
      purchase_cost_pkr: 0,
      retail_price_pkr: 0,
      wholesale_price_pkr: "",
      stock_qty: 0,
      min_stock_threshold: settings.default_low_stock_threshold,
      image_url: "",
      is_active: true,
    });
    setDialogOpen(true);
  }

  function regenerateSku() {
    const brand = form.getValues("brand");
    const size = form.getValues("size_spec");
    const nextSku = generateNextSku(
      products.filter((p) => p.id !== editing?.id).map((p) => p.sku),
      brand,
      size
    );
    form.setValue("sku", nextSku, { shouldValidate: true });
  }

  function regenerateBarcode() {
    const nextBarcode = generateNextInternalBarcode(
      products.filter((p) => p.id !== editing?.id).map((p) => p.internal_barcode)
    );
    form.setValue("internal_barcode", nextBarcode, { shouldValidate: true });
  }

  function openEditProduct(p: Product) {
    setEditing(p);
    form.reset({
      name: p.name,
      brand: p.brand,
      category_id: p.category_id ?? "",
      supplier_id: p.supplier_id ?? "",
      sku: p.sku,
      internal_barcode: p.internal_barcode,
      manufacturer_barcode: p.manufacturer_barcode ?? "",
      size_spec: p.size_spec,
      unit: p.unit,
      purchase_cost_pkr: Number(paisaToInputString(p.purchase_cost_paisa)),
      retail_price_pkr: Number(paisaToInputString(p.retail_price_paisa)),
      wholesale_price_pkr:
        p.wholesale_price_paisa !== null ? Number(paisaToInputString(p.wholesale_price_paisa)) : "",
      stock_qty: p.stock_qty,
      min_stock_threshold: p.min_stock_threshold,
      image_url: p.image_url ?? "",
      is_active: p.is_active,
    });
    setDialogOpen(true);
  }

  async function onSubmitProduct(values: ProductFormValues) {
    setSaving(true);
    try {
      const saved = await upsertProduct({
        id: editing?.id,
        name: values.name,
        brand: values.brand,
        category_id: values.category_id || null,
        supplier_id: values.supplier_id || null,
        sku: values.sku.toUpperCase(),
        internal_barcode: values.internal_barcode.toUpperCase(),
        manufacturer_barcode: values.manufacturer_barcode?.trim() || null,
        size_spec: values.size_spec,
        unit: values.unit,
        purchase_cost_paisa: pkrToPaisa(values.purchase_cost_pkr),
        retail_price_paisa: pkrToPaisa(values.retail_price_pkr),
        wholesale_price_paisa:
          values.wholesale_price_pkr === "" || values.wholesale_price_pkr == null
            ? null
            : pkrToPaisa(values.wholesale_price_pkr),
        stock_qty: editing ? editing.stock_qty : values.stock_qty,
        min_stock_threshold: values.min_stock_threshold,
        image_url: values.image_url?.trim() || null,
        is_active: values.is_active,
      });
      await refreshData();
      setDialogOpen(false);
      if (editing) {
        toast.success("Product updated.");
      } else {
        toast.success("Product created with auto-generated SKU & barcode!");
        openBarcodeModal(saved);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save product.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(p: Product) {
    try {
      await toggleProductActive(p.id, !p.is_active);
      await refreshData();
      toast.success(p.is_active ? "Product archived." : "Product restored.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed.");
    }
  }

  async function onSubmitAdjustment(values: {
    product_id: string;
    quantity_delta: number;
    reason: string;
  }) {
    setSaving(true);
    try {
      await adjustStock(values);
      await refreshData();
      toast.success("Stock adjusted and recorded in immutable ledger.");
      setAdjustTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to adjust stock.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCsvUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      toast.error("CSV must contain a header row and at least one product row.");
      return;
    }

    const header = lines[0]!.split(",").map((h) => h.trim().toLowerCase());
    const idx = (name: string) => header.indexOf(name);
    const existingBarcodes = products.map((p) => p.internal_barcode);
    const existingSkus = products.map((p) => p.sku);
    let imported = 0;
    const errors: string[] = [];

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i]!.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const name = cols[idx("name")] ?? "";
      const brand = cols[idx("brand")] ?? "";
      const sizeSpec = cols[idx("size_spec")] || cols[idx("size")] || "1L";
      let sku = cols[idx("sku")] ?? "";
      if (!sku) {
        sku = generateNextSku(existingSkus, brand, sizeSpec);
      }
      existingSkus.push(sku);
      const costPkr = Number(cols[idx("purchase_cost_pkr")] || cols[idx("cost")] || 0);
      const pricePkr = Number(cols[idx("retail_price_pkr")] || cols[idx("price")] || 0);
      const stockQty = Number(cols[idx("stock_qty")] || cols[idx("stock")] || 0);
      let barcode = cols[idx("internal_barcode")] || cols[idx("barcode")] || "";
      if (!barcode) {
        barcode = generateNextInternalBarcode(existingBarcodes);
      }
      existingBarcodes.push(barcode);

      if (!name || !brand) {
        errors.push(`Row ${i + 1}: missing name or brand`);
        continue;
      }

      try {
        await upsertProduct({
          name,
          brand,
          category_id: categories[0]?.id ?? null,
          supplier_id: suppliers[0]?.id ?? null,
          sku: sku.toUpperCase(),
          internal_barcode: barcode.toUpperCase(),
          manufacturer_barcode: null,
          size_spec: sizeSpec,
          unit: "Unit",
          purchase_cost_paisa: pkrToPaisa(costPkr),
          retail_price_paisa: pkrToPaisa(pricePkr),
          wholesale_price_paisa: null,
          stock_qty: Math.max(0, Math.trunc(stockQty)),
          min_stock_threshold: settings.default_low_stock_threshold,
          image_url: null,
          is_active: true,
        });
        imported += 1;
      } catch (err) {
        errors.push(`Row ${i + 1} (${sku}): ${err instanceof Error ? err.message : "error"}`);
      }
    }

    await refreshData();
    if (fileInputRef.current) fileInputRef.current.value = "";
    setCsvDialogOpen(false);
    if (imported > 0) toast.success(`Imported ${imported} products from CSV.`);
    if (errors.length > 0) {
      toast.warning(`${errors.length} row(s) skipped: ${errors.slice(0, 2).join("; ")}`);
    }
  }

  function exportCatalogCsv() {
    downloadCsv(
      "butt-auto-oil-products.csv",
      [
        "name",
        "brand",
        "category",
        "sku",
        "internal_barcode",
        "manufacturer_barcode",
        "size_spec",
        "unit",
        "purchase_cost_pkr",
        "avg_cost_pkr",
        "retail_price_pkr",
        "stock_qty",
        "min_stock_threshold",
        "status",
      ],
      filtered.map((p) => [
        p.name,
        p.brand,
        p.category_name ?? "",
        p.sku,
        p.internal_barcode,
        p.manufacturer_barcode ?? "",
        p.size_spec,
        p.unit,
        paisaToInputString(p.purchase_cost_paisa),
        paisaToInputString(p.avg_cost_paisa),
        paisaToInputString(p.retail_price_paisa),
        p.stock_qty,
        p.min_stock_threshold,
        p.is_active ? "active" : "archived",
      ])
    );
    toast.success("Product catalog exported.");
  }

  const sym = settings.currency_symbol;

  return (
    <div className="space-y-5">
      <div className="no-print space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-brand-navy">Products Catalog</h1>
          <p className="text-sm text-muted-foreground">
            {products.filter((p) => p.is_active).length} active sellable SKUs · Separate sizes tracked independently
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={exportCatalogCsv}>
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => setCsvDialogOpen(true)}>
            <Upload className="h-4 w-4" />
            Import CSV
          </Button>
          <Button variant="accent" size="sm" onClick={openNewProduct}>
            <PackagePlus className="h-4 w-4" />
            Add Product
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by product name, brand, SKU, or barcode..."
              className="pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2 md:flex">
            <Select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="md:w-44"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value)}
              className="md:w-40"
            >
              <option value="active">Active Items</option>
              <option value="low">Low Stock</option>
              <option value="out">Out of Stock</option>
              <option value="archived">Archived</option>
              <option value="all">All Items</option>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Product Table */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>SKU / Barcode</TableHead>
                <TableHead>Size</TableHead>
                <TableHead className="text-right">Avg Cost</TableHead>
                <TableHead className="text-right">Retail Price</TableHead>
                <TableHead className="text-center">Stock</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                    No matching products found.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((p) => {
                  const isOut = p.stock_qty <= 0;
                  const isLow = !isOut && p.stock_qty <= p.min_stock_threshold;
                  return (
                    <TableRow key={p.id} className={!p.is_active ? "opacity-60" : undefined}>
                      <TableCell>
                        <p className="font-semibold text-brand-navy">{p.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {p.brand} · {p.category_name ?? "Uncategorized"}
                        </p>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        <p className="font-semibold text-slate-800">{p.internal_barcode}</p>
                        <p className="text-muted-foreground">{p.sku}</p>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{p.size_spec}</Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {formatPKR(p.avg_cost_paisa, { symbol: sym })}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatPKR(p.retail_price_paisa, { symbol: sym })}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge
                          variant={isOut ? "destructive" : isLow ? "warning" : "success"}
                          className="tabular-nums"
                        >
                          {p.stock_qty} {p.unit}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1 px-2 text-xs font-semibold"
                            title="Download barcode sticker"
                            onClick={() => openBarcodeModal(p)}
                          >
                            <Barcode className="h-3.5 w-3.5" />
                            Sticker
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Adjust stock"
                            onClick={() => {
                              setAdjustTarget(p);
                              adjustForm.reset({
                                product_id: p.id,
                                quantity_delta: 0,
                                reason: "",
                              });
                            }}
                          >
                            <SlidersHorizontal className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Edit product"
                            onClick={() => openEditProduct(p)}
                          >
                            <Edit3 className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title={p.is_active ? "Archive product" : "Restore product"}
                            onClick={() => handleToggleActive(p)}
                          >
                            {p.is_active ? (
                              <Archive className="h-4 w-4 text-slate-500" />
                            ) : (
                              <RotateCcw className="h-4 w-4 text-emerald-700" />
                            )}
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
      </div>

      {/* Add / Edit Product Dialog — Fast & Simple */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Product" : "Add New Product"}</DialogTitle>
            <DialogDescription>
              SKU and Code 128 barcode are generated automatically. After saving, you can immediately download the printable sticker.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={form.handleSubmit(onSubmitProduct)} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="name">Product Name *</Label>
              <Input id="name" autoFocus placeholder="e.g. Shell Helix HX7 5W-30" {...form.register("name")} />
              {form.formState.errors.name && (
                <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
              )}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="brand">Brand *</Label>
              <Input id="brand" placeholder="Tap a brand below or type..." {...form.register("brand")} />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {["Shell", "Total", "ZIC", "PSO", "Caltex", "Liqui Moly", "Kixx", "Guard"].map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => form.setValue("brand", b, { shouldValidate: true })}
                    className="rounded-full border bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:border-brand-amber hover:bg-amber-50"
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="size_spec">Pack Size *</Label>
              <Input id="size_spec" placeholder="1L, 3L, 4L, 5L" {...form.register("size_spec")} />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {[
                  ["500ml", "Bottle"],
                  ["1L", "Bottle"],
                  ["3L", "Gallon"],
                  ["4L", "Gallon"],
                  ["5L", "Can"],
                  ["Standard", "Piece"],
                ].map(([sz, unit]) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => {
                      form.setValue("size_spec", sz!, { shouldValidate: true });
                      form.setValue("unit", unit!, { shouldValidate: true });
                    }}
                    className="rounded border bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-brand-amber hover:bg-amber-50"
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="category_id">Category</Label>
              <Select id="category_id" {...form.register("category_id")}>
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="purchase_cost_pkr">Cost Price ({sym}) *</Label>
              <Input id="purchase_cost_pkr" type="number" step="0.01" className="text-base font-semibold tabular-nums" {...form.register("purchase_cost_pkr")} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="retail_price_pkr">Selling Price ({sym}) *</Label>
              <Input id="retail_price_pkr" type="number" step="0.01" className="text-base font-semibold tabular-nums" {...form.register("retail_price_pkr")} />
            </div>

            {/* Live profit estimate */}
            {(() => {
              const cost = Number(form.watch("purchase_cost_pkr") || 0);
              const price = Number(form.watch("retail_price_pkr") || 0);
              if (price <= 0) return null;
              const profit = price - cost;
              const pct = ((profit / price) * 100).toFixed(1);
              return (
                <div className="sm:col-span-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                  Profit per unit: {formatPKR(pkrToPaisa(profit), { symbol: sym })} ({pct}% margin)
                </div>
              );
            })()}

            {!editing && (
              <div className="space-y-1.5">
                <Label htmlFor="stock_qty">Starting Stock Qty</Label>
                <Input id="stock_qty" type="number" className="text-base font-semibold tabular-nums" {...form.register("stock_qty")} />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="unit">Unit</Label>
              <Input id="unit" placeholder="Gallon, Bottle, Piece" {...form.register("unit")} />
            </div>

            {/* Collapsible Optional / Auto-generated fields */}
            <details className="sm:col-span-2 rounded-lg border bg-slate-50/70 p-3">
              <summary className="cursor-pointer text-xs font-semibold text-slate-700 select-none">
                More Options &amp; Auto Codes{" "}
                <span className="font-mono font-normal text-slate-500">
                  (SKU: {form.watch("sku") || "auto"} · Barcode: {form.watch("internal_barcode") || "auto"})
                </span>
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="sku">SKU (Auto-generated) *</Label>
                    <button
                      type="button"
                      onClick={regenerateSku}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-amber-dark hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Regenerate
                    </button>
                  </div>
                  <Input id="sku" placeholder="BAO-4L-001" className="font-mono bg-white" {...form.register("sku")} />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="internal_barcode">Barcode Code 128 (Auto) *</Label>
                    {!editing && (
                      <button
                        type="button"
                        onClick={regenerateBarcode}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-amber-dark hover:underline"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Regenerate
                      </button>
                    )}
                  </div>
                  <Input id="internal_barcode" className="font-mono bg-white" {...form.register("internal_barcode")} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="manufacturer_barcode">Factory Barcode (Optional)</Label>
                  <Input
                    id="manufacturer_barcode"
                    className="font-mono bg-white"
                    placeholder="Scan if bottle already has one"
                    {...form.register("manufacturer_barcode")}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="supplier_id">Primary Supplier</Label>
                  <Select id="supplier_id" className="bg-white" {...form.register("supplier_id")}>
                    <option value="">None</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="wholesale_price_pkr">Wholesale Price ({sym})</Label>
                  <Input
                    id="wholesale_price_pkr"
                    type="number"
                    step="0.01"
                    className="bg-white"
                    placeholder="Optional"
                    {...form.register("wholesale_price_pkr")}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="min_stock_threshold">Low-Stock Alert At</Label>
                  <Input id="min_stock_threshold" type="number" className="bg-white" {...form.register("min_stock_threshold")} />
                </div>
              </div>
            </details>

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" size="lg" disabled={saving}>
                {saving ? "Saving..." : editing ? "Save Changes" : "Save & Get Barcode Sticker"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Stock Adjustment Dialog */}
      <Dialog open={!!adjustTarget} onOpenChange={(open) => !open && setAdjustTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Adjust Stock — {adjustTarget?.name}</DialogTitle>
            <DialogDescription>
              Current on-hand stock: <strong>{adjustTarget?.stock_qty}</strong>. Use positive numbers to add or negative numbers to deduct. A reason is mandatory for the audit ledger.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={adjustForm.handleSubmit(onSubmitAdjustment)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="quantity_delta">Quantity Change (+ / -)</Label>
              <Input id="quantity_delta" type="number" {...adjustForm.register("quantity_delta")} />
              {adjustForm.formState.errors.quantity_delta && (
                <p className="text-xs text-destructive">
                  {adjustForm.formState.errors.quantity_delta.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reason">Mandatory Reason *</Label>
              <Input
                id="reason"
                placeholder="e.g. Damaged seal, physical count correction, leaked can"
                {...adjustForm.register("reason")}
              />
              {adjustForm.formState.errors.reason && (
                <p className="text-xs text-destructive">
                  {adjustForm.formState.errors.reason.message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjustTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={saving}>
                Record Adjustment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Barcode Sticker Download Dialog */}
      <Dialog open={!!barcodePreview} onOpenChange={(open) => !open && setBarcodePreview(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{barcodePreview?.name}</DialogTitle>
            <DialogDescription>
              {barcodePreview?.brand} · {barcodePreview?.size_spec} · SKU: <span className="font-mono font-semibold">{barcodePreview?.sku}</span>
            </DialogDescription>
          </DialogHeader>
          {barcodePreview && (
            <div className="space-y-4">
              <div className="flex flex-col items-center rounded-lg border-2 border-dashed border-slate-300 bg-white p-4 text-center">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  {settings.shop_name}
                </p>
                <p className="mt-0.5 text-sm font-bold text-brand-navy">
                  {barcodePreview.name} ({barcodePreview.size_spec})
                </p>
                <Code128Barcode value={barcodePreview.internal_barcode} width={2} height={64} />
                <div
                  className={`mt-1.5 flex w-full items-center text-xs font-semibold text-slate-700 ${
                    showStickerPrice ? "justify-between" : "justify-center"
                  }`}
                >
                  <span className="font-mono">SKU: {barcodePreview.sku}</span>
                  {showStickerPrice && (
                    <span className="tabular-nums text-brand-navy">
                      {formatPKR(barcodePreview.retail_price_paisa, { symbol: sym })}
                    </span>
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2 rounded-md border bg-slate-50 px-3 py-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={showStickerPrice}
                  onChange={(e) => setShowStickerPrice(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span>
                  <strong>Show price on sticker</strong>
                  <span className="block text-[11px] text-muted-foreground">
                    Recommended <strong>OFF</strong> — if the price changes later, old stickers still scan at the new price from POS.
                  </span>
                </span>
              </label>

              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <Label htmlFor="quick-sticker-qty">Number of Stickers</Label>
                  <Input
                    id="quick-sticker-qty"
                    type="number"
                    min={1}
                    max={500}
                    value={stickerQty}
                    onChange={(e) => setStickerQty(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                    className="tabular-nums font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Thermal Roll</Label>
                  <div className="flex rounded-md border bg-slate-50 p-0.5">
                    <button
                      type="button"
                      onClick={() => setThermalWidth(58)}
                      className={`rounded px-2.5 py-2 text-xs font-bold transition ${
                        thermalWidth === 58
                          ? "bg-brand-navy text-white shadow-sm"
                          : "text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      58mm
                    </button>
                    <button
                      type="button"
                      onClick={() => setThermalWidth(80)}
                      className={`rounded px-2.5 py-2 text-xs font-bold transition ${
                        thermalWidth === 80
                          ? "bg-brand-navy text-white shadow-sm"
                          : "text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      80mm
                    </button>
                  </div>
                </div>
              </div>

              <Button
                type="button"
                size="lg"
                onClick={handleThermalBarcodePrint}
                className="w-full bg-emerald-600 text-white hover:bg-emerald-700 font-bold"
              >
                <Printer className="h-5 w-5 shrink-0" />
                Print on Thermal Printer ({stickerQty} · {thermalWidth}mm)
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="accent"
                  onClick={() => handleDownloadStickerPdf(barcodePreview, stickerQty)}
                >
                  <FileDown className="h-4 w-4 shrink-0" />
                  Download A4 PDF
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleDownloadSinglePng(barcodePreview)}
                >
                  <ImageDown className="h-4 w-4 shrink-0" />
                  Download PNG
                </Button>
              </div>

              <Button asChild variant="outline" size="sm" className="w-full">
                <Link href={`/barcodes?product=${barcodePreview.id}`}>
                  Mix Multiple Products on A4 Sheet
                </Link>
              </Button>

              <p className="text-[11px] leading-snug text-muted-foreground">
                For <strong>thermal printing</strong>, select your {thermalWidth}mm printer and set{" "}
                <strong>Margins: None</strong>, <strong>Scale: 100%</strong>. For a print shop, send the{" "}
                <strong>A4 PDF</strong> for matte white adhesive sticker paper.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Hidden dedicated thermal barcode print container (only visible during window.print()) */}
      {barcodePreview && (
        <div className="hidden thermal-print-root">
          <div
            className={
              thermalWidth === 58
                ? "thermal-receipt-58 mx-auto bg-white text-black"
                : "thermal-receipt-80 mx-auto bg-white text-black"
            }
          >
            {Array.from({ length: Math.max(1, Math.min(500, stickerQty)) }).map((_, idx) => (
              <div
                key={idx}
                className="flex flex-col items-center justify-center border-b border-dashed border-black py-2.5 text-center"
                style={{ pageBreakInside: "avoid", breakInside: "avoid" }}
              >
                <p className={thermalWidth === 58 ? "text-[9px] font-black uppercase tracking-wider" : "text-[10.5px] font-black uppercase tracking-wider"}>
                  {settings.shop_name}
                </p>
                <p className={thermalWidth === 58 ? "text-[10.5px] font-bold leading-tight mb-0.5" : "text-[12px] font-bold leading-tight mb-1"}>
                  {barcodePreview.name} ({barcodePreview.size_spec})
                </p>
                <Code128Barcode
                  value={barcodePreview.internal_barcode}
                  width={thermalWidth === 58 ? 1.6 : 2}
                  height={thermalWidth === 58 ? 46 : 58}
                  fontSize={thermalWidth === 58 ? 11 : 13}
                  className="max-w-full"
                />
                <div
                  className={`mt-1 flex w-full items-center px-1 font-mono text-[10px] font-bold ${
                    showStickerPrice ? "justify-between" : "justify-center"
                  }`}
                >
                  <span>SKU: {barcodePreview.sku}</span>
                  {showStickerPrice && (
                    <span className="font-sans font-black">
                      {formatPKR(barcodePreview.retail_price_paisa, { symbol: sym })}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* CSV Bulk Import Dialog */}
      <Dialog open={csvDialogOpen} onOpenChange={setCsvDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bulk Import Products from CSV</DialogTitle>
            <DialogDescription>
              Upload a CSV file with headers: <code className="font-mono text-xs">name,brand,sku,size_spec,purchase_cost_pkr,retail_price_pkr,stock_qty,internal_barcode</code>. Missing barcodes are auto-generated; duplicates are rejected safely.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvUpload}
              className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-navy file:px-4 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-slate-800"
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading catalog...</div>}>
      <ProductsContent />
    </Suspense>
  );
}

