import JsBarcode from "jsbarcode";
import { jsPDF } from "jspdf";
import { formatPKR } from "./money";
import type { Product } from "@/types/database";

export interface LabelSheetPreset {
  id: string;
  name: string;
  description: string;
  pageWidthMm: number;
  pageHeightMm: number;
  labelWidthMm: number;
  labelHeightMm: number;
  columns: number;
  rows: number;
  marginTopMm: number;
  marginLeftMm: number;
  gapXMm: number;
  gapYMm: number;
}

export const LABEL_PRESETS: LabelSheetPreset[] = [
  {
    id: "a4-3x8",
    name: "A4 — 24 Labels (3 × 8)",
    description: "63.5 × 33.9 mm — Ideal for 1L & 4L oil bottles",
    pageWidthMm: 210,
    pageHeightMm: 297,
    labelWidthMm: 63.5,
    labelHeightMm: 33.9,
    columns: 3,
    rows: 8,
    marginTopMm: 12.9,
    marginLeftMm: 7.2,
    gapXMm: 2.5,
    gapYMm: 0,
  },
  {
    id: "a4-4x10",
    name: "A4 — 40 Labels (4 × 10)",
    description: "48 × 26 mm — Compact stickers for filters & brake fluid",
    pageWidthMm: 210,
    pageHeightMm: 297,
    labelWidthMm: 48,
    labelHeightMm: 26,
    columns: 4,
    rows: 10,
    marginTopMm: 13.5,
    marginLeftMm: 6,
    gapXMm: 2,
    gapYMm: 1,
  },
  {
    id: "a4-2x5",
    name: "A4 — 10 Large Labels (2 × 5)",
    description: "96 × 52 mm — Heavy-duty shelf & 5L drum labels",
    pageWidthMm: 210,
    pageHeightMm: 297,
    labelWidthMm: 96,
    labelHeightMm: 52,
    columns: 2,
    rows: 5,
    marginTopMm: 12.5,
    marginLeftMm: 7,
    gapXMm: 4,
    gapYMm: 3,
  },
  {
    id: "a4-3x7",
    name: "A4 — 21 Labels (3 × 7)",
    description: "63.5 × 38.1 mm — Standard commercial A4 sticker sheet",
    pageWidthMm: 210,
    pageHeightMm: 297,
    labelWidthMm: 63.5,
    labelHeightMm: 38.1,
    columns: 3,
    rows: 7,
    marginTopMm: 15.1,
    marginLeftMm: 7.2,
    gapXMm: 2.5,
    gapYMm: 0,
  },
];

export interface LabelPrintItem {
  product: Product;
  quantity: number;
}

export interface LabelExportOptions {
  preset: LabelSheetPreset;
  showSku: boolean;
  showPrice: boolean;
  showCutGuides: boolean;
  shopHeader?: string;
}

/**
 * Generates a crisp high-resolution PNG data URL of a Code 128 barcode
 * using the exact value stored in the product database.
 */
export function renderCode128Png(value: string): string {
  const canvas = document.createElement("canvas");
  JsBarcode(canvas, value, {
    format: "CODE128",
    width: 3,
    height: 90,
    displayValue: true,
    font: "monospace",
    fontSize: 18,
    textMargin: 4,
    margin: 10, // Required quiet zone for reliable scanning
    background: "#FFFFFF",
    lineColor: "#000000",
  });
  return canvas.toDataURL("image/png");
}

/**
 * Generates a print-ready high-resolution single sticker PNG (600 x 320 px)
 * containing shop name, product name + size, Code 128 barcode, SKU, and PKR price.
 */
export function renderSingleStickerPng(
  product: Product,
  options: { shopName?: string; currencySymbol?: string; showPrice?: boolean } = {}
): string {
  const { shopName = "Butt Auto & Oil", currencySymbol = "Rs.", showPrice = false } = options;
  const w = 640;
  const h = 340;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return renderCode128Png(product.internal_barcode);

  // Pure white sticker background + subtle cut border
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.setLineDash([]);

  // Header: shop name
  ctx.fillStyle = "#475569";
  ctx.font = "bold 18px system-ui, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(shopName.toUpperCase(), w / 2, 34);

  // Product title + size
  ctx.fillStyle = "#0F172A";
  ctx.font = "bold 24px system-ui, Arial, sans-serif";
  const title = `${product.name} (${product.size_spec})`;
  const clipped = title.length > 36 ? `${title.slice(0, 33)}...` : title;
  ctx.fillText(clipped, w / 2, 68);

  // Barcode drawn to temporary canvas for crisp scaling
  const bcCanvas = document.createElement("canvas");
  JsBarcode(bcCanvas, product.internal_barcode, {
    format: "CODE128",
    width: 3,
    height: 110,
    displayValue: true,
    font: "monospace",
    fontSize: 22,
    textMargin: 6,
    margin: 12,
    background: "#FFFFFF",
    lineColor: "#000000",
  });

  const maxBcW = w - 48;
  const maxBcH = 185;
  const scale = Math.min(maxBcW / bcCanvas.width, maxBcH / bcCanvas.height);
  const drawW = bcCanvas.width * scale;
  const drawH = bcCanvas.height * scale;
  ctx.drawImage(bcCanvas, (w - drawW) / 2, 86, drawW, drawH);

  // Footer: SKU (and optional price)
  ctx.font = "bold 20px monospace";
  ctx.fillStyle = "#334155";
  if (showPrice) {
    ctx.textAlign = "left";
    ctx.fillText(`SKU: ${product.sku}`, 26, h - 22);

    ctx.font = "bold 24px system-ui, Arial, sans-serif";
    ctx.fillStyle = "#0F172A";
    ctx.textAlign = "right";
    ctx.fillText(formatPKR(product.retail_price_paisa, { symbol: currencySymbol }), w - 26, h - 20);
  } else {
    ctx.textAlign = "center";
    ctx.fillText(`SKU: ${product.sku}`, w / 2, h - 22);
  }

  return canvas.toDataURL("image/png");
}

function truncateText(pdf: jsPDF, text: string, maxWidthMm: number): string {
  if (pdf.getTextWidth(text) <= maxWidthMm) return text;
  let trimmed = text;
  while (trimmed.length > 3 && pdf.getTextWidth(`${trimmed}...`) > maxWidthMm) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}...`;
}

/**
 * Generates a print-ready A4 PDF barcode label sheet with exact physical millimeter dimensions
 * suitable for handing directly to an external printing shop on sticker paper.
 */
export function generateBarcodeLabelPdf(
  items: LabelPrintItem[],
  options: LabelExportOptions
): jsPDF {
  const { preset, showSku, showPrice, showCutGuides, shopHeader } = options;
  const pdf = new jsPDF({
    orientation: preset.pageWidthMm > preset.pageHeightMm ? "landscape" : "portrait",
    unit: "mm",
    format: [preset.pageWidthMm, preset.pageHeightMm],
    compress: true,
  });

  // Expand items into individual stickers
  const stickers: Product[] = [];
  for (const item of items) {
    const qty = Math.max(0, Math.trunc(item.quantity));
    for (let i = 0; i < qty; i++) {
      stickers.push(item.product);
    }
  }

  // Cache rendered barcode PNG per barcode value
  const barcodeCache = new Map<string, string>();
  const labelsPerPage = Math.max(1, preset.columns * preset.rows);

  stickers.forEach((product, idx) => {
    const pageIndex = Math.floor(idx / labelsPerPage);
    const posOnPage = idx % labelsPerPage;
    if (idx > 0 && posOnPage === 0) {
      pdf.addPage([preset.pageWidthMm, preset.pageHeightMm]);
    }

    const col = posOnPage % preset.columns;
    const row = Math.floor(posOnPage / preset.columns);

    const x = preset.marginLeftMm + col * (preset.labelWidthMm + preset.gapXMm);
    const y = preset.marginTopMm + row * (preset.labelHeightMm + preset.gapYMm);
    const w = preset.labelWidthMm;
    const h = preset.labelHeightMm;
    const padX = Math.min(2.5, w * 0.05);
    const innerW = w - padX * 2;

    // White sticker background
    pdf.setFillColor(255, 255, 255);
    pdf.rect(x, y, w, h, "F");

    // Optional light cut guide border for printing shop trimming
    if (showCutGuides) {
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.15);
      pdf.setLineDashPattern([1, 1], 0);
      pdf.rect(x, y, w, h, "S");
      pdf.setLineDashPattern([], 0);
    }

    let cursorY = y + Math.max(2.8, h * 0.11);

    // Optional subtle shop name header
    if (shopHeader && h >= 28) {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(Math.min(6, h * 0.18));
      pdf.setTextColor(71, 85, 105);
      pdf.text(shopHeader.toUpperCase(), x + w / 2, cursorY, { align: "center" });
      cursorY += Math.max(2.7, h * 0.09);
    }

    // Product name + size
    const titleSize = Math.min(8, Math.max(5.5, h * 0.21));
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(titleSize);
    pdf.setTextColor(15, 23, 42);
    const fullName = `${product.name} (${product.size_spec})`;
    const lineText = truncateText(pdf, fullName, innerW);
    pdf.text(lineText, x + w / 2, cursorY, { align: "center" });
    cursorY += Math.max(1.2, h * 0.04);

    // Barcode image (exact internal_barcode value)
    let png = barcodeCache.get(product.internal_barcode);
    if (!png) {
      png = renderCode128Png(product.internal_barcode);
      barcodeCache.set(product.internal_barcode, png);
    }

    const bottomMetaHeight = showSku || showPrice ? Math.max(3.6, h * 0.14) : 1.5;
    const availableBarcodeH = Math.max(8, y + h - cursorY - bottomMetaHeight - 0.8);
    const barcodeW = Math.min(innerW, Math.max(24, w * 0.9));
    const barcodeX = x + (w - barcodeW) / 2;

    pdf.addImage(png, "PNG", barcodeX, cursorY, barcodeW, availableBarcodeH, undefined, "FAST");

    // Bottom metadata line (SKU and/or Price)
    if (showSku || showPrice) {
      const metaY = y + h - Math.max(1.8, h * 0.06);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(Math.min(6.5, Math.max(4.8, h * 0.17)));
      pdf.setTextColor(30, 41, 59);
      if (showSku && showPrice) {
        pdf.text(truncateText(pdf, `SKU: ${product.sku}`, innerW * 0.56), x + padX, metaY, {
          align: "left",
        });
        pdf.setFont("helvetica", "bold");
        pdf.text(formatPKR(product.retail_price_paisa), x + w - padX, metaY, { align: "right" });
      } else if (showSku) {
        pdf.text(truncateText(pdf, `SKU: ${product.sku}`, innerW), x + w / 2, metaY, {
          align: "center",
        });
      } else if (showPrice) {
        pdf.setFont("helvetica", "bold");
        pdf.text(formatPKR(product.retail_price_paisa), x + w / 2, metaY, { align: "center" });
      }
    }

    void pageIndex;
  });

  return pdf;
}

