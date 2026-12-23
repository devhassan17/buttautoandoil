export type UserRole = "owner" | "cashier";
export type PaymentMethod = "cash" | "credit" | "mixed";
export type TenderMethod = "cash" | "credit" | "bank_transfer" | "jazzcash" | "easypaisa";
export type SaleStatus = "completed" | "refunded" | "voided" | "pending_review";
export type StockMovementType =
  | "purchase_receipt"
  | "sale"
  | "sale_refund"
  | "adjustment_in"
  | "adjustment_out"
  | "opening_stock"
  | "reversal";
export type CustomerLedgerType = "credit_sale" | "payment" | "refund_credit" | "adjustment";
export type SupplierLedgerType = "credit_purchase" | "payment" | "adjustment";
export type SyncStatus = "synced" | "conflict" | "failed";

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AppSettings {
  id: number;
  shop_name: string;
  shop_tagline: string;
  address: string;
  phone: string;
  receipt_paper_width: 58 | 80;
  receipt_footer: string;
  currency_code: string;
  currency_symbol: string;
  timezone: string;
  default_low_stock_threshold: number;
  allow_cashier_discount: boolean;
  max_cashier_discount_pct: number;
  allow_cashier_credit_sale: boolean;
  allow_negative_stock: boolean;
  tax_enabled: boolean;
  tax_rate_pct: number;
  updated_by: string | null;
  updated_at: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Supplier {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  payable_balance_paisa: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  name: string;
  brand: string;
  category_id: string | null;
  supplier_id: string | null;
  sku: string;
  internal_barcode: string;
  manufacturer_barcode: string | null;
  size_spec: string;
  unit: string;
  purchase_cost_paisa: number;
  avg_cost_paisa: number;
  retail_price_paisa: number;
  wholesale_price_paisa: number | null;
  stock_qty: number;
  min_stock_threshold: number;
  image_url: string | null;
  is_active: boolean;
  version: number;
  created_at: string;
  updated_at: string;
  category_name?: string;
  supplier_name?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  credit_limit_paisa: number | null;
  balance_paisa: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SaleItem {
  id: string;
  sale_id: string;
  product_id: string;
  product_name_snapshot: string;
  brand_snapshot: string;
  category_snapshot: string;
  size_snapshot: string;
  sku_snapshot: string;
  barcode_snapshot: string;
  quantity: number;
  unit_price_paisa: number;
  unit_cost_paisa: number;
  line_discount_paisa: number;
  line_total_paisa: number;
  line_cogs_paisa: number;
  created_at: string;
}

export interface Sale {
  id: string;
  idempotency_key: string;
  receipt_number: string;
  cashier_id: string | null;
  cashier_name_snapshot: string;
  customer_id: string | null;
  customer_name_snapshot: string | null;
  status: SaleStatus;
  payment_method: PaymentMethod;
  subtotal_paisa: number;
  discount_paisa: number;
  tax_paisa: number;
  total_paisa: number;
  cogs_paisa: number;
  paid_paisa: number;
  change_paisa: number;
  credit_due_paisa: number;
  notes: string | null;
  source: "online" | "offline_sync";
  refund_reason: string | null;
  refunded_at: string | null;
  refunded_by: string | null;
  client_created_at: string | null;
  created_at: string;
  items?: SaleItem[];
  tendered_paisa?: number;
}

export interface Payment {
  id: string;
  idempotency_key: string | null;
  sale_id: string | null;
  customer_id: string | null;
  method: TenderMethod;
  amount_paisa: number;
  tendered_paisa: number | null;
  change_paisa: number;
  reference: string | null;
  notes: string | null;
  recorded_by: string | null;
  created_at: string;
}

export interface PurchaseItem {
  id: string;
  purchase_id: string;
  product_id: string;
  quantity: number;
  unit_cost_paisa: number;
  line_total_paisa: number;
  created_at: string;
  product_name?: string;
  size_spec?: string;
}

export interface Purchase {
  id: string;
  idempotency_key: string;
  supplier_id: string;
  supplier_name?: string;
  invoice_number: string;
  purchase_date: string;
  total_cost_paisa: number;
  paid_paisa: number;
  payable_due_paisa: number;
  notes: string | null;
  received_by: string | null;
  created_at: string;
  items?: PurchaseItem[];
}

export interface StockMovement {
  id: string;
  idempotency_key: string | null;
  product_id: string;
  product_name?: string;
  sku?: string;
  size_spec?: string;
  movement_type: StockMovementType;
  quantity_delta: number;
  stock_before: number;
  stock_after: number;
  unit_cost_paisa: number | null;
  reference_type: string;
  reference_id: string | null;
  reason: string;
  created_by: string | null;
  created_at: string;
}

export interface CustomerLedgerEntry {
  id: string;
  idempotency_key: string | null;
  customer_id: string;
  entry_type: CustomerLedgerType;
  amount_paisa: number;
  balance_before_paisa: number;
  balance_after_paisa: number;
  sale_id: string | null;
  payment_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface SupplierLedgerEntry {
  id: string;
  idempotency_key: string | null;
  supplier_id: string;
  entry_type: SupplierLedgerType;
  amount_paisa: number;
  balance_before_paisa: number;
  balance_after_paisa: number;
  purchase_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface SyncMetadataRecord {
  id: string;
  idempotency_key: string;
  device_id: string | null;
  sale_id: string | null;
  status: SyncStatus;
  payload: OfflineSalePayload;
  conflict_details: Array<{
    type: string;
    product_id?: string;
    product_name?: string;
    message: string;
    offline_price_paisa?: number;
    server_price_paisa?: number;
    requested_qty?: number;
    available_qty?: number;
  }> | null;
  error_message: string | null;
  synced_by: string | null;
  client_created_at: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface CartItem {
  product: Product;
  quantity: number;
  line_discount_paisa: number;
}

export interface OfflineSalePayload {
  idempotency_key: string;
  device_id: string;
  client_created_at: string;
  source: "online" | "offline_sync";
  payment_method: PaymentMethod;
  customer_id: string | null;
  customer_name?: string | null;
  order_discount_paisa: number;
  amount_tendered_paisa: number;
  notes: string | null;
  items: Array<{
    product_id: string;
    product_name: string;
    size_spec: string;
    barcode: string;
    quantity: number;
    expected_unit_price_paisa: number;
    line_discount_paisa: number;
  }>;
  estimated_total_paisa: number;
}

export interface QueuedOfflineSale {
  idempotency_key: string;
  payload: OfflineSalePayload;
  status: "pending" | "syncing" | "conflict" | "failed";
  attempts: number;
  last_error: string | null;
  conflicts: SyncMetadataRecord["conflict_details"];
  created_at: string;
  updated_at: string;
}

