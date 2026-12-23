-- =============================================================================
-- Butt Auto & Oil — Barcode POS & Inventory Management System
-- Migration 001: Core Normalized PostgreSQL Schema
-- =============================================================================
-- Currency convention: All monetary columns are stored as BIGINT in minor units
-- (paisa = 1/100 PKR). Floating-point types are never used for financial values.
-- Timezone convention: Display timestamps in Asia/Karachi (PKT, UTC+5).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('owner', 'cashier');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_method AS ENUM ('cash', 'credit', 'mixed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE tender_method AS ENUM ('cash', 'credit', 'bank_transfer', 'jazzcash', 'easypaisa');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE sale_status AS ENUM ('completed', 'refunded', 'voided', 'pending_review');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE stock_movement_type AS ENUM (
    'purchase_receipt',
    'sale',
    'sale_refund',
    'adjustment_in',
    'adjustment_out',
    'opening_stock',
    'reversal'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE customer_ledger_type AS ENUM ('credit_sale', 'payment', 'refund_credit', 'adjustment');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE supplier_ledger_type AS ENUM ('credit_purchase', 'payment', 'adjustment');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE sync_status AS ENUM ('synced', 'conflict', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- Sequences for human-readable internal barcodes (Code 128)
-- -----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS internal_barcode_seq START WITH 100100 INCREMENT BY 1 NO CYCLE;

-- -----------------------------------------------------------------------------
-- Helper trigger to keep updated_at current
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- 1. profiles (linked 1:1 to auth.users)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  role user_role NOT NULL DEFAULT 'cashier',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. app_settings (singleton row id = 1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  shop_name TEXT NOT NULL DEFAULT 'Butt Auto & Oil',
  shop_tagline TEXT NOT NULL DEFAULT 'Genuine Engine Oils, Lubricants & Auto Filters',
  address TEXT NOT NULL DEFAULT 'Near Shell Petrol Pump, Fruit Market, Lahore, Punjab, Pakistan',
  phone TEXT NOT NULL DEFAULT '0320-9432493 / 0323-5080914',
  receipt_paper_width SMALLINT NOT NULL DEFAULT 80 CHECK (receipt_paper_width IN (58, 80)),
  receipt_footer TEXT NOT NULL DEFAULT 'Thank you for visiting Butt Auto & Oil! Exchange within 3 days with receipt & unbroken seal.',
  currency_code TEXT NOT NULL DEFAULT 'PKR',
  currency_symbol TEXT NOT NULL DEFAULT 'Rs.',
  timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
  default_low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (default_low_stock_threshold >= 0),
  allow_cashier_discount BOOLEAN NOT NULL DEFAULT true,
  max_cashier_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 5.00 CHECK (max_cashier_discount_pct >= 0 AND max_cashier_discount_pct <= 100),
  allow_cashier_credit_sale BOOLEAN NOT NULL DEFAULT false,
  allow_negative_stock BOOLEAN NOT NULL DEFAULT false,
  tax_enabled BOOLEAN NOT NULL DEFAULT false,
  tax_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (tax_rate_pct >= 0 AND tax_rate_pct <= 100),
  updated_by UUID REFERENCES profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO app_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TRIGGER trg_app_settings_updated_at
  BEFORE UPDATE ON app_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. categories
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. suppliers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  contact_person TEXT,
  phone TEXT,
  address TEXT,
  notes TEXT,
  payable_balance_paisa BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers USING gin (name gin_trgm_ops);

CREATE TRIGGER trg_suppliers_updated_at
  BEFORE UPDATE ON suppliers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. products
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  brand TEXT NOT NULL CHECK (char_length(trim(brand)) >= 1),
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  supplier_id UUID REFERENCES suppliers(id) ON DELETE SET NULL,
  sku TEXT NOT NULL UNIQUE CHECK (char_length(trim(sku)) >= 2),
  internal_barcode TEXT NOT NULL UNIQUE CHECK (char_length(trim(internal_barcode)) >= 4),
  manufacturer_barcode TEXT UNIQUE CHECK (manufacturer_barcode IS NULL OR char_length(trim(manufacturer_barcode)) >= 4),
  size_spec TEXT NOT NULL DEFAULT '1L',
  unit TEXT NOT NULL DEFAULT 'Bottle',
  purchase_cost_paisa BIGINT NOT NULL DEFAULT 0 CHECK (purchase_cost_paisa >= 0),
  avg_cost_paisa BIGINT NOT NULL DEFAULT 0 CHECK (avg_cost_paisa >= 0),
  retail_price_paisa BIGINT NOT NULL CHECK (retail_price_paisa >= 0),
  wholesale_price_paisa BIGINT CHECK (wholesale_price_paisa IS NULL OR wholesale_price_paisa >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0,
  min_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (min_stock_threshold >= 0),
  image_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Fast exact lookup indexes for USB barcode scanners
CREATE INDEX IF NOT EXISTS idx_products_internal_barcode ON products (internal_barcode);
CREATE INDEX IF NOT EXISTS idx_products_manufacturer_barcode ON products (manufacturer_barcode) WHERE manufacturer_barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_sku ON products (sku);
CREATE INDEX IF NOT EXISTS idx_products_active_stock ON products (is_active, stock_qty, min_stock_threshold);
CREATE INDEX IF NOT EXISTS idx_products_category_id ON products (category_id);
CREATE INDEX IF NOT EXISTS idx_products_supplier_id ON products (supplier_id);
-- Trigram indexes for instant partial search in POS
CREATE INDEX IF NOT EXISTS idx_products_name_trgm ON products USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_brand_trgm ON products USING gin (brand gin_trgm_ops);

CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. customers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  phone TEXT,
  notes TEXT,
  credit_limit_paisa BIGINT CHECK (credit_limit_paisa IS NULL OR credit_limit_paisa >= 0),
  balance_paisa BIGINT NOT NULL DEFAULT 0, -- positive = customer owes shop
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_name_trgm ON customers USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers (phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_balance ON customers (balance_paisa) WHERE balance_paisa > 0;

CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. daily_receipt_counters (race-free daily sequential receipts in PKT)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS daily_receipt_counters (
  counter_date DATE PRIMARY KEY,
  last_seq INTEGER NOT NULL DEFAULT 0
);

-- -----------------------------------------------------------------------------
-- 8. sales
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  receipt_number TEXT NOT NULL UNIQUE,
  cashier_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  cashier_name_snapshot TEXT NOT NULL DEFAULT 'Staff',
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  customer_name_snapshot TEXT,
  status sale_status NOT NULL DEFAULT 'completed',
  payment_method payment_method NOT NULL DEFAULT 'cash',
  subtotal_paisa BIGINT NOT NULL CHECK (subtotal_paisa >= 0),
  discount_paisa BIGINT NOT NULL DEFAULT 0 CHECK (discount_paisa >= 0),
  tax_paisa BIGINT NOT NULL DEFAULT 0 CHECK (tax_paisa >= 0),
  total_paisa BIGINT NOT NULL CHECK (total_paisa >= 0),
  cogs_paisa BIGINT NOT NULL DEFAULT 0 CHECK (cogs_paisa >= 0),
  paid_paisa BIGINT NOT NULL DEFAULT 0 CHECK (paid_paisa >= 0),
  change_paisa BIGINT NOT NULL DEFAULT 0 CHECK (change_paisa >= 0),
  credit_due_paisa BIGINT NOT NULL DEFAULT 0 CHECK (credit_due_paisa >= 0),
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'offline_sync')),
  refund_reason TEXT,
  refunded_at TIMESTAMPTZ,
  refunded_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  client_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_receipt_number ON sales (receipt_number);
CREATE INDEX IF NOT EXISTS idx_sales_cashier_id ON sales (cashier_id);
CREATE INDEX IF NOT EXISTS idx_sales_customer_id ON sales (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_status ON sales (status);

-- -----------------------------------------------------------------------------
-- 9. sale_items (snapshots preserve historical receipt & COGS integrity)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name_snapshot TEXT NOT NULL,
  brand_snapshot TEXT NOT NULL DEFAULT '',
  category_snapshot TEXT NOT NULL DEFAULT '',
  size_snapshot TEXT NOT NULL DEFAULT '',
  sku_snapshot TEXT NOT NULL DEFAULT '',
  barcode_snapshot TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paisa BIGINT NOT NULL CHECK (unit_price_paisa >= 0),
  unit_cost_paisa BIGINT NOT NULL CHECK (unit_cost_paisa >= 0),
  line_discount_paisa BIGINT NOT NULL DEFAULT 0 CHECK (line_discount_paisa >= 0),
  line_total_paisa BIGINT NOT NULL CHECK (line_total_paisa >= 0),
  line_cogs_paisa BIGINT NOT NULL CHECK (line_cogs_paisa >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items (sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_product_id ON sale_items (product_id);

-- -----------------------------------------------------------------------------
-- 10. payments (sale payments AND customer credit repayments)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT UNIQUE,
  sale_id UUID REFERENCES sales(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES customers(id) ON DELETE RESTRICT,
  method tender_method NOT NULL DEFAULT 'cash',
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa > 0),
  tendered_paisa BIGINT CHECK (tendered_paisa IS NULL OR tendered_paisa >= 0),
  change_paisa BIGINT NOT NULL DEFAULT 0 CHECK (change_paisa >= 0),
  reference TEXT,
  notes TEXT,
  recorded_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (sale_id IS NOT NULL OR customer_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_payments_sale_id ON payments (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_customer_id ON payments (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments (created_at DESC);

-- -----------------------------------------------------------------------------
-- 11. purchases & purchase_items
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL CHECK (char_length(trim(invoice_number)) >= 1),
  purchase_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Karachi')::DATE),
  total_cost_paisa BIGINT NOT NULL CHECK (total_cost_paisa >= 0),
  paid_paisa BIGINT NOT NULL DEFAULT 0 CHECK (paid_paisa >= 0),
  payable_due_paisa BIGINT NOT NULL DEFAULT 0 CHECK (payable_due_paisa >= 0),
  notes TEXT,
  received_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_purchases_supplier_id ON purchases (supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases (purchase_date DESC);

CREATE TABLE IF NOT EXISTS purchase_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id UUID NOT NULL REFERENCES purchases(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost_paisa BIGINT NOT NULL CHECK (unit_cost_paisa >= 0),
  line_total_paisa BIGINT NOT NULL CHECK (line_total_paisa >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase_id ON purchase_items (purchase_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_product_id ON purchase_items (product_id);

-- -----------------------------------------------------------------------------
-- 12. stock_movements (IMMUTABLE audit ledger)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT UNIQUE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  movement_type stock_movement_type NOT NULL,
  quantity_delta INTEGER NOT NULL CHECK (quantity_delta <> 0),
  stock_before INTEGER NOT NULL,
  stock_after INTEGER NOT NULL,
  unit_cost_paisa BIGINT CHECK (unit_cost_paisa IS NULL OR unit_cost_paisa >= 0),
  reference_type TEXT NOT NULL CHECK (reference_type IN ('sale', 'purchase', 'refund', 'adjustment', 'opening', 'reversal')),
  reference_id UUID,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 2),
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id ON stock_movements (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at ON stock_movements (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_reference ON stock_movements (reference_type, reference_id);

-- -----------------------------------------------------------------------------
-- 13. customer_ledger (IMMUTABLE receivable ledger)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT UNIQUE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  entry_type customer_ledger_type NOT NULL,
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa <> 0),
  balance_before_paisa BIGINT NOT NULL,
  balance_after_paisa BIGINT NOT NULL,
  sale_id UUID REFERENCES sales(id) ON DELETE RESTRICT,
  payment_id UUID REFERENCES payments(id) ON DELETE RESTRICT,
  notes TEXT,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_ledger_customer_id ON customer_ledger (customer_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 14. supplier_ledger (IMMUTABLE payable ledger)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS supplier_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT UNIQUE,
  supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  entry_type supplier_ledger_type NOT NULL,
  amount_paisa BIGINT NOT NULL CHECK (amount_paisa <> 0),
  balance_before_paisa BIGINT NOT NULL,
  balance_after_paisa BIGINT NOT NULL,
  purchase_id UUID REFERENCES purchases(id) ON DELETE RESTRICT,
  notes TEXT,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_supplier_ledger_supplier_id ON supplier_ledger (supplier_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 15. sync_metadata (offline POS queue reconciliation & conflict audit)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_metadata (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  device_id TEXT,
  sale_id UUID REFERENCES sales(id) ON DELETE SET NULL,
  status sync_status NOT NULL,
  payload JSONB NOT NULL,
  conflict_details JSONB,
  error_message TEXT,
  synced_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  client_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_metadata_status ON sync_metadata (status, created_at DESC);

-- -----------------------------------------------------------------------------
-- Immutability guards for financial & stock ledgers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is an immutable audit ledger. % operations are forbidden.', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_movements_immutable ON stock_movements;
CREATE TRIGGER trg_stock_movements_immutable
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

DROP TRIGGER IF EXISTS trg_customer_ledger_immutable ON customer_ledger;
CREATE TRIGGER trg_customer_ledger_immutable
  BEFORE UPDATE OR DELETE ON customer_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

DROP TRIGGER IF EXISTS trg_supplier_ledger_immutable ON supplier_ledger;
CREATE TRIGGER trg_supplier_ledger_immutable
  BEFORE UPDATE OR DELETE ON supplier_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

