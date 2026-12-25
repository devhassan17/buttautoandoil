/**
 * Unified Data Repository for Butt Auto & Oil POS.
 *
 * - Production (Supabase configured): executes live PostgreSQL queries & atomic
 *   SECURITY DEFINER RPCs via `@supabase/ssr` with full RLS enforcement.
 * - Demo Mode (no Supabase env configured): uses a persistent localStorage-backed
 *   state powered by `demo-engine.ts` so every workflow (barcode scanning, checkout,
 *   atomic stock deduction, receipts, CSV export, offline queue, weighted-avg cost)
 *   works cleanly out of the box before connecting Supabase.
 */

import { createClient } from "./supabase/client";
import { isDemoMode } from "./supabase/env";
import { createInitialDemoState, type DemoStoreState } from "./demo-seed";
import {
  applyAdjustStock,
  applyCompleteSale,
  applyCustomerPayment,
  applyReceivePurchase,
  applyRefundSale,
  applySupplierPayment,
  type CompleteSaleResult,
} from "./demo-engine";
import { generateIdempotencyKey, slugify } from "./utils";
import type {
  AppSettings,
  Category,
  Customer,
  CustomerLedgerEntry,
  OfflineSalePayload,
  Product,
  Profile,
  Purchase,
  Sale,
  StockMovement,
  Supplier,
  SupplierLedgerEntry,
  SyncMetadataRecord,
  TenderMethod,
} from "@/types/database";

const DEMO_STORAGE_KEY = "butt_auto_oil_demo_state_v1";

function loadDemoState(): DemoStoreState {
  if (typeof window === "undefined") {
    return createInitialDemoState();
  }
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) {
      const initial = createInitialDemoState();
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    return JSON.parse(raw) as DemoStoreState;
  } catch {
    return createInitialDemoState();
  }
}

function saveDemoState(state: DemoStoreState): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
}

export function resetDemoState(): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(createInitialDemoState()));
}

export interface WorkspaceBootstrap {
  demoMode: boolean;
  profile: Profile;
  settings: AppSettings;
  categories: Category[];
  suppliers: Supplier[];
  products: Product[];
  customers: Customer[];
}

export async function fetchBootstrap(): Promise<WorkspaceBootstrap> {
  if (isDemoMode()) {
    const s = loadDemoState();
    return {
      demoMode: true,
      profile: s.profile,
      settings: s.settings,
      categories: s.categories,
      suppliers: s.suppliers,
      products: s.products,
      customers: s.customers,
    };
  }

  const supabase = createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error("Not authenticated");
  }

  const [profileRes, settingsRes, catRes, supRes, prodRes, custRes] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).single(),
    supabase.from("app_settings").select("*").eq("id", 1).single(),
    supabase.from("categories").select("*").order("sort_order").order("name"),
    supabase.from("suppliers").select("*").order("name"),
    supabase
      .from("products")
      .select("*, categories(name), suppliers(name)")
      .order("name"),
    supabase.from("customers").select("*").order("name"),
  ]);

  if (profileRes.error) throw profileRes.error;
  if (settingsRes.error) throw settingsRes.error;
  if (catRes.error) throw catRes.error;
  if (supRes.error) throw supRes.error;
  if (prodRes.error) throw prodRes.error;
  if (custRes.error) throw custRes.error;

  const products: Product[] = (prodRes.data ?? []).map((row: Record<string, unknown>) => ({
    ...(row as unknown as Product),
    category_name: (row.categories as { name?: string } | null)?.name ?? undefined,
    supplier_name: (row.suppliers as { name?: string } | null)?.name ?? undefined,
  }));

  return {
    demoMode: false,
    profile: profileRes.data as Profile,
    settings: settingsRes.data as AppSettings,
    categories: (catRes.data ?? []) as Category[],
    suppliers: (supRes.data ?? []) as Supplier[],
    products,
    customers: (custRes.data ?? []) as Customer[],
  };
}

export async function fetchProducts(): Promise<Product[]> {
  if (isDemoMode()) return loadDemoState().products;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("products")
    .select("*, categories(name), suppliers(name)")
    .order("name");
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    ...(row as unknown as Product),
    category_name: (row.categories as { name?: string } | null)?.name ?? undefined,
    supplier_name: (row.suppliers as { name?: string } | null)?.name ?? undefined,
  }));
}

export async function upsertProduct(
  input: Omit<
    Product,
    "id" | "created_at" | "updated_at" | "version" | "avg_cost_paisa" | "category_name" | "supplier_name"
  > & { id?: string }
): Promise<Product> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const skuConflict = s.products.find(
      (p) => p.sku.toLowerCase() === input.sku.toLowerCase() && p.id !== input.id
    );
    if (skuConflict) throw new Error(`Duplicate SKU: "${input.sku}" is already used by ${skuConflict.name}.`);
    const bcConflict = s.products.find(
      (p) =>
        p.internal_barcode.toLowerCase() === input.internal_barcode.toLowerCase() &&
        p.id !== input.id
    );
    if (bcConflict) {
      throw new Error(
        `Duplicate barcode: "${input.internal_barcode}" is already assigned to ${bcConflict.name}.`
      );
    }
    if (input.manufacturer_barcode) {
      const mfgConflict = s.products.find(
        (p) =>
          p.manufacturer_barcode?.toLowerCase() === input.manufacturer_barcode?.toLowerCase() &&
          p.id !== input.id
      );
      if (mfgConflict) {
        throw new Error(
          `Duplicate manufacturer barcode: "${input.manufacturer_barcode}" is already assigned to ${mfgConflict.name}.`
        );
      }
    }

    const nowIso = new Date().toISOString();
    const cat = s.categories.find((c) => c.id === input.category_id);
    const sup = s.suppliers.find((x) => x.id === input.supplier_id);

    if (input.id) {
      const idx = s.products.findIndex((p) => p.id === input.id);
      if (idx === -1) throw new Error("Product not found.");
      const existing = s.products[idx]!;
      const updated: Product = {
        ...existing,
        ...input,
        id: existing.id,
        category_name: cat?.name,
        supplier_name: sup?.name,
        version: existing.version + 1,
        updated_at: nowIso,
      };
      s.products[idx] = updated;
      saveDemoState(s);
      return updated;
    }

    const newProduct: Product = {
      ...input,
      id: generateIdempotencyKey("prod"),
      avg_cost_paisa: input.purchase_cost_paisa,
      category_name: cat?.name,
      supplier_name: sup?.name,
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    s.products.unshift(newProduct);
    if (newProduct.stock_qty > 0) {
      s.stock_movements.unshift({
        id: generateIdempotencyKey("mov"),
        idempotency_key: `opening:${newProduct.id}`,
        product_id: newProduct.id,
        product_name: newProduct.name,
        sku: newProduct.sku,
        size_spec: newProduct.size_spec,
        movement_type: "opening_stock",
        quantity_delta: newProduct.stock_qty,
        stock_before: 0,
        stock_after: newProduct.stock_qty,
        unit_cost_paisa: newProduct.purchase_cost_paisa,
        reference_type: "opening",
        reference_id: newProduct.id,
        reason: "Opening stock on product creation",
        created_by: s.profile.id,
        created_at: nowIso,
      });
    }
    saveDemoState(s);
    return newProduct;
  }

  const supabase = createClient();
  if (input.id) {
    const { data, error } = await supabase
      .from("products")
      .update({
        name: input.name,
        brand: input.brand,
        category_id: input.category_id,
        supplier_id: input.supplier_id,
        sku: input.sku,
        internal_barcode: input.internal_barcode,
        manufacturer_barcode: input.manufacturer_barcode || null,
        size_spec: input.size_spec,
        unit: input.unit,
        purchase_cost_paisa: input.purchase_cost_paisa,
        retail_price_paisa: input.retail_price_paisa,
        wholesale_price_paisa: input.wholesale_price_paisa,
        min_stock_threshold: input.min_stock_threshold,
        image_url: input.image_url || null,
        is_active: input.is_active,
      })
      .eq("id", input.id)
      .select()
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new Error("Duplicate SKU or barcode detected. Please use unique values.");
      }
      throw error;
    }
    return data as Product;
  }

  const { data, error } = await supabase
    .from("products")
    .insert({
      name: input.name,
      brand: input.brand,
      category_id: input.category_id,
      supplier_id: input.supplier_id,
      sku: input.sku,
      internal_barcode: input.internal_barcode,
      manufacturer_barcode: input.manufacturer_barcode || null,
      size_spec: input.size_spec,
      unit: input.unit,
      purchase_cost_paisa: input.purchase_cost_paisa,
      avg_cost_paisa: input.purchase_cost_paisa,
      retail_price_paisa: input.retail_price_paisa,
      wholesale_price_paisa: input.wholesale_price_paisa,
      stock_qty: input.stock_qty,
      min_stock_threshold: input.min_stock_threshold,
      image_url: input.image_url || null,
      is_active: input.is_active,
    })
    .select()
    .single();
  if (error) {
    if (error.code === "23505") {
      throw new Error("Duplicate SKU or barcode detected. Please use unique values.");
    }
    throw error;
  }
  return data as Product;
}

export async function toggleProductActive(id: string, isActive: boolean): Promise<void> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const p = s.products.find((x) => x.id === id);
    if (!p) throw new Error("Product not found");
    p.is_active = isActive;
    p.updated_at = new Date().toISOString();
    saveDemoState(s);
    return;
  }
  const supabase = createClient();
  const { error } = await supabase.from("products").update({ is_active: isActive }).eq("id", id);
  if (error) throw error;
}

export async function completeSale(payload: OfflineSalePayload): Promise<CompleteSaleResult> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const { nextState, result } = applyCompleteSale(s, payload);
    saveDemoState(nextState);
    return result;
  }

  const supabase = createClient();
  const { data, error } = await supabase.rpc("complete_sale", {
    p_payload: {
      idempotency_key: payload.idempotency_key,
      device_id: payload.device_id,
      client_created_at: payload.client_created_at,
      source: payload.source,
      payment_method: payload.payment_method,
      customer_id: payload.customer_id,
      order_discount_paisa: payload.order_discount_paisa,
      amount_tendered_paisa: payload.amount_tendered_paisa,
      notes: payload.notes,
      items: payload.items.map((i) => ({
        product_id: i.product_id,
        quantity: i.quantity,
        line_discount_paisa: i.line_discount_paisa,
        expected_unit_price_paisa: i.expected_unit_price_paisa,
      })),
    },
  });
  if (error) throw new Error(error.message);

  const res = data as CompleteSaleResult;
  if (res.sale_id) {
    const sale = await fetchSaleById(res.sale_id);
    if (sale) res.sale = sale;
  }
  return res;
}

export async function fetchSales(limit = 200): Promise<Sale[]> {
  if (isDemoMode()) {
    return loadDemoState().sales.slice(0, limit);
  }
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sales")
    .select("*, sale_items(*)")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    ...(row as unknown as Sale),
    items: (row.sale_items ?? []) as Sale["items"],
  }));
}

export async function fetchSaleById(id: string): Promise<Sale | null> {
  if (isDemoMode()) {
    return loadDemoState().sales.find((x) => x.id === id) ?? null;
  }
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sales")
    .select("*, sale_items(*)")
    .eq("id", id)
    .single();
  if (error) return null;
  return {
    ...(data as unknown as Sale),
    items: ((data as Record<string, unknown>).sale_items ?? []) as Sale["items"],
  };
}

export async function refundSale(saleId: string, reason: string): Promise<void> {
  const key = generateIdempotencyKey("refund");
  if (isDemoMode()) {
    const s = loadDemoState();
    saveDemoState(applyRefundSale(s, { sale_id: saleId, reason, idempotency_key: key }));
    return;
  }
  const supabase = createClient();
  const { error } = await supabase.rpc("refund_sale", {
    p_sale_id: saleId,
    p_reason: reason,
    p_idempotency_key: key,
  });
  if (error) throw new Error(error.message);
}

export async function receivePurchase(input: {
  idempotency_key: string;
  supplier_id: string;
  invoice_number: string;
  purchase_date: string;
  paid_paisa: number;
  notes: string | null;
  items: Array<{ product_id: string; quantity: number; unit_cost_paisa: number }>;
}): Promise<{ purchase_id: string; duplicate: boolean }> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const { nextState, purchase_id, duplicate } = applyReceivePurchase(s, input);
    saveDemoState(nextState);
    return { purchase_id, duplicate };
  }
  const supabase = createClient();
  const { data, error } = await supabase.rpc("receive_purchase", { p_payload: input });
  if (error) throw new Error(error.message);
  return data as { purchase_id: string; duplicate: boolean };
}

export async function fetchPurchases(): Promise<Purchase[]> {
  if (isDemoMode()) return loadDemoState().purchases;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("purchases")
    .select("*, suppliers(name), purchase_items(*, products(name, size_spec))")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    ...(row as unknown as Purchase),
    supplier_name: (row.suppliers as { name?: string } | null)?.name,
    items: ((row.purchase_items ?? []) as Array<Record<string, unknown>>).map((pi) => ({
      ...(pi as unknown as NonNullable<Purchase["items"]>[number]),
      product_name: (pi.products as { name?: string } | null)?.name,
      size_spec: (pi.products as { size_spec?: string } | null)?.size_spec,
    })),
  }));
}

export async function adjustStock(input: {
  product_id: string;
  quantity_delta: number;
  reason: string;
  idempotency_key?: string;
}): Promise<void> {
  const key = input.idempotency_key ?? generateIdempotencyKey("adj");
  if (isDemoMode()) {
    const s = loadDemoState();
    saveDemoState(applyAdjustStock(s, { ...input, idempotency_key: key }));
    return;
  }
  const supabase = createClient();
  const { error } = await supabase.rpc("adjust_stock", {
    p_product_id: input.product_id,
    p_quantity_delta: input.quantity_delta,
    p_reason: input.reason,
    p_idempotency_key: key,
  });
  if (error) throw new Error(error.message);
}

export async function fetchStockMovements(limit = 200): Promise<StockMovement[]> {
  if (isDemoMode()) return loadDemoState().stock_movements.slice(0, limit);
  const supabase = createClient();
  const { data, error } = await supabase
    .from("stock_movements")
    .select("*, products(name, sku, size_spec)")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    ...(row as unknown as StockMovement),
    product_name: (row.products as { name?: string } | null)?.name,
    sku: (row.products as { sku?: string } | null)?.sku,
    size_spec: (row.products as { size_spec?: string } | null)?.size_spec,
  }));
}

export async function upsertCustomer(input: {
  id?: string;
  name: string;
  phone: string | null;
  notes: string | null;
  credit_limit_paisa: number | null;
}): Promise<Customer> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const nowIso = new Date().toISOString();
    if (input.id) {
      const idx = s.customers.findIndex((c) => c.id === input.id);
      if (idx === -1) throw new Error("Customer not found.");
      s.customers[idx] = { ...s.customers[idx]!, ...input, id: input.id, updated_at: nowIso };
      saveDemoState(s);
      return s.customers[idx]!;
    }
    const created: Customer = {
      id: generateIdempotencyKey("cust"),
      name: input.name,
      phone: input.phone,
      notes: input.notes,
      credit_limit_paisa: input.credit_limit_paisa,
      balance_paisa: 0,
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    };
    s.customers.unshift(created);
    saveDemoState(s);
    return created;
  }
  const supabase = createClient();
  if (input.id) {
    const { data, error } = await supabase
      .from("customers")
      .update({
        name: input.name,
        phone: input.phone,
        notes: input.notes,
        credit_limit_paisa: input.credit_limit_paisa,
      })
      .eq("id", input.id)
      .select()
      .single();
    if (error) throw error;
    return data as Customer;
  }
  const { data, error } = await supabase
    .from("customers")
    .insert({
      name: input.name,
      phone: input.phone,
      notes: input.notes,
      credit_limit_paisa: input.credit_limit_paisa,
      balance_paisa: 0,
    })
    .select()
    .single();
  if (error) throw error;
  return data as Customer;
}

export async function deleteCustomer(id: string): Promise<"deleted" | "archived"> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const cust = s.customers.find((c) => c.id === id);
    if (!cust) throw new Error("Customer not found.");
    if (cust.balance_paisa !== 0) {
      throw new Error("Cannot delete a customer with an unpaid balance. Receive payment first.");
    }
    const hasHistory =
      s.sales.some((x) => x.customer_id === id) ||
      s.customer_ledger.some((l) => l.customer_id === id);
    if (hasHistory) {
      cust.is_active = false;
      cust.updated_at = new Date().toISOString();
      saveDemoState(s);
      return "archived";
    }
    s.customers = s.customers.filter((c) => c.id !== id);
    saveDemoState(s);
    return "deleted";
  }

  const supabase = createClient();
  const { data: cust, error: loadErr } = await supabase
    .from("customers")
    .select("balance_paisa")
    .eq("id", id)
    .single();
  if (loadErr) throw loadErr;
  if ((cust?.balance_paisa ?? 0) !== 0) {
    throw new Error("Cannot delete a customer with an unpaid balance. Receive payment first.");
  }

  const { error } = await supabase.from("customers").delete().eq("id", id);
  if (!error) return "deleted";

  // If referenced by historical sales/ledger/payments, safely archive instead of corrupting history
  if (error.code === "23503") {
    const { error: archErr } = await supabase
      .from("customers")
      .update({ is_active: false })
      .eq("id", id);
    if (archErr) throw archErr;
    return "archived";
  }
  throw error;
}

export async function recordCustomerPayment(input: {
  customer_id: string;
  amount_paisa: number;
  method: TenderMethod;
  reference: string | null;
  notes: string | null;
}): Promise<void> {
  const key = generateIdempotencyKey("cpay");
  if (isDemoMode()) {
    const s = loadDemoState();
    saveDemoState(applyCustomerPayment(s, { ...input, idempotency_key: key }));
    return;
  }
  const supabase = createClient();
  const { error } = await supabase.rpc("record_customer_payment", {
    p_customer_id: input.customer_id,
    p_amount_paisa: input.amount_paisa,
    p_method: input.method,
    p_reference: input.reference,
    p_notes: input.notes,
    p_idempotency_key: key,
  });
  if (error) throw new Error(error.message);
}

export async function fetchCustomerLedger(customerId?: string): Promise<CustomerLedgerEntry[]> {
  if (isDemoMode()) {
    const all = loadDemoState().customer_ledger;
    return customerId ? all.filter((l) => l.customer_id === customerId) : all;
  }
  const supabase = createClient();
  let query = supabase.from("customer_ledger").select("*").order("created_at", { ascending: false });
  if (customerId) query = query.eq("customer_id", customerId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as CustomerLedgerEntry[];
}

export async function upsertSupplier(input: {
  id?: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
}): Promise<Supplier> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const nowIso = new Date().toISOString();
    if (input.id) {
      const idx = s.suppliers.findIndex((x) => x.id === input.id);
      if (idx === -1) throw new Error("Supplier not found.");
      s.suppliers[idx] = { ...s.suppliers[idx]!, ...input, id: input.id, updated_at: nowIso };
      saveDemoState(s);
      return s.suppliers[idx]!;
    }
    const created: Supplier = {
      id: generateIdempotencyKey("sup"),
      name: input.name,
      contact_person: input.contact_person,
      phone: input.phone,
      address: input.address,
      notes: input.notes,
      payable_balance_paisa: 0,
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    };
    s.suppliers.unshift(created);
    saveDemoState(s);
    return created;
  }
  const supabase = createClient();
  if (input.id) {
    const { data, error } = await supabase
      .from("suppliers")
      .update(input)
      .eq("id", input.id)
      .select()
      .single();
    if (error) throw error;
    return data as Supplier;
  }
  const { data, error } = await supabase.from("suppliers").insert(input).select().single();
  if (error) throw error;
  return data as Supplier;
}

export async function deleteSupplier(id: string): Promise<"deleted" | "archived"> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const sup = s.suppliers.find((x) => x.id === id);
    if (!sup) throw new Error("Supplier not found.");
    if (sup.payable_balance_paisa !== 0) {
      throw new Error("Cannot delete a supplier with an unpaid payable balance. Record payment first.");
    }
    const hasHistory =
      s.purchases.some((p) => p.supplier_id === id) ||
      s.supplier_ledger.some((l) => l.supplier_id === id);
    if (hasHistory) {
      sup.is_active = false;
      sup.updated_at = new Date().toISOString();
      saveDemoState(s);
      return "archived";
    }
    s.suppliers = s.suppliers.filter((x) => x.id !== id);
    saveDemoState(s);
    return "deleted";
  }

  const supabase = createClient();
  const { data: sup, error: loadErr } = await supabase
    .from("suppliers")
    .select("payable_balance_paisa")
    .eq("id", id)
    .single();
  if (loadErr) throw loadErr;
  if ((sup?.payable_balance_paisa ?? 0) !== 0) {
    throw new Error("Cannot delete a supplier with an unpaid payable balance. Record payment first.");
  }

  const { error } = await supabase.from("suppliers").delete().eq("id", id);
  if (!error) return "deleted";

  if (error.code === "23503") {
    const { error: archErr } = await supabase
      .from("suppliers")
      .update({ is_active: false })
      .eq("id", id);
    if (archErr) throw archErr;
    return "archived";
  }
  throw error;
}

export async function recordSupplierPayment(input: {
  supplier_id: string;
  amount_paisa: number;
  notes: string | null;
}): Promise<void> {
  const key = generateIdempotencyKey("spay");
  if (isDemoMode()) {
    const s = loadDemoState();
    saveDemoState(applySupplierPayment(s, { ...input, idempotency_key: key }));
    return;
  }
  const supabase = createClient();
  const { error } = await supabase.rpc("record_supplier_payment", {
    p_supplier_id: input.supplier_id,
    p_amount_paisa: input.amount_paisa,
    p_notes: input.notes,
    p_idempotency_key: key,
  });
  if (error) throw new Error(error.message);
}

export async function fetchSupplierLedger(supplierId?: string): Promise<SupplierLedgerEntry[]> {
  if (isDemoMode()) {
    const all = loadDemoState().supplier_ledger;
    return supplierId ? all.filter((l) => l.supplier_id === supplierId) : all;
  }
  const supabase = createClient();
  let query = supabase.from("supplier_ledger").select("*").order("created_at", { ascending: false });
  if (supplierId) query = query.eq("supplier_id", supplierId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as SupplierLedgerEntry[];
}

export async function upsertCategory(name: string): Promise<Category> {
  const slug = slugify(name);
  if (isDemoMode()) {
    const s = loadDemoState();
    const existing = s.categories.find((c) => c.slug === slug);
    if (existing) return existing;
    const nowIso = new Date().toISOString();
    const cat: Category = {
      id: generateIdempotencyKey("cat"),
      name,
      slug,
      description: null,
      sort_order: s.categories.length + 1,
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    };
    s.categories.push(cat);
    saveDemoState(s);
    return cat;
  }
  const supabase = createClient();
  const { data, error } = await supabase
    .from("categories")
    .insert({ name, slug })
    .select()
    .single();
  if (error) throw error;
  return data as Category;
}

export async function updateSettings(
  patch: Omit<AppSettings, "id" | "updated_by" | "updated_at" | "timezone">
): Promise<AppSettings> {
  if (isDemoMode()) {
    const s = loadDemoState();
    s.settings = {
      ...s.settings,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    saveDemoState(s);
    return s.settings;
  }
  const supabase = createClient();
  const { data, error } = await supabase
    .from("app_settings")
    .update(patch)
    .eq("id", 1)
    .select()
    .single();
  if (error) throw error;
  return data as AppSettings;
}

export async function fetchSyncMetadata(): Promise<SyncMetadataRecord[]> {
  if (isDemoMode()) return loadDemoState().sync_metadata;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sync_metadata")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as SyncMetadataRecord[];
}

export async function cleanupTestSales(
  mode: "restore_stock" | "clear_only"
): Promise<{ deleted_sales: number; mode: string }> {
  if (isDemoMode()) {
    const s = loadDemoState();
    const deletedCount = s.sales.length;
    if (mode === "restore_stock") {
      for (const sale of s.sales) {
        if (sale.status !== "completed") continue;
        for (const item of sale.items ?? []) {
          const prod = s.products.find((p) => p.id === item.product_id);
          if (prod) {
            prod.stock_qty += item.quantity;
            prod.version += 1;
          }
        }
        if (sale.customer_id && sale.credit_due_paisa > 0) {
          const cust = s.customers.find((c) => c.id === sale.customer_id);
          if (cust) {
            cust.balance_paisa = Math.max(0, cust.balance_paisa - sale.credit_due_paisa);
          }
        }
      }
    }
    s.sales = [];
    s.daily_counter = {};
    s.stock_movements = s.stock_movements.filter(
      (m) => m.reference_type !== "sale" && m.reference_type !== "refund"
    );
    s.customer_ledger = s.customer_ledger.filter((l) => !l.sale_id);
    s.sync_metadata = [];
    saveDemoState(s);
    return { deleted_sales: deletedCount, mode };
  }

  const supabase = createClient();
  const { data, error } = await supabase.rpc("cleanup_test_sales", {
    p_mode: mode,
    p_confirm: "DELETE",
  });
  if (error) throw new Error(error.message);
  return data as { deleted_sales: number; mode: string };
}

export async function deleteSalesByIds(
  saleIds: string[],
  mode: "restore_stock" | "clear_only"
): Promise<{ deleted_sales: number; mode: string }> {
  if (saleIds.length === 0) {
    throw new Error("Select at least one order to delete.");
  }
  const idSet = new Set(saleIds);

  if (isDemoMode()) {
    const s = loadDemoState();
    const targets = s.sales.filter((x) => idSet.has(x.id));
    if (mode === "restore_stock") {
      for (const sale of targets) {
        if (sale.status !== "completed") continue;
        for (const item of sale.items ?? []) {
          const prod = s.products.find((p) => p.id === item.product_id);
          if (prod) {
            prod.stock_qty += item.quantity;
            prod.version += 1;
          }
        }
        if (sale.customer_id && sale.credit_due_paisa > 0) {
          const cust = s.customers.find((c) => c.id === sale.customer_id);
          if (cust) {
            cust.balance_paisa = Math.max(0, cust.balance_paisa - sale.credit_due_paisa);
          }
        }
      }
    }
    s.sales = s.sales.filter((x) => !idSet.has(x.id));
    if (s.sales.length === 0) s.daily_counter = {};
    s.stock_movements = s.stock_movements.filter(
      (m) =>
        !(
          (m.reference_type === "sale" || m.reference_type === "refund") &&
          m.reference_id &&
          idSet.has(m.reference_id)
        )
    );
    s.customer_ledger = s.customer_ledger.filter(
      (l) => !(l.sale_id && idSet.has(l.sale_id))
    );
    s.sync_metadata = s.sync_metadata.filter(
      (m) => !(m.sale_id && idSet.has(m.sale_id))
    );
    saveDemoState(s);
    return { deleted_sales: targets.length, mode };
  }

  const supabase = createClient();
  const { data, error } = await supabase.rpc("delete_sales_by_ids", {
    p_sale_ids: saleIds,
    p_mode: mode,
  });
  if (error) throw new Error(error.message);
  return data as { deleted_sales: number; mode: string };
}

export async function exportFullBackupJson(): Promise<string> {
  if (isDemoMode()) {
    return JSON.stringify(loadDemoState(), null, 2);
  }
  const [products, categories, suppliers, customers, sales, purchases, movements, settings] =
    await Promise.all([
      fetchProducts(),
      createClient().from("categories").select("*").then((r) => r.data ?? []),
      createClient().from("suppliers").select("*").then((r) => r.data ?? []),
      createClient().from("customers").select("*").then((r) => r.data ?? []),
      fetchSales(1000),
      fetchPurchases(),
      fetchStockMovements(1000),
      createClient().from("app_settings").select("*").eq("id", 1).single().then((r) => r.data),
    ]);
  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      shop: "Butt Auto & Oil",
      settings,
      categories,
      suppliers,
      products,
      customers,
      sales,
      purchases,
      stock_movements: movements,
    },
    null,
    2
  );
}

