"use client";

import React from "react";
import { formatPKR } from "@/lib/money";
import { formatPKTDateTime } from "@/lib/timezone";
import type { AppSettings, Sale } from "@/types/database";

interface ThermalReceiptProps {
  sale: Sale;
  settings: AppSettings;
  paperWidth?: 58 | 80;
}

/**
 * High-contrast thermal receipt template tuned specifically for 58mm (48mm printable)
 * and 80mm (70–72mm printable, e.g. Bixolon SRP-302 / 330 / 350, Epson TM-T20/T88, Xprinter).
 * Uses pure #000 black text and crisp borders for sharp 203 dpi output.
 */
export function ThermalReceipt({ sale, settings, paperWidth }: ThermalReceiptProps) {
  const width = paperWidth ?? settings.receipt_paper_width ?? 80;
  const is58 = width === 58;

  return (
    <div
      className={
        is58
          ? "thermal-receipt-58 mx-auto w-[210px] bg-white p-2 font-sans text-[10px] leading-snug text-black border border-dashed border-slate-300"
          : "thermal-receipt-80 mx-auto w-[290px] bg-white p-3 font-sans text-[12px] leading-snug text-black border border-dashed border-slate-300"
      }
      style={{ color: "#000000", backgroundColor: "#FFFFFF" }}
    >
      {/* Shop Header */}
      <div className="text-center border-b-2 border-black pb-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/logo.png"
          alt={settings.shop_name}
          className={
            is58
              ? "mx-auto mb-1 h-10 w-auto object-contain grayscale contrast-[3] brightness-125 mix-blend-multiply"
              : "mx-auto mb-1.5 h-14 w-auto object-contain grayscale contrast-[3] brightness-125 mix-blend-multiply"
          }
        />
        <p className={is58 ? "text-[13px] font-black uppercase tracking-tight" : "text-[16px] font-black uppercase tracking-tight"}>
          {settings.shop_name}
        </p>
        <p className={is58 ? "text-[9px] font-medium leading-tight mt-0.5" : "text-[10.5px] font-medium leading-tight mt-0.5"}>
          {settings.address}
        </p>
        <p className={is58 ? "text-[9.5px] font-bold mt-0.5" : "text-[11px] font-bold mt-0.5"}>
          Tel: {settings.phone}
        </p>
        <p className={is58 ? "text-[9px] font-medium" : "text-[10.5px] font-medium"}>
          buttautooil@gmail.com
        </p>
      </div>

      {/* Receipt Metadata */}
      <div className="border-b border-dashed border-black py-1.5 space-y-0.5">
        <div className="flex justify-between gap-2">
          <span className="font-medium">Receipt #:</span>
          <span className="font-mono font-bold text-right">{sale.receipt_number}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="font-medium">Date:</span>
          <span className="font-semibold text-right">{formatPKTDateTime(sale.created_at)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="font-medium">Served by:</span>
          <span className="font-semibold text-right">{sale.cashier_name_snapshot}</span>
        </div>
        {sale.customer_name_snapshot && (
          <div className="flex justify-between gap-2">
            <span className="font-medium">Customer:</span>
            <span className="font-bold text-right">{sale.customer_name_snapshot}</span>
          </div>
        )}
        {sale.status === "refunded" && (
          <div className="mt-1 border-2 border-black py-0.5 text-center font-black uppercase">
            *** REFUNDED ***
          </div>
        )}
      </div>

      {/* Line Items */}
      <div className="border-b-2 border-black py-1.5">
        <div className="flex justify-between font-black border-b border-black pb-1 mb-1.5 uppercase text-[10.5px]">
          <span>Item</span>
          <span>Total</span>
        </div>
        <div className="space-y-2">
          {(sale.items ?? []).map((item) => (
            <div key={item.id}>
              <p className="font-bold leading-tight">
                {item.product_name_snapshot}{" "}
                <span className="font-semibold">({item.size_snapshot})</span>
              </p>
              <div className="flex justify-between gap-2 mt-0.5 tabular-nums">
                <span className="font-medium">
                  {item.quantity} × {formatPKR(item.unit_price_paisa, { symbol: settings.currency_symbol })}
                  {item.line_discount_paisa > 0
                    ? ` (-${formatPKR(item.line_discount_paisa, { symbol: settings.currency_symbol })})`
                    : ""}
                </span>
                <span className="font-bold shrink-0">
                  {formatPKR(item.line_total_paisa, { symbol: settings.currency_symbol })}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Totals */}
      <div className="border-b border-dashed border-black py-1.5 space-y-1 tabular-nums">
        <div className="flex justify-between">
          <span className="font-medium">Subtotal</span>
          <span className="font-semibold">
            {formatPKR(sale.subtotal_paisa, { symbol: settings.currency_symbol })}
          </span>
        </div>
        {sale.discount_paisa > 0 && (
          <div className="flex justify-between">
            <span className="font-medium">Discount</span>
            <span className="font-bold">
              -{formatPKR(sale.discount_paisa, { symbol: settings.currency_symbol })}
            </span>
          </div>
        )}
        {sale.tax_paisa > 0 && (
          <div className="flex justify-between">
            <span className="font-medium">Tax</span>
            <span className="font-semibold">
              {formatPKR(sale.tax_paisa, { symbol: settings.currency_symbol })}
            </span>
          </div>
        )}
        <div className={is58 ? "flex justify-between border-t-2 border-black pt-1 text-[13px] font-black" : "flex justify-between border-t-2 border-black pt-1.5 text-[15px] font-black"}>
          <span>TOTAL</span>
          <span>{formatPKR(sale.total_paisa, { symbol: settings.currency_symbol })}</span>
        </div>
      </div>

      {/* Payment Details */}
      <div className="border-b border-dashed border-black py-1.5 space-y-0.5 tabular-nums">
        <div className="flex justify-between uppercase">
          <span className="font-medium">Payment</span>
          <span className="font-bold">{sale.payment_method}</span>
        </div>
        {sale.paid_paisa > 0 && (
          <div className="flex justify-between">
            <span className="font-medium">Cash Received</span>
            <span className="font-semibold">
              {formatPKR(sale.tendered_paisa ?? sale.paid_paisa + sale.change_paisa, {
                symbol: settings.currency_symbol,
              })}
            </span>
          </div>
        )}
        {sale.change_paisa > 0 && (
          <div className="flex justify-between font-bold">
            <span>Change Back</span>
            <span>{formatPKR(sale.change_paisa, { symbol: settings.currency_symbol })}</span>
          </div>
        )}
        {sale.credit_due_paisa > 0 && (
          <div className="flex justify-between font-black">
            <span>Udhar / Credit</span>
            <span>{formatPKR(sale.credit_due_paisa, { symbol: settings.currency_symbol })}</span>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="pt-2 pb-1 text-center leading-tight">
        <p className={is58 ? "text-[9px] font-medium" : "text-[10.5px] font-medium"}>
          {settings.receipt_footer}
        </p>
        <p
          dir="rtl"
          lang="ur"
          className={
            is58
              ? "mt-1.5 text-[10px] font-bold leading-relaxed"
              : "mt-1.5 text-[12px] font-bold leading-relaxed"
          }
        >
          خریدہ ہوا مال واپس یا تبدیل نہیں ہوگا، برائے مہربانی بحث مت کریں۔
        </p>
        <p className="mt-1.5 text-[10px] font-black uppercase">
          Butt Auto &amp; Oil · Lahore
        </p>
      </div>
    </div>
  );
}

/**
 * Measures the true rendered height of a hidden thermal print element in millimeters
 * (96 CSS px = 25.4 mm) so @page gets an exact height instead of falling back to 297mm A4!
 */
export function measureElementHeightMm(
  el: HTMLElement | null,
  paperWidth: 58 | 80
): number | null {
  if (!el || typeof window === "undefined") return null;
  const targetWidthMm = paperWidth === 58 ? 48 : 70;
  const prevCss = el.style.cssText;
  el.style.cssText = [
    "display: block !important",
    "visibility: hidden !important",
    "position: fixed !important",
    "left: -9999px !important",
    "top: 0 !important",
    `width: ${targetWidthMm}mm !important`,
    "height: auto !important",
    "margin: 0 !important",
    "padding: 0 !important",
  ].join("; ");

  const pxHeight = el.getBoundingClientRect().height || el.scrollHeight;
  el.style.cssText = prevCss;

  if (!pxHeight || pxHeight <= 0) return null;
  // Convert 96dpi CSS px -> mm + tiny 6mm feed/cutter clearance (no giant blank paper!)
  return Math.max(30, Math.ceil((pxHeight * 25.4) / 96) + 6);
}

/**
 * Injects an exact @page { size: <width>mm <height>mm; margin: 0; } rule so Chrome
 * and the Bixolon SRP-302 stop feeding immediately after the receipt content ends.
 */
export function injectThermalPageSize(
  paperWidth: 58 | 80,
  heightMm?: number | null
): () => void {
  const id = "bao-dynamic-thermal-page";
  const prev = document.getElementById(id);
  if (prev) prev.remove();

  const sizeValue =
    heightMm && heightMm > 0 ? `${paperWidth}mm ${heightMm}mm` : `${paperWidth}mm auto`;

  const style = document.createElement("style");
  style.id = id;
  style.textContent = `@media print { @page { size: ${sizeValue}; margin: 0mm !important; } }`;
  document.head.appendChild(style);

  return () => {
    style.remove();
  };
}

/**
 * Triggers clean browser print dialog sized tightly to the actual receipt height
 * on 58mm or 80mm thermal rolls (e.g. Bixolon SRP-302). Does NOT duplicate sales.
 */
export function printThermalReceipt(paperWidth: 58 | 80 = 80) {
  if (typeof window === "undefined") return;
  const printRoot = document.querySelector(".thermal-print-root") as HTMLElement | null;
  const target = (printRoot?.firstElementChild as HTMLElement | null) ?? printRoot;
  const heightMm = measureElementHeightMm(target, paperWidth);
  const removePageStyle = injectThermalPageSize(paperWidth, heightMm);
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
    // Fallback cleanup in case afterprint doesn't fire in some browsers
    setTimeout(cleanup, 3000);
  });
}
