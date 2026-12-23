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
 * Clean thermal receipt template for both 58mm and 80mm printers.
 * Print rules in globals.css ensure only this block prints cleanly.
 */
export function ThermalReceipt({ sale, settings, paperWidth }: ThermalReceiptProps) {
  const width = paperWidth ?? settings.receipt_paper_width ?? 80;
  const is58 = width === 58;

  return (
    <div
      className={
        is58
          ? "thermal-receipt-58 mx-auto w-[220px] bg-white p-3 font-mono text-[10px] leading-tight text-black border border-dashed border-slate-300"
          : "thermal-receipt-80 mx-auto w-[300px] bg-white p-4 font-mono text-[11px] leading-snug text-black border border-dashed border-slate-300"
      }
    >
      {/* Shop Header */}
      <div className="text-center border-b border-dashed border-black pb-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/logo.png"
          alt={settings.shop_name}
          className={
            is58
              ? "mx-auto mb-1 h-12 w-auto object-contain grayscale contrast-150"
              : "mx-auto mb-1.5 h-16 w-auto object-contain grayscale contrast-150"
          }
        />
        <p className={is58 ? "text-xs font-bold uppercase" : "text-sm font-bold uppercase"}>
          {settings.shop_name}
        </p>
        <p className="text-[9px] text-neutral-700">{settings.address}</p>
        <p className="text-[9px]">Tel: {settings.phone}</p>
        <p className="text-[9px]">Email: buttautooil@gmail.com</p>
      </div>

      {/* Receipt Metadata */}
      <div className="border-b border-dashed border-black py-1.5 space-y-0.5 text-[10px]">
        <div className="flex justify-between">
          <span>Receipt:</span>
          <span className="font-bold">{sale.receipt_number}</span>
        </div>
        <div className="flex justify-between">
          <span>Date (PKT):</span>
          <span>{formatPKTDateTime(sale.created_at)}</span>
        </div>
        <div className="flex justify-between">
          <span>Served by:</span>
          <span>{sale.cashier_name_snapshot}</span>
        </div>
        {sale.customer_name_snapshot && (
          <div className="flex justify-between">
            <span>Customer:</span>
            <span className="font-semibold">{sale.customer_name_snapshot}</span>
          </div>
        )}
        {sale.status === "refunded" && (
          <div className="mt-1 border border-black py-0.5 text-center font-bold uppercase">
            *** REFUNDED ***
          </div>
        )}
      </div>

      {/* Line Items */}
      <div className="border-b border-dashed border-black py-1.5">
        <div className="flex justify-between font-bold border-b border-black pb-0.5 mb-1">
          <span>ITEM</span>
          <span>TOTAL</span>
        </div>
        <div className="space-y-1.5">
          {(sale.items ?? []).map((item) => (
            <div key={item.id}>
              <p className="font-semibold leading-tight">
                {item.product_name_snapshot} ({item.size_snapshot})
              </p>
              <div className="flex justify-between text-[9.5px]">
                <span>
                  {item.quantity} × {formatPKR(item.unit_price_paisa, { symbol: settings.currency_symbol })}
                  {item.line_discount_paisa > 0
                    ? ` (-${formatPKR(item.line_discount_paisa, { symbol: settings.currency_symbol })})`
                    : ""}
                </span>
                <span className="font-semibold tabular-nums">
                  {formatPKR(item.line_total_paisa, { symbol: settings.currency_symbol })}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Totals */}
      <div className="border-b border-dashed border-black py-1.5 space-y-0.5 tabular-nums">
        <div className="flex justify-between">
          <span>Subtotal:</span>
          <span>{formatPKR(sale.subtotal_paisa, { symbol: settings.currency_symbol })}</span>
        </div>
        {sale.discount_paisa > 0 && (
          <div className="flex justify-between">
            <span>Discount:</span>
            <span>-{formatPKR(sale.discount_paisa, { symbol: settings.currency_symbol })}</span>
          </div>
        )}
        {sale.tax_paisa > 0 && (
          <div className="flex justify-between">
            <span>Tax:</span>
            <span>{formatPKR(sale.tax_paisa, { symbol: settings.currency_symbol })}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-black pt-1 text-xs font-bold">
          <span>GRAND TOTAL:</span>
          <span>{formatPKR(sale.total_paisa, { symbol: settings.currency_symbol })}</span>
        </div>
      </div>

      {/* Payment Details */}
      <div className="border-b border-dashed border-black py-1.5 space-y-0.5 tabular-nums text-[10px]">
        <div className="flex justify-between uppercase">
          <span>Payment:</span>
          <span className="font-bold">{sale.payment_method}</span>
        </div>
        {sale.paid_paisa > 0 && (
          <div className="flex justify-between">
            <span>Amount Received:</span>
            <span>
              {formatPKR(sale.tendered_paisa ?? sale.paid_paisa + sale.change_paisa, {
                symbol: settings.currency_symbol,
              })}
            </span>
          </div>
        )}
        {sale.change_paisa > 0 && (
          <div className="flex justify-between font-semibold">
            <span>Change Due:</span>
            <span>{formatPKR(sale.change_paisa, { symbol: settings.currency_symbol })}</span>
          </div>
        )}
        {sale.credit_due_paisa > 0 && (
          <div className="flex justify-between font-bold">
            <span>Added to Credit:</span>
            <span>{formatPKR(sale.credit_due_paisa, { symbol: settings.currency_symbol })}</span>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="pt-2 text-center text-[9px]">
        <p>{settings.receipt_footer}</p>
        <p className="mt-1 font-bold uppercase">Butt Auto & Oil · Lahore</p>
      </div>
    </div>
  );
}

/**
 * Triggers clean browser print dialog for thermal receipt without duplicating sales.
 */
export function printThermalReceipt() {
  if (typeof window === "undefined") return;
  document.body.classList.add("printing-receipt");
  const cleanup = () => {
    document.body.classList.remove("printing-receipt");
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  requestAnimationFrame(() => {
    window.print();
    // Fallback cleanup in case afterprint doesn't fire in some browsers
    setTimeout(cleanup, 1500);
  });
}

