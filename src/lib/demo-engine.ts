/**
 * Pure business-logic engine mirroring PostgreSQL RPC semantics.
 * Used for:
 *  1. Local Demo Mode (when Supabase env vars are not configured yet)
 *  2. Deterministic unit & integration testing of checkout, idempotency,
 *     weighted-average costing, offline conflict detection, and credit ledgers.
 */

import {
  calculateCartTotals,
  calculateWeightedAverageCost,
  isDiscountWithinCashierLimit,
} from "./money";
import { getPKTDateKey } from "./timezone";
import { generateIdempotencyKey } from "./utils";
import type { DemoStoreState } from "./demo-seed";
import type {
  OfflineSalePayload,
  Sale,
  SaleItem,
  TenderMethod,
} from "@/types/database";

export interface CompleteSaleResult {
  status: "completed" | "conflict";
  duplicate: boolean;
  sale?: Sale;
  sale_id?: string;
  receipt_number?: string;
  total_paisa?: number;
  paid_paisa?: number;
  change_paisa?: number;
  credit_due_paisa?: number;
  conflicts?: Array<{
    type: string;
    product_id?: string;
    product_name?: string;
    message: string;
    offline_price_paisa?: number;
    server_price_paisa?: number;
    requested_qty?: number;
    available_qty?: number;
  }>;
  message?: string;
}

export function applyCompleteSale(
  state: DemoStoreState,
  payload: OfflineSalePayload
): { nextState: DemoStoreState; result: CompleteSaleResult } {
  const s: DemoStoreState = structuredClone(state);
  const { settings, profile } = s;

  // 1. Idempotency check — never duplicate a sale or deduct stock twice
  const existing = s.sales.find((x) => x.idempotency_key === payload.idempotency_key);
  if (existing) {
    return {
      nextState: s,
      result: {
        status: "completed",
        duplicate: true,
        sale: existing,
        sale_id: existing.id,
        receipt_number: existing.receipt_number,
        total_paisa: existing.total_paisa,
        paid_paisa: existing.paid_paisa,
        change_paisa: existing.change_paisa,
        credit_due_paisa: existing.credit_due_paisa,
      },
    };
  }

  if (!payload.items || payload.items.length === 0) {
    throw new Error("Cart must contain at least one item.");
  }

  // 2. Credit permission check
  if (payload.payment_method === "credit" || payload.payment_method === "mixed") {
    if (profile.role === "cashier" && !settings.allow_cashier_credit_sale) {
      throw new Error("Cashiers are not permitted to process credit sales.");
    }
    if (!payload.customer_id) {
      throw new Error("Select a customer for credit sales.");
    }
  }

  const customer = payload.customer_id
    ? s.customers.find((c) => c.id === payload.customer_id && c.is_active)
    : undefined;
  if (payload.customer_id && !customer) {
    throw new Error("Selected customer not found or inactive.");
  }

  // 3. Validate products & detect offline conflicts
  const conflicts: NonNullable<CompleteSaleResult["conflicts"]> = [];
  const preparedLines: Array<{
    productIndex: number;
    product_id: string;
    quantity: number;
    unit_price_paisa: number;
    unit_cost_paisa: number;
    line_discount_paisa: number;
    stock_before: number;
  }> = [];

  for (const reqItem of payload.items) {
    if (!Number.isInteger(reqItem.quantity) || reqItem.quantity <= 0) {
      throw new Error("Each item must have a positive whole quantity.");
    }
    const idx = s.products.findIndex((p) => p.id === reqItem.product_id);
    if (idx === -1) {
      if (payload.source === "offline_sync") {
        conflicts.push({
          type: "missing_product",
          product_id: reqItem.product_id,
          product_name: reqItem.product_name,
          message: `Product "${reqItem.product_name}" no longer exists in catalog`,
        });
        continue;
      }
      throw new Error(`Product "${reqItem.product_name}" not found.`);
    }
    const prod = s.products[idx]!;
    if (!prod.is_active) {
      if (payload.source === "offline_sync") {
        conflicts.push({
          type: "inactive_product",
          product_id: prod.id,
          product_name: prod.name,
          message: `"${prod.name}" is inactive/archived`,
        });
      } else {
        throw new Error(`Product "${prod.name}" is inactive and cannot be sold.`);
      }
    }

    if (
      payload.source === "offline_sync" &&
      reqItem.expected_unit_price_paisa !== prod.retail_price_paisa
    ) {
      conflicts.push({
        type: "price_mismatch",
        product_id: prod.id,
        product_name: prod.name,
        offline_price_paisa: reqItem.expected_unit_price_paisa,
        server_price_paisa: prod.retail_price_paisa,
        message: `Price changed for ${prod.name} since offline sale was recorded.`,
      });
    }

    if (!settings.allow_negative_stock && prod.stock_qty < reqItem.quantity) {
      if (payload.source === "offline_sync") {
        conflicts.push({
          type: "insufficient_stock",
          product_id: prod.id,
          product_name: prod.name,
          requested_qty: reqItem.quantity,
          available_qty: prod.stock_qty,
          message: `Insufficient stock for ${prod.name}: available ${prod.stock_qty}, requested ${reqItem.quantity}.`,
        });
      } else {
        throw new Error(
          `Insufficient stock for "${prod.name}". Available: ${prod.stock_qty}, Requested: ${reqItem.quantity}.`
        );
      }
    }

    const lineGross = prod.retail_price_paisa * reqItem.quantity;
    if (reqItem.line_discount_paisa > lineGross) {
      throw new Error(`Line discount exceeds subtotal for "${prod.name}".`);
    }

    preparedLines.push({
      productIndex: idx,
      product_id: prod.id,
      quantity: reqItem.quantity,
      unit_price_paisa: prod.retail_price_paisa,
      unit_cost_paisa: prod.avg_cost_paisa,
      line_discount_paisa: reqItem.line_discount_paisa,
      stock_before: prod.stock_qty,
    });
  }

  // Flag offline conflicts for review instead of silently discarding/overwriting
  if (payload.source === "offline_sync" && conflicts.length > 0) {
    const existingSyncIdx = s.sync_metadata.findIndex(
      (m) => m.idempotency_key === payload.idempotency_key
    );
    const meta = {
      id: generateIdempotencyKey("sync"),
      idempotency_key: payload.idempotency_key,
      device_id: payload.device_id,
      sale_id: null,
      status: "conflict" as const,
      payload,
      conflict_details: conflicts,
      error_message: "Offline sale flagged for owner review due to stock or price conflict.",
      synced_by: profile.id,
      client_created_at: payload.client_created_at,
      created_at: new Date().toISOString(),
      resolved_at: null,
    };
    if (existingSyncIdx >= 0) s.sync_metadata[existingSyncIdx] = meta;
    else s.sync_metadata.unshift(meta);
    return {
      nextState: s,
      result: {
        status: "conflict",
        duplicate: false,
        conflicts,
        message: "Offline sale flagged for review due to stock/price conflict.",
      },
    };
  }

  // 4. Authoritative total calculation
  const totals = calculateCartTotals({
    items: preparedLines.map((l) => ({
      quantity: l.quantity,
      unit_price_paisa: l.unit_price_paisa,
      unit_cost_paisa: l.unit_cost_paisa,
      line_discount_paisa: l.line_discount_paisa,
    })),
    order_discount_paisa: payload.order_discount_paisa,
    tax_enabled: settings.tax_enabled,
    tax_rate_pct: settings.tax_rate_pct,
    amount_tendered_paisa: payload.amount_tendered_paisa,
  });

  if (
    profile.role === "cashier" &&
    !isDiscountWithinCashierLimit(
      totals.subtotal_paisa,
      totals.total_discount_paisa,
      settings.allow_cashier_discount,
      settings.max_cashier_discount_pct
    )
  ) {
    throw new Error(
      `Discount exceeds cashier permission limit (${settings.max_cashier_discount_pct}%).`
    );
  }

  let paid = 0;
  let change = 0;
  let creditDue = 0;
  if (payload.payment_method === "cash") {
    if (payload.amount_tendered_paisa < totals.total_paisa) {
      throw new Error("Cash received is less than grand total.");
    }
    paid = totals.total_paisa;
    change = payload.amount_tendered_paisa - totals.total_paisa;
  } else if (payload.payment_method === "credit") {
    creditDue = totals.total_paisa;
  } else {
    if (
      payload.amount_tendered_paisa <= 0 ||
      payload.amount_tendered_paisa >= totals.total_paisa
    ) {
      throw new Error("Partial cash payment must be between 0 and grand total.");
    }
    paid = payload.amount_tendered_paisa;
    creditDue = totals.total_paisa - paid;
  }

  if (
    creditDue > 0 &&
    customer &&
    customer.credit_limit_paisa !== null &&
    customer.balance_paisa + creditDue > customer.credit_limit_paisa
  ) {
    throw new Error("Sale exceeds customer credit limit.");
  }

  // 5. Generate receipt number in PKT
  const dateKey = getPKTDateKey();
  const compactDate = dateKey.replace(/-/g, "");
  const seq = (s.daily_counter[dateKey] ?? 0) + 1;
  s.daily_counter[dateKey] = seq;
  const receiptNumber = `BAO-${compactDate}-${String(seq).padStart(4, "0")}`;
  const saleId = generateIdempotencyKey("sale");
  const nowIso = new Date().toISOString();

  const saleItems: SaleItem[] = preparedLines.map((line) => {
    const prod = s.products[line.productIndex]!;
    const lineGross = line.unit_price_paisa * line.quantity;
    const lineNet = lineGross - line.line_discount_paisa;
    const lineCogs = line.unit_cost_paisa * line.quantity;

    // Deduct stock atomically
    prod.stock_qty -= line.quantity;
    prod.version += 1;
    prod.updated_at = nowIso;

    s.stock_movements.unshift({
      id: generateIdempotencyKey("mov"),
      idempotency_key: `${payload.idempotency_key}:item:${prod.id}`,
      product_id: prod.id,
      product_name: prod.name,
      sku: prod.sku,
      size_spec: prod.size_spec,
      movement_type: "sale",
      quantity_delta: -line.quantity,
      stock_before: line.stock_before,
      stock_after: prod.stock_qty,
      unit_cost_paisa: line.unit_cost_paisa,
      reference_type: "sale",
      reference_id: saleId,
      reason: `POS Sale ${receiptNumber}`,
      created_by: profile.id,
      created_at: nowIso,
    });

    return {
      id: generateIdempotencyKey("si"),
      sale_id: saleId,
      product_id: prod.id,
      product_name_snapshot: prod.name,
      brand_snapshot: prod.brand,
      category_snapshot: prod.category_name ?? "Uncategorized",
      size_snapshot: prod.size_spec,
      sku_snapshot: prod.sku,
      barcode_snapshot: prod.internal_barcode,
      quantity: line.quantity,
      unit_price_paisa: line.unit_price_paisa,
      unit_cost_paisa: line.unit_cost_paisa,
      line_discount_paisa: line.line_discount_paisa,
      line_total_paisa: lineNet,
      line_cogs_paisa: lineCogs,
      created_at: nowIso,
    };
  });

  if (creditDue > 0 && customer) {
    const before = customer.balance_paisa;
    customer.balance_paisa += creditDue;
    customer.updated_at = nowIso;
    s.customer_ledger.unshift({
      id: generateIdempotencyKey("cl"),
      idempotency_key: `${payload.idempotency_key}:credit`,
      customer_id: customer.id,
      entry_type: "credit_sale",
      amount_paisa: creditDue,
      balance_before_paisa: before,
      balance_after_paisa: customer.balance_paisa,
      sale_id: saleId,
      payment_id: null,
      notes: `Credit Sale ${receiptNumber}`,
      created_by: profile.id,
      created_at: nowIso,
    });
  }

  const sale: Sale = {
    id: saleId,
    idempotency_key: payload.idempotency_key,
    receipt_number: receiptNumber,
    cashier_id: profile.id,
    cashier_name_snapshot: profile.full_name,
    customer_id: customer?.id ?? null,
    customer_name_snapshot: customer?.name ?? null,
    status: "completed",
    payment_method: payload.payment_method,
    subtotal_paisa: totals.subtotal_paisa,
    discount_paisa: totals.total_discount_paisa,
    tax_paisa: totals.tax_paisa,
    total_paisa: totals.total_paisa,
    cogs_paisa: totals.cogs_paisa,
    paid_paisa: paid,
    change_paisa: change,
    credit_due_paisa: creditDue,
    notes: payload.notes,
    source: payload.source,
    refund_reason: null,
    refunded_at: null,
    refunded_by: null,
    client_created_at: payload.client_created_at,
    created_at: nowIso,
    items: saleItems,
    tendered_paisa: payload.amount_tendered_paisa,
  };

  s.sales.unshift(sale);

  if (payload.source === "offline_sync") {
    s.sync_metadata.unshift({
      id: generateIdempotencyKey("sync"),
      idempotency_key: payload.idempotency_key,
      device_id: payload.device_id,
      sale_id: saleId,
      status: "synced",
      payload,
      conflict_details: null,
      error_message: null,
      synced_by: profile.id,
      client_created_at: payload.client_created_at,
      created_at: nowIso,
      resolved_at: nowIso,
    });
  }

  return {
    nextState: s,
    result: {
      status: "completed",
      duplicate: false,
      sale,
      sale_id: saleId,
      receipt_number: receiptNumber,
      total_paisa: sale.total_paisa,
      paid_paisa: sale.paid_paisa,
      change_paisa: sale.change_paisa,
      credit_due_paisa: sale.credit_due_paisa,
    },
  };
}

export function applyReceivePurchase(
  state: DemoStoreState,
  input: {
    idempotency_key: string;
    supplier_id: string;
    invoice_number: string;
    purchase_date: string;
    paid_paisa: number;
    notes: string | null;
    items: Array<{ product_id: string; quantity: number; unit_cost_paisa: number }>;
  }
): { nextState: DemoStoreState; purchase_id: string; duplicate: boolean } {
  const s: DemoStoreState = structuredClone(state);
  const existing = s.purchases.find((p) => p.idempotency_key === input.idempotency_key);
  if (existing) {
    return { nextState: s, purchase_id: existing.id, duplicate: true };
  }

  const supplier = s.suppliers.find((sup) => sup.id === input.supplier_id);
  if (!supplier) throw new Error("Supplier not found.");

  let totalCost = 0;
  for (const item of input.items) {
    if (item.quantity <= 0 || item.unit_cost_paisa < 0) {
      throw new Error("Invalid quantity or unit cost.");
    }
    totalCost += item.quantity * item.unit_cost_paisa;
  }

  if (input.paid_paisa > totalCost) {
    throw new Error("Paid amount cannot exceed purchase total cost.");
  }

  const payableDue = totalCost - input.paid_paisa;
  const purchaseId = generateIdempotencyKey("pur");
  const nowIso = new Date().toISOString();

  const items = input.items.map((item) => {
    const prod = s.products.find((p) => p.id === item.product_id);
    if (!prod) throw new Error("Product not found.");

    const stockBefore = prod.stock_qty;
    const newAvg = calculateWeightedAverageCost(
      prod.stock_qty,
      prod.avg_cost_paisa,
      item.quantity,
      item.unit_cost_paisa
    );
    prod.stock_qty += item.quantity;
    prod.purchase_cost_paisa = item.unit_cost_paisa;
    prod.avg_cost_paisa = newAvg;
    prod.version += 1;
    prod.updated_at = nowIso;

    s.stock_movements.unshift({
      id: generateIdempotencyKey("mov"),
      idempotency_key: `${input.idempotency_key}:recv:${prod.id}`,
      product_id: prod.id,
      product_name: prod.name,
      sku: prod.sku,
      size_spec: prod.size_spec,
      movement_type: "purchase_receipt",
      quantity_delta: item.quantity,
      stock_before: stockBefore,
      stock_after: prod.stock_qty,
      unit_cost_paisa: item.unit_cost_paisa,
      reference_type: "purchase",
      reference_id: purchaseId,
      reason: `Purchase Invoice ${input.invoice_number} from ${supplier.name}`,
      created_by: s.profile.id,
      created_at: nowIso,
    });

    return {
      id: generateIdempotencyKey("pi"),
      purchase_id: purchaseId,
      product_id: prod.id,
      product_name: prod.name,
      size_spec: prod.size_spec,
      quantity: item.quantity,
      unit_cost_paisa: item.unit_cost_paisa,
      line_total_paisa: item.quantity * item.unit_cost_paisa,
      created_at: nowIso,
    };
  });

  if (payableDue > 0) {
    const before = supplier.payable_balance_paisa;
    supplier.payable_balance_paisa += payableDue;
    supplier.updated_at = nowIso;
    s.supplier_ledger.unshift({
      id: generateIdempotencyKey("sl"),
      idempotency_key: `${input.idempotency_key}:payable`,
      supplier_id: supplier.id,
      entry_type: "credit_purchase",
      amount_paisa: payableDue,
      balance_before_paisa: before,
      balance_after_paisa: supplier.payable_balance_paisa,
      purchase_id: purchaseId,
      notes: `Invoice ${input.invoice_number}`,
      created_by: s.profile.id,
      created_at: nowIso,
    });
  }

  s.purchases.unshift({
    id: purchaseId,
    idempotency_key: input.idempotency_key,
    supplier_id: supplier.id,
    supplier_name: supplier.name,
    invoice_number: input.invoice_number,
    purchase_date: input.purchase_date,
    total_cost_paisa: totalCost,
    paid_paisa: input.paid_paisa,
    payable_due_paisa: payableDue,
    notes: input.notes,
    received_by: s.profile.id,
    created_at: nowIso,
    items,
  });

  return { nextState: s, purchase_id: purchaseId, duplicate: false };
}

export function applyAdjustStock(
  state: DemoStoreState,
  input: { product_id: string; quantity_delta: number; reason: string; idempotency_key: string }
): DemoStoreState {
  const s: DemoStoreState = structuredClone(state);
  if (input.quantity_delta === 0) throw new Error("Adjustment quantity cannot be zero.");
  if (input.reason.trim().length < 3) {
    throw new Error("A clear reason (at least 3 characters) is mandatory.");
  }
  if (s.stock_movements.some((m) => m.idempotency_key === input.idempotency_key)) {
    return s;
  }
  const prod = s.products.find((p) => p.id === input.product_id);
  if (!prod) throw new Error("Product not found.");
  const after = prod.stock_qty + input.quantity_delta;
  if (after < 0) {
    throw new Error(`Adjustment would make stock negative (current: ${prod.stock_qty}).`);
  }
  const before = prod.stock_qty;
  prod.stock_qty = after;
  prod.version += 1;
  prod.updated_at = new Date().toISOString();

  s.stock_movements.unshift({
    id: generateIdempotencyKey("mov"),
    idempotency_key: input.idempotency_key,
    product_id: prod.id,
    product_name: prod.name,
    sku: prod.sku,
    size_spec: prod.size_spec,
    movement_type: input.quantity_delta > 0 ? "adjustment_in" : "adjustment_out",
    quantity_delta: input.quantity_delta,
    stock_before: before,
    stock_after: after,
    unit_cost_paisa: prod.avg_cost_paisa,
    reference_type: "adjustment",
    reference_id: null,
    reason: input.reason.trim(),
    created_by: s.profile.id,
    created_at: new Date().toISOString(),
  });
  return s;
}

export function applyRefundSale(
  state: DemoStoreState,
  input: { sale_id: string; reason: string; idempotency_key: string }
): DemoStoreState {
  const s: DemoStoreState = structuredClone(state);
  const sale = s.sales.find((x) => x.id === input.sale_id);
  if (!sale) throw new Error("Sale not found.");
  if (sale.status === "refunded") return s;

  const nowIso = new Date().toISOString();
  sale.status = "refunded";
  sale.refund_reason = input.reason.trim();
  sale.refunded_at = nowIso;
  sale.refunded_by = s.profile.id;

  for (const item of sale.items ?? []) {
    const prod = s.products.find((p) => p.id === item.product_id);
    if (!prod) continue;
    const before = prod.stock_qty;
    prod.stock_qty += item.quantity;
    prod.version += 1;
    prod.updated_at = nowIso;

    s.stock_movements.unshift({
      id: generateIdempotencyKey("mov"),
      idempotency_key: `${input.idempotency_key}:refund:${item.id}`,
      product_id: prod.id,
      product_name: prod.name,
      sku: prod.sku,
      size_spec: prod.size_spec,
      movement_type: "sale_refund",
      quantity_delta: item.quantity,
      stock_before: before,
      stock_after: prod.stock_qty,
      unit_cost_paisa: item.unit_cost_paisa,
      reference_type: "refund",
      reference_id: sale.id,
      reason: `Refund ${sale.receipt_number}: ${input.reason.trim()}`,
      created_by: s.profile.id,
      created_at: nowIso,
    });
  }

  if (sale.credit_due_paisa > 0 && sale.customer_id) {
    const cust = s.customers.find((c) => c.id === sale.customer_id);
    if (cust) {
      const before = cust.balance_paisa;
      cust.balance_paisa -= sale.credit_due_paisa;
      cust.updated_at = nowIso;
      s.customer_ledger.unshift({
        id: generateIdempotencyKey("cl"),
        idempotency_key: `${input.idempotency_key}:refund_credit`,
        customer_id: cust.id,
        entry_type: "refund_credit",
        amount_paisa: -sale.credit_due_paisa,
        balance_before_paisa: before,
        balance_after_paisa: cust.balance_paisa,
        sale_id: sale.id,
        payment_id: null,
        notes: `Refund reversal for ${sale.receipt_number}`,
        created_by: s.profile.id,
        created_at: nowIso,
      });
    }
  }
  return s;
}

export function applyCustomerPayment(
  state: DemoStoreState,
  input: {
    customer_id: string;
    amount_paisa: number;
    method: TenderMethod;
    reference: string | null;
    notes: string | null;
    idempotency_key: string;
  }
): DemoStoreState {
  const s: DemoStoreState = structuredClone(state);
  if (input.amount_paisa <= 0) throw new Error("Payment amount must be greater than zero.");
  if (s.customer_ledger.some((l) => l.idempotency_key === `${input.idempotency_key}:ledger`)) {
    return s;
  }
  const cust = s.customers.find((c) => c.id === input.customer_id);
  if (!cust) throw new Error("Customer not found.");
  if (input.amount_paisa > cust.balance_paisa) {
    throw new Error("Payment exceeds customer outstanding balance.");
  }
  const before = cust.balance_paisa;
  cust.balance_paisa -= input.amount_paisa;
  cust.updated_at = new Date().toISOString();
  s.customer_ledger.unshift({
    id: generateIdempotencyKey("cl"),
    idempotency_key: `${input.idempotency_key}:ledger`,
    customer_id: cust.id,
    entry_type: "payment",
    amount_paisa: -input.amount_paisa,
    balance_before_paisa: before,
    balance_after_paisa: cust.balance_paisa,
    sale_id: null,
    payment_id: generateIdempotencyKey("pay"),
    notes: input.notes || `Credit repayment (${input.method})${input.reference ? ` Ref: ${input.reference}` : ""}`,
    created_by: s.profile.id,
    created_at: new Date().toISOString(),
  });
  return s;
}

export function applySupplierPayment(
  state: DemoStoreState,
  input: {
    supplier_id: string;
    amount_paisa: number;
    notes: string | null;
    idempotency_key: string;
  }
): DemoStoreState {
  const s: DemoStoreState = structuredClone(state);
  if (input.amount_paisa <= 0) throw new Error("Payment amount must be greater than zero.");
  if (s.supplier_ledger.some((l) => l.idempotency_key === input.idempotency_key)) {
    return s;
  }
  const sup = s.suppliers.find((x) => x.id === input.supplier_id);
  if (!sup) throw new Error("Supplier not found.");
  if (input.amount_paisa > sup.payable_balance_paisa) {
    throw new Error("Payment exceeds supplier payable balance.");
  }
  const before = sup.payable_balance_paisa;
  sup.payable_balance_paisa -= input.amount_paisa;
  sup.updated_at = new Date().toISOString();
  s.supplier_ledger.unshift({
    id: generateIdempotencyKey("sl"),
    idempotency_key: input.idempotency_key,
    supplier_id: sup.id,
    entry_type: "payment",
    amount_paisa: -input.amount_paisa,
    balance_before_paisa: before,
    balance_after_paisa: sup.payable_balance_paisa,
    purchase_id: null,
    notes: input.notes || "Supplier payable payment",
    created_by: s.profile.id,
    created_at: new Date().toISOString(),
  });
  return s;
}

