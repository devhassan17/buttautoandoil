-- =============================================================================
-- Butt Auto & Oil — Barcode POS & Inventory Management System
-- Migration 002: Security Helpers, Atomic RPCs & Row Level Security (RLS)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Role & Auth Helper Functions
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION is_active_user()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid() AND is_active = true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION current_user_role()
RETURNS user_role AS $$
  SELECT role FROM profiles
  WHERE id = auth.uid() AND is_active = true;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION is_owner()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid() AND role = 'owner' AND is_active = true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Auto-create profile row on auth.users signup (single Admin role)
CREATE OR REPLACE FUNCTION handle_new_auth_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, role, is_active)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''), 'Admin'),
    NEW.email,
    'owner',
    true
  )
  ON CONFLICT (id) DO UPDATE
    SET role = 'owner', is_active = true;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- Generators: Unique Internal Code 128 Barcode & Daily PKT Receipt Number
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION generate_internal_barcode()
RETURNS TEXT AS $$
DECLARE
  v_seq BIGINT;
BEGIN
  v_seq := nextval('internal_barcode_seq');
  RETURN 'BAO' || lpad(v_seq::TEXT, 6, '0');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION generate_receipt_number()
RETURNS TEXT AS $$
DECLARE
  v_date DATE := (now() AT TIME ZONE 'Asia/Karachi')::DATE;
  v_seq INTEGER;
BEGIN
  INSERT INTO daily_receipt_counters (counter_date, last_seq)
  VALUES (v_date, 1)
  ON CONFLICT (counter_date)
  DO UPDATE SET last_seq = daily_receipt_counters.last_seq + 1
  RETURNING last_seq INTO v_seq;

  RETURN 'BAO-' || to_char(v_date, 'YYYYMMDD') || '-' || lpad(v_seq::TEXT, 4, '0');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------------------------------
-- RPC 1: complete_sale (Atomic, idempotent, server-verified prices & COGS)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION complete_sale(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_role user_role;
  v_cashier_name TEXT;
  v_settings app_settings%ROWTYPE;

  v_idempotency_key TEXT;
  v_existing_sale sales%ROWTYPE;
  v_source TEXT;
  v_device_id TEXT;
  v_client_created_at TIMESTAMPTZ;

  v_payment_method payment_method;
  v_customer_id UUID;
  v_customer customers%ROWTYPE;
  v_notes TEXT;
  v_order_discount_paisa BIGINT := 0;
  v_tendered_paisa BIGINT := 0;
  v_credit_due_paisa BIGINT := 0;

  v_items JSONB;
  v_item JSONB;
  v_product_id UUID;
  v_qty INTEGER;
  v_line_discount_paisa BIGINT;
  v_client_unit_price_paisa BIGINT;
  v_product products%ROWTYPE;
  v_category_name TEXT;

  v_subtotal_paisa BIGINT := 0;
  v_line_discounts_total BIGINT := 0;
  v_total_discount_paisa BIGINT := 0;
  v_taxable_paisa BIGINT := 0;
  v_tax_paisa BIGINT := 0;
  v_total_paisa BIGINT := 0;
  v_cogs_paisa BIGINT := 0;
  v_paid_paisa BIGINT := 0;
  v_change_paisa BIGINT := 0;
  v_max_allowed_discount BIGINT;

  v_sale_id UUID;
  v_receipt_number TEXT;
  v_payment_id UUID;
  v_conflicts JSONB := '[]'::JSONB;
  v_prepared_items JSONB := '[]'::JSONB;
  v_pi JSONB;
  v_line_gross BIGINT;
  v_line_net BIGINT;
  v_line_cogs BIGINT;
BEGIN
  -- 1. Auth & role check
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role, full_name INTO v_role, v_cashier_name
  FROM profiles WHERE id = v_user_id AND is_active = true;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Active user profile not found';
  END IF;

  SELECT * INTO v_settings FROM app_settings WHERE id = 1;

  -- 2. Parse inputs
  v_idempotency_key := NULLIF(trim(p_payload ->> 'idempotency_key'), '');
  IF v_idempotency_key IS NULL OR char_length(v_idempotency_key) < 8 THEN
    RAISE EXCEPTION 'Valid idempotency_key is required';
  END IF;

  -- 3. Idempotency check (return existing sale on duplicate click/retry/sync)
  SELECT * INTO v_existing_sale FROM sales WHERE idempotency_key = v_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'completed',
      'duplicate', true,
      'sale_id', v_existing_sale.id,
      'receipt_number', v_existing_sale.receipt_number,
      'total_paisa', v_existing_sale.total_paisa,
      'paid_paisa', v_existing_sale.paid_paisa,
      'change_paisa', v_existing_sale.change_paisa,
      'credit_due_paisa', v_existing_sale.credit_due_paisa
    );
  END IF;

  v_source := COALESCE(NULLIF(p_payload ->> 'source', ''), 'online');
  IF v_source NOT IN ('online', 'offline_sync') THEN
    v_source := 'online';
  END IF;

  v_device_id := NULLIF(trim(p_payload ->> 'device_id'), '');
  IF p_payload ? 'client_created_at' AND NULLIF(p_payload ->> 'client_created_at', '') IS NOT NULL THEN
    v_client_created_at := (p_payload ->> 'client_created_at')::TIMESTAMPTZ;
  END IF;

  v_payment_method := COALESCE(NULLIF(p_payload ->> 'payment_method', ''), 'cash')::payment_method;
  v_notes := NULLIF(trim(p_payload ->> 'notes'), '');
  v_order_discount_paisa := GREATEST(0, COALESCE((p_payload ->> 'order_discount_paisa')::BIGINT, 0));
  v_tendered_paisa := GREATEST(0, COALESCE((p_payload ->> 'amount_tendered_paisa')::BIGINT, 0));

  IF p_payload ? 'customer_id' AND NULLIF(p_payload ->> 'customer_id', '') IS NOT NULL THEN
    v_customer_id := (p_payload ->> 'customer_id')::UUID;
  END IF;

  v_items := p_payload -> 'items';
  IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'Cart must contain at least one item';
  END IF;

  -- 4. Permission checks for credit sales
  IF v_payment_method IN ('credit', 'mixed') THEN
    IF v_role = 'cashier' AND NOT v_settings.allow_cashier_credit_sale THEN
      RAISE EXCEPTION 'Cashiers are not permitted to process credit sales';
    END IF;
    IF v_customer_id IS NULL THEN
      RAISE EXCEPTION 'Customer must be selected for credit sales';
    END IF;
  END IF;

  IF v_customer_id IS NOT NULL THEN
    SELECT * INTO v_customer FROM customers WHERE id = v_customer_id AND is_active = true FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected customer not found or inactive';
    END IF;
  END IF;

  -- 5. Lock products in deterministic order (sorted by product_id) to avoid deadlocks
  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(v_items)
    ORDER BY (value ->> 'product_id')
  LOOP
    v_product_id := (v_item ->> 'product_id')::UUID;
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_line_discount_paisa := GREATEST(0, COALESCE((v_item ->> 'line_discount_paisa')::BIGINT, 0));

    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Each item must have a positive integer quantity';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = v_product_id FOR UPDATE;
    IF NOT FOUND THEN
      IF v_source = 'offline_sync' THEN
        v_conflicts := v_conflicts || jsonb_build_object(
          'type', 'missing_product',
          'product_id', v_product_id,
          'message', 'Product no longer exists in catalog'
        );
        CONTINUE;
      ELSE
        RAISE EXCEPTION 'Product % not found', v_product_id;
      END IF;
    END IF;

    IF NOT v_product.is_active THEN
      IF v_source = 'offline_sync' THEN
        v_conflicts := v_conflicts || jsonb_build_object(
          'type', 'inactive_product',
          'product_id', v_product_id,
          'product_name', v_product.name,
          'message', format('%s is archived/inactive', v_product.name)
        );
      ELSE
        RAISE EXCEPTION 'Product "%" is inactive and cannot be sold', v_product.name;
      END IF;
    END IF;

    -- Detect price change conflict for offline sync
    IF v_source = 'offline_sync' AND v_item ? 'expected_unit_price_paisa' THEN
      v_client_unit_price_paisa := (v_item ->> 'expected_unit_price_paisa')::BIGINT;
      IF v_client_unit_price_paisa IS DISTINCT FROM v_product.retail_price_paisa THEN
        v_conflicts := v_conflicts || jsonb_build_object(
          'type', 'price_mismatch',
          'product_id', v_product.id,
          'product_name', v_product.name,
          'offline_price_paisa', v_client_unit_price_paisa,
          'server_price_paisa', v_product.retail_price_paisa,
          'message', format('Price changed for %s since offline capture', v_product.name)
        );
      END IF;
    END IF;

    -- Stock availability check
    IF NOT v_settings.allow_negative_stock AND v_product.stock_qty < v_qty THEN
      IF v_source = 'offline_sync' THEN
        v_conflicts := v_conflicts || jsonb_build_object(
          'type', 'insufficient_stock',
          'product_id', v_product.id,
          'product_name', v_product.name,
          'requested_qty', v_qty,
          'available_qty', v_product.stock_qty,
          'message', format('Only %s in stock for %s (requested %s)', v_product.stock_qty, v_product.name, v_qty)
        );
      ELSE
        RAISE EXCEPTION 'Insufficient stock for "%". Available: %, Requested: %',
          v_product.name, v_product.stock_qty, v_qty;
      END IF;
    END IF;

    SELECT name INTO v_category_name FROM categories WHERE id = v_product.category_id;

    -- Authoritative server-side line calculations
    v_line_gross := v_product.retail_price_paisa * v_qty;
    IF v_line_discount_paisa > v_line_gross THEN
      RAISE EXCEPTION 'Line discount exceeds line subtotal for "%"', v_product.name;
    END IF;

    v_line_net := v_line_gross - v_line_discount_paisa;
    v_line_cogs := v_product.avg_cost_paisa * v_qty;

    v_subtotal_paisa := v_subtotal_paisa + v_line_gross;
    v_line_discounts_total := v_line_discounts_total + v_line_discount_paisa;
    v_cogs_paisa := v_cogs_paisa + v_line_cogs;

    v_prepared_items := v_prepared_items || jsonb_build_object(
      'product_id', v_product.id,
      'product_name_snapshot', v_product.name,
      'brand_snapshot', v_product.brand,
      'category_snapshot', COALESCE(v_category_name, 'Uncategorized'),
      'size_snapshot', v_product.size_spec,
      'sku_snapshot', v_product.sku,
      'barcode_snapshot', v_product.internal_barcode,
      'quantity', v_qty,
      'unit_price_paisa', v_product.retail_price_paisa,
      'unit_cost_paisa', v_product.avg_cost_paisa,
      'line_discount_paisa', v_line_discount_paisa,
      'line_total_paisa', v_line_net,
      'line_cogs_paisa', v_line_cogs,
      'stock_before', v_product.stock_qty
    );
  END LOOP;

  -- 6. If offline sync encountered conflicts, record for Owner review instead of corrupting stock
  IF v_source = 'offline_sync' AND jsonb_array_length(v_conflicts) > 0 THEN
    INSERT INTO sync_metadata (
      idempotency_key, device_id, status, payload, conflict_details,
      error_message, synced_by, client_created_at
    ) VALUES (
      v_idempotency_key, v_device_id, 'conflict', p_payload, v_conflicts,
      'Offline sale flagged for manual review due to stock or price conflict.',
      v_user_id, v_client_created_at
    )
    ON CONFLICT (idempotency_key) DO UPDATE SET
      conflict_details = EXCLUDED.conflict_details,
      status = 'conflict';

    RETURN jsonb_build_object(
      'status', 'conflict',
      'duplicate', false,
      'conflicts', v_conflicts,
      'message', 'Transaction flagged for owner review due to conflict.'
    );
  END IF;

  -- 7. Totals & discount permission validation
  v_total_discount_paisa := v_line_discounts_total + v_order_discount_paisa;
  IF v_total_discount_paisa > v_subtotal_paisa THEN
    RAISE EXCEPTION 'Total discount cannot exceed subtotal';
  END IF;

  IF v_total_discount_paisa > 0 AND v_role = 'cashier' THEN
    IF NOT v_settings.allow_cashier_discount THEN
      RAISE EXCEPTION 'Cashiers are not permitted to apply discounts';
    END IF;
    v_max_allowed_discount := floor(v_subtotal_paisa * v_settings.max_cashier_discount_pct / 100.0)::BIGINT;
    IF v_total_discount_paisa > v_max_allowed_discount THEN
      RAISE EXCEPTION 'Discount exceeds cashier limit of %%%', v_settings.max_cashier_discount_pct;
    END IF;
  END IF;

  v_taxable_paisa := v_subtotal_paisa - v_total_discount_paisa;
  IF v_settings.tax_enabled AND v_settings.tax_rate_pct > 0 THEN
    v_tax_paisa := round(v_taxable_paisa * v_settings.tax_rate_pct / 100.0)::BIGINT;
  END IF;

  v_total_paisa := v_taxable_paisa + v_tax_paisa;

  -- 8. Payment & change calculation
  IF v_payment_method = 'cash' THEN
    IF v_tendered_paisa < v_total_paisa THEN
      RAISE EXCEPTION 'Cash received (%) is less than grand total (%)', v_tendered_paisa, v_total_paisa;
    END IF;
    v_paid_paisa := v_total_paisa;
    v_change_paisa := v_tendered_paisa - v_total_paisa;
    v_credit_due_paisa := 0;
  ELSIF v_payment_method = 'credit' THEN
    v_tendered_paisa := 0;
    v_paid_paisa := 0;
    v_change_paisa := 0;
    v_credit_due_paisa := v_total_paisa;
  ELSE -- mixed
    IF v_tendered_paisa <= 0 OR v_tendered_paisa >= v_total_paisa THEN
      RAISE EXCEPTION 'Mixed payment requires partial cash tendered greater than 0 and less than total';
    END IF;
    v_paid_paisa := v_tendered_paisa;
    v_change_paisa := 0;
    v_credit_due_paisa := v_total_paisa - v_tendered_paisa;
  END IF;

  -- Check customer credit limit if set
  IF v_credit_due_paisa > 0 AND v_customer.credit_limit_paisa IS NOT NULL THEN
    IF (v_customer.balance_paisa + v_credit_due_paisa) > v_customer.credit_limit_paisa THEN
      RAISE EXCEPTION 'Sale exceeds customer credit limit';
    END IF;
  END IF;

  -- 9. Insert sale
  v_receipt_number := generate_receipt_number();

  INSERT INTO sales (
    idempotency_key, receipt_number, cashier_id, cashier_name_snapshot,
    customer_id, customer_name_snapshot, status, payment_method,
    subtotal_paisa, discount_paisa, tax_paisa, total_paisa, cogs_paisa,
    paid_paisa, change_paisa, credit_due_paisa, notes, source, client_created_at
  ) VALUES (
    v_idempotency_key, v_receipt_number, v_user_id, v_cashier_name,
    v_customer_id, v_customer.name, 'completed', v_payment_method,
    v_subtotal_paisa, v_total_discount_paisa, v_tax_paisa, v_total_paisa, v_cogs_paisa,
    v_paid_paisa, v_change_paisa, v_credit_due_paisa, v_notes, v_source, v_client_created_at
  )
  RETURNING id INTO v_sale_id;

  -- 10. Insert sale items, deduct stock & record immutable stock movements
  FOR v_pi IN SELECT value FROM jsonb_array_elements(v_prepared_items)
  LOOP
    INSERT INTO sale_items (
      sale_id, product_id, product_name_snapshot, brand_snapshot,
      category_snapshot, size_snapshot, sku_snapshot, barcode_snapshot,
      quantity, unit_price_paisa, unit_cost_paisa,
      line_discount_paisa, line_total_paisa, line_cogs_paisa
    ) VALUES (
      v_sale_id,
      (v_pi ->> 'product_id')::UUID,
      v_pi ->> 'product_name_snapshot',
      v_pi ->> 'brand_snapshot',
      v_pi ->> 'category_snapshot',
      v_pi ->> 'size_snapshot',
      v_pi ->> 'sku_snapshot',
      v_pi ->> 'barcode_snapshot',
      (v_pi ->> 'quantity')::INTEGER,
      (v_pi ->> 'unit_price_paisa')::BIGINT,
      (v_pi ->> 'unit_cost_paisa')::BIGINT,
      (v_pi ->> 'line_discount_paisa')::BIGINT,
      (v_pi ->> 'line_total_paisa')::BIGINT,
      (v_pi ->> 'line_cogs_paisa')::BIGINT
    );

    UPDATE products
    SET stock_qty = stock_qty - (v_pi ->> 'quantity')::INTEGER,
        version = version + 1
    WHERE id = (v_pi ->> 'product_id')::UUID;

    INSERT INTO stock_movements (
      idempotency_key, product_id, movement_type, quantity_delta,
      stock_before, stock_after, unit_cost_paisa,
      reference_type, reference_id, reason, created_by
    ) VALUES (
      v_idempotency_key || ':item:' || (v_pi ->> 'product_id'),
      (v_pi ->> 'product_id')::UUID,
      'sale',
      -(v_pi ->> 'quantity')::INTEGER,
      (v_pi ->> 'stock_before')::INTEGER,
      (v_pi ->> 'stock_before')::INTEGER - (v_pi ->> 'quantity')::INTEGER,
      (v_pi ->> 'unit_cost_paisa')::BIGINT,
      'sale',
      v_sale_id,
      'POS Sale ' || v_receipt_number,
      v_user_id
    );
  END LOOP;

  -- 11. Record cash payment if any
  IF v_paid_paisa > 0 THEN
    INSERT INTO payments (
      idempotency_key, sale_id, customer_id, method,
      amount_paisa, tendered_paisa, change_paisa, notes, recorded_by
    ) VALUES (
      v_idempotency_key || ':pay',
      v_sale_id,
      v_customer_id,
      'cash',
      v_paid_paisa,
      v_tendered_paisa,
      v_change_paisa,
      'POS Cash Payment ' || v_receipt_number,
      v_user_id
    )
    RETURNING id INTO v_payment_id;
  END IF;

  -- 12. Record customer receivable ledger entry if credit due
  IF v_credit_due_paisa > 0 THEN
    UPDATE customers
    SET balance_paisa = balance_paisa + v_credit_due_paisa
    WHERE id = v_customer_id;

    INSERT INTO customer_ledger (
      idempotency_key, customer_id, entry_type, amount_paisa,
      balance_before_paisa, balance_after_paisa, sale_id, notes, created_by
    ) VALUES (
      v_idempotency_key || ':credit',
      v_customer_id,
      'credit_sale',
      v_credit_due_paisa,
      v_customer.balance_paisa,
      v_customer.balance_paisa + v_credit_due_paisa,
      v_sale_id,
      'Credit Sale ' || v_receipt_number,
      v_user_id
    );
  END IF;

  -- 13. Mark sync metadata if offline sale succeeded
  IF v_source = 'offline_sync' THEN
    INSERT INTO sync_metadata (
      idempotency_key, device_id, sale_id, status, payload,
      synced_by, client_created_at, resolved_at, resolved_by
    ) VALUES (
      v_idempotency_key, v_device_id, v_sale_id, 'synced', p_payload,
      v_user_id, v_client_created_at, now(), v_user_id
    )
    ON CONFLICT (idempotency_key) DO UPDATE SET
      sale_id = EXCLUDED.sale_id,
      status = 'synced',
      resolved_at = now(),
      resolved_by = v_user_id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'completed',
    'duplicate', false,
    'sale_id', v_sale_id,
    'receipt_number', v_receipt_number,
    'subtotal_paisa', v_subtotal_paisa,
    'discount_paisa', v_total_discount_paisa,
    'tax_paisa', v_tax_paisa,
    'total_paisa', v_total_paisa,
    'paid_paisa', v_paid_paisa,
    'change_paisa', v_change_paisa,
    'credit_due_paisa', v_credit_due_paisa
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------------------------------
-- RPC 2: receive_purchase (Owner only, weighted-average cost update, idempotent)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION receive_purchase(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_idempotency_key TEXT;
  v_existing purchases%ROWTYPE;
  v_supplier_id UUID;
  v_supplier suppliers%ROWTYPE;
  v_invoice_number TEXT;
  v_purchase_date DATE;
  v_paid_paisa BIGINT;
  v_notes TEXT;
  v_items JSONB;
  v_item JSONB;
  v_product_id UUID;
  v_qty INTEGER;
  v_unit_cost_paisa BIGINT;
  v_product products%ROWTYPE;
  v_total_cost_paisa BIGINT := 0;
  v_payable_due_paisa BIGINT := 0;
  v_purchase_id UUID;
  v_new_avg_cost BIGINT;
  v_new_stock INTEGER;
  v_effective_old_stock INTEGER;
BEGIN
  IF NOT is_owner() THEN
    RAISE EXCEPTION 'Only Owner/Admin can receive supplier stock';
  END IF;

  v_idempotency_key := NULLIF(trim(p_payload ->> 'idempotency_key'), '');
  IF v_idempotency_key IS NULL OR char_length(v_idempotency_key) < 8 THEN
    RAISE EXCEPTION 'Valid idempotency_key is required';
  END IF;

  SELECT * INTO v_existing FROM purchases WHERE idempotency_key = v_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object('duplicate', true, 'purchase_id', v_existing.id, 'total_cost_paisa', v_existing.total_cost_paisa);
  END IF;

  v_supplier_id := (p_payload ->> 'supplier_id')::UUID;
  SELECT * INTO v_supplier FROM suppliers WHERE id = v_supplier_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier not found';
  END IF;

  v_invoice_number := NULLIF(trim(p_payload ->> 'invoice_number'), '');
  IF v_invoice_number IS NULL THEN
    RAISE EXCEPTION 'Invoice number is required';
  END IF;

  v_purchase_date := COALESCE(NULLIF(p_payload ->> 'purchase_date', '')::DATE, (now() AT TIME ZONE 'Asia/Karachi')::DATE);
  v_paid_paisa := GREATEST(0, COALESCE((p_payload ->> 'paid_paisa')::BIGINT, 0));
  v_notes := NULLIF(trim(p_payload ->> 'notes'), '');
  v_items := p_payload -> 'items';

  IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'Purchase must contain at least one item';
  END IF;

  -- Compute total first
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_unit_cost_paisa := (v_item ->> 'unit_cost_paisa')::BIGINT;
    IF v_qty <= 0 OR v_unit_cost_paisa < 0 THEN
      RAISE EXCEPTION 'Invalid purchase quantity or unit cost';
    END IF;
    v_total_cost_paisa := v_total_cost_paisa + (v_qty * v_unit_cost_paisa);
  END LOOP;

  IF v_paid_paisa > v_total_cost_paisa THEN
    RAISE EXCEPTION 'Paid amount cannot exceed purchase total cost';
  END IF;

  v_payable_due_paisa := v_total_cost_paisa - v_paid_paisa;

  INSERT INTO purchases (
    idempotency_key, supplier_id, invoice_number, purchase_date,
    total_cost_paisa, paid_paisa, payable_due_paisa, notes, received_by
  ) VALUES (
    v_idempotency_key, v_supplier_id, v_invoice_number, v_purchase_date,
    v_total_cost_paisa, v_paid_paisa, v_payable_due_paisa, v_notes, v_user_id
  )
  RETURNING id INTO v_purchase_id;

  -- Update products with weighted-average cost & record stock movements
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(v_items) ORDER BY (value ->> 'product_id')
  LOOP
    v_product_id := (v_item ->> 'product_id')::UUID;
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_unit_cost_paisa := (v_item ->> 'unit_cost_paisa')::BIGINT;

    SELECT * INTO v_product FROM products WHERE id = v_product_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % not found', v_product_id;
    END IF;

    -- Weighted-average cost calculation (handles zero/negative opening stock cleanly)
    v_effective_old_stock := GREATEST(0, v_product.stock_qty);
    IF v_effective_old_stock + v_qty > 0 THEN
      v_new_avg_cost := round(
        ((v_effective_old_stock::NUMERIC * v_product.avg_cost_paisa) + (v_qty::NUMERIC * v_unit_cost_paisa))
        / (v_effective_old_stock + v_qty)
      )::BIGINT;
    ELSE
      v_new_avg_cost := v_unit_cost_paisa;
    END IF;

    v_new_stock := v_product.stock_qty + v_qty;

    INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_cost_paisa, line_total_paisa)
    VALUES (v_purchase_id, v_product_id, v_qty, v_unit_cost_paisa, v_qty * v_unit_cost_paisa);

    UPDATE products
    SET stock_qty = v_new_stock,
        purchase_cost_paisa = v_unit_cost_paisa,
        avg_cost_paisa = v_new_avg_cost,
        version = version + 1
    WHERE id = v_product_id;

    INSERT INTO stock_movements (
      idempotency_key, product_id, movement_type, quantity_delta,
      stock_before, stock_after, unit_cost_paisa,
      reference_type, reference_id, reason, created_by
    ) VALUES (
      v_idempotency_key || ':recv:' || v_product_id,
      v_product_id,
      'purchase_receipt',
      v_qty,
      v_product.stock_qty,
      v_new_stock,
      v_unit_cost_paisa,
      'purchase',
      v_purchase_id,
      'Purchase Invoice ' || v_invoice_number || ' from ' || v_supplier.name,
      v_user_id
    );
  END LOOP;

  -- Record supplier payable ledger entry if credit purchase
  IF v_payable_due_paisa > 0 THEN
    UPDATE suppliers
    SET payable_balance_paisa = payable_balance_paisa + v_payable_due_paisa
    WHERE id = v_supplier_id;

    INSERT INTO supplier_ledger (
      idempotency_key, supplier_id, entry_type, amount_paisa,
      balance_before_paisa, balance_after_paisa, purchase_id, notes, created_by
    ) VALUES (
      v_idempotency_key || ':payable',
      v_supplier_id,
      'credit_purchase',
      v_payable_due_paisa,
      v_supplier.payable_balance_paisa,
      v_supplier.payable_balance_paisa + v_payable_due_paisa,
      v_purchase_id,
      'Invoice ' || v_invoice_number,
      v_user_id
    );
  END IF;

  RETURN jsonb_build_object(
    'duplicate', false,
    'purchase_id', v_purchase_id,
    'total_cost_paisa', v_total_cost_paisa,
    'payable_due_paisa', v_payable_due_paisa
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------------------------------
-- RPC 3: adjust_stock (Owner only, mandatory reason, idempotent)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adjust_stock(
  p_product_id UUID,
  p_quantity_delta INTEGER,
  p_reason TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_product products%ROWTYPE;
  v_existing stock_movements%ROWTYPE;
  v_new_stock INTEGER;
  v_movement_type stock_movement_type;
BEGIN
  IF NOT is_owner() THEN
    RAISE EXCEPTION 'Only Owner/Admin can adjust stock manually';
  END IF;

  IF p_quantity_delta = 0 THEN
    RAISE EXCEPTION 'Adjustment quantity cannot be zero';
  END IF;

  IF p_reason IS NULL OR char_length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'A clear reason (at least 3 characters) is mandatory for stock adjustments';
  END IF;

  SELECT * INTO v_existing FROM stock_movements WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object('duplicate', true, 'stock_after', v_existing.stock_after);
  END IF;

  SELECT * INTO v_product FROM products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found';
  END IF;

  v_new_stock := v_product.stock_qty + p_quantity_delta;
  IF v_new_stock < 0 THEN
    RAISE EXCEPTION 'Adjustment would result in negative stock (current: %, delta: %)', v_product.stock_qty, p_quantity_delta;
  END IF;

  v_movement_type := CASE WHEN p_quantity_delta > 0 THEN 'adjustment_in' ELSE 'adjustment_out' END;

  UPDATE products
  SET stock_qty = v_new_stock, version = version + 1
  WHERE id = p_product_id;

  INSERT INTO stock_movements (
    idempotency_key, product_id, movement_type, quantity_delta,
    stock_before, stock_after, unit_cost_paisa,
    reference_type, reference_id, reason, created_by
  ) VALUES (
    p_idempotency_key, p_product_id, v_movement_type, p_quantity_delta,
    v_product.stock_qty, v_new_stock, v_product.avg_cost_paisa,
    'adjustment', NULL, trim(p_reason), v_user_id
  );

  RETURN jsonb_build_object('duplicate', false, 'stock_before', v_product.stock_qty, 'stock_after', v_new_stock);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------------------------------
-- RPC 4: refund_sale (Owner only, immutable reversal, restores inventory)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION refund_sale(
  p_sale_id UUID,
  p_reason TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_sale sales%ROWTYPE;
  v_item sale_items%ROWTYPE;
  v_product products%ROWTYPE;
  v_customer customers%ROWTYPE;
BEGIN
  IF NOT is_owner() THEN
    RAISE EXCEPTION 'Only Owner/Admin can refund sales';
  END IF;

  IF p_reason IS NULL OR char_length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'Refund reason is required';
  END IF;

  SELECT * INTO v_sale FROM sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sale not found';
  END IF;

  IF v_sale.status = 'refunded' THEN
    RETURN jsonb_build_object('duplicate', true, 'sale_id', v_sale.id, 'receipt_number', v_sale.receipt_number);
  END IF;

  UPDATE sales
  SET status = 'refunded',
      refund_reason = trim(p_reason),
      refunded_at = now(),
      refunded_by = v_user_id
  WHERE id = p_sale_id;

  FOR v_item IN SELECT * FROM sale_items WHERE sale_id = p_sale_id ORDER BY product_id
  LOOP
    SELECT * INTO v_product FROM products WHERE id = v_item.product_id FOR UPDATE;
    UPDATE products SET stock_qty = stock_qty + v_item.quantity, version = version + 1 WHERE id = v_item.product_id;

    INSERT INTO stock_movements (
      idempotency_key, product_id, movement_type, quantity_delta,
      stock_before, stock_after, unit_cost_paisa,
      reference_type, reference_id, reason, created_by
    ) VALUES (
      p_idempotency_key || ':refund:' || v_item.id,
      v_item.product_id,
      'sale_refund',
      v_item.quantity,
      v_product.stock_qty,
      v_product.stock_qty + v_item.quantity,
      v_item.unit_cost_paisa,
      'refund',
      p_sale_id,
      'Refund ' || v_sale.receipt_number || ': ' || trim(p_reason),
      v_user_id
    );
  END LOOP;

  -- Reverse customer receivable if the sale created credit due
  IF v_sale.credit_due_paisa > 0 AND v_sale.customer_id IS NOT NULL THEN
    SELECT * INTO v_customer FROM customers WHERE id = v_sale.customer_id FOR UPDATE;
    UPDATE customers SET balance_paisa = balance_paisa - v_sale.credit_due_paisa WHERE id = v_sale.customer_id;

    INSERT INTO customer_ledger (
      idempotency_key, customer_id, entry_type, amount_paisa,
      balance_before_paisa, balance_after_paisa, sale_id, notes, created_by
    ) VALUES (
      p_idempotency_key || ':refund_credit',
      v_sale.customer_id,
      'refund_credit',
      -v_sale.credit_due_paisa,
      v_customer.balance_paisa,
      v_customer.balance_paisa - v_sale.credit_due_paisa,
      p_sale_id,
      'Refund reversal for ' || v_sale.receipt_number,
      v_user_id
    );
  END IF;

  RETURN jsonb_build_object('duplicate', false, 'sale_id', v_sale.id, 'receipt_number', v_sale.receipt_number);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------------------------------
-- RPC 5: record_customer_payment (Owner or Cashier, idempotent)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION record_customer_payment(
  p_customer_id UUID,
  p_amount_paisa BIGINT,
  p_method tender_method,
  p_reference TEXT,
  p_notes TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_customer customers%ROWTYPE;
  v_existing payments%ROWTYPE;
  v_payment_id UUID;
BEGIN
  IF NOT is_active_user() THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_amount_paisa <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  SELECT * INTO v_existing FROM payments WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object('duplicate', true, 'payment_id', v_existing.id);
  END IF;

  SELECT * INTO v_customer FROM customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  IF p_amount_paisa > v_customer.balance_paisa THEN
    RAISE EXCEPTION 'Payment exceeds customer outstanding balance (%)', v_customer.balance_paisa;
  END IF;

  INSERT INTO payments (
    idempotency_key, customer_id, method, amount_paisa,
    tendered_paisa, change_paisa, reference, notes, recorded_by
  ) VALUES (
    p_idempotency_key, p_customer_id, p_method, p_amount_paisa,
    p_amount_paisa, 0, NULLIF(trim(p_reference), ''), NULLIF(trim(p_notes), ''), v_user_id
  )
  RETURNING id INTO v_payment_id;

  UPDATE customers SET balance_paisa = balance_paisa - p_amount_paisa WHERE id = p_customer_id;

  INSERT INTO customer_ledger (
    idempotency_key, customer_id, entry_type, amount_paisa,
    balance_before_paisa, balance_after_paisa, payment_id, notes, created_by
  ) VALUES (
    p_idempotency_key || ':ledger',
    p_customer_id,
    'payment',
    -p_amount_paisa,
    v_customer.balance_paisa,
    v_customer.balance_paisa - p_amount_paisa,
    v_payment_id,
    COALESCE(NULLIF(trim(p_notes), ''), 'Customer credit repayment'),
    v_user_id
  );

  RETURN jsonb_build_object(
    'duplicate', false,
    'payment_id', v_payment_id,
    'balance_after_paisa', v_customer.balance_paisa - p_amount_paisa
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------------------------------
-- RPC 6: record_supplier_payment (Owner only, idempotent)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION record_supplier_payment(
  p_supplier_id UUID,
  p_amount_paisa BIGINT,
  p_notes TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_supplier suppliers%ROWTYPE;
  v_existing supplier_ledger%ROWTYPE;
BEGIN
  IF NOT is_owner() THEN
    RAISE EXCEPTION 'Only Owner/Admin can record supplier payments';
  END IF;

  IF p_amount_paisa <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  SELECT * INTO v_existing FROM supplier_ledger WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object('duplicate', true, 'balance_after_paisa', v_existing.balance_after_paisa);
  END IF;

  SELECT * INTO v_supplier FROM suppliers WHERE id = p_supplier_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier not found';
  END IF;

  IF p_amount_paisa > v_supplier.payable_balance_paisa THEN
    RAISE EXCEPTION 'Payment exceeds supplier payable balance';
  END IF;

  UPDATE suppliers SET payable_balance_paisa = payable_balance_paisa - p_amount_paisa WHERE id = p_supplier_id;

  INSERT INTO supplier_ledger (
    idempotency_key, supplier_id, entry_type, amount_paisa,
    balance_before_paisa, balance_after_paisa, notes, created_by
  ) VALUES (
    p_idempotency_key,
    p_supplier_id,
    'payment',
    -p_amount_paisa,
    v_supplier.payable_balance_paisa,
    v_supplier.payable_balance_paisa - p_amount_paisa,
    COALESCE(NULLIF(trim(p_notes), ''), 'Supplier payment'),
    v_user_id
  );

  RETURN jsonb_build_object(
    'duplicate', false,
    'balance_after_paisa', v_supplier.payable_balance_paisa - p_amount_paisa
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- =============================================================================
-- Row Level Security (RLS) Policies
-- =============================================================================
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_receipt_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_metadata ENABLE ROW LEVEL SECURITY;

-- profiles
CREATE POLICY profiles_select ON profiles FOR SELECT USING (id = auth.uid() OR is_owner());
CREATE POLICY profiles_update_owner ON profiles FOR UPDATE USING (is_owner()) WITH CHECK (is_owner());

-- app_settings
CREATE POLICY settings_select ON app_settings FOR SELECT USING (is_active_user());
CREATE POLICY settings_update_owner ON app_settings FOR UPDATE USING (is_owner()) WITH CHECK (is_owner());

-- categories
CREATE POLICY categories_select ON categories FOR SELECT USING (is_active_user());
CREATE POLICY categories_write_owner ON categories FOR ALL USING (is_owner()) WITH CHECK (is_owner());

-- suppliers
CREATE POLICY suppliers_select ON suppliers FOR SELECT USING (is_active_user());
CREATE POLICY suppliers_write_owner ON suppliers FOR ALL USING (is_owner()) WITH CHECK (is_owner());

-- products
CREATE POLICY products_select ON products FOR SELECT USING (is_active_user());
CREATE POLICY products_insert_owner ON products FOR INSERT WITH CHECK (is_owner());
CREATE POLICY products_update_owner ON products FOR UPDATE USING (is_owner()) WITH CHECK (is_owner());
CREATE POLICY products_delete_owner ON products FOR DELETE USING (is_owner());

-- customers (cashiers can view/add/edit contact info, balance only mutated by RPC)
CREATE POLICY customers_select ON customers FOR SELECT USING (is_active_user());
CREATE POLICY customers_insert ON customers FOR INSERT WITH CHECK (is_active_user() AND balance_paisa = 0);
CREATE POLICY customers_update_owner ON customers FOR UPDATE USING (is_owner()) WITH CHECK (is_owner());

-- Prevent direct writes to balance/financial tables; RPCs run as SECURITY DEFINER
CREATE POLICY sales_select ON sales FOR SELECT USING (is_owner() OR (is_active_user() AND cashier_id = auth.uid()));
CREATE POLICY sale_items_select ON sale_items FOR SELECT USING (
  is_owner() OR EXISTS (
    SELECT 1 FROM sales s WHERE s.id = sale_items.sale_id AND s.cashier_id = auth.uid()
  )
);
CREATE POLICY payments_select ON payments FOR SELECT USING (is_owner() OR (is_active_user() AND recorded_by = auth.uid()));

CREATE POLICY purchases_select_owner ON purchases FOR SELECT USING (is_owner());
CREATE POLICY purchase_items_select_owner ON purchase_items FOR SELECT USING (is_owner());

CREATE POLICY stock_movements_select ON stock_movements FOR SELECT USING (is_active_user());
CREATE POLICY customer_ledger_select ON customer_ledger FOR SELECT USING (is_active_user());
CREATE POLICY supplier_ledger_select_owner ON supplier_ledger FOR SELECT USING (is_owner());

CREATE POLICY sync_metadata_select ON sync_metadata FOR SELECT USING (is_owner() OR synced_by = auth.uid());
CREATE POLICY sync_metadata_update_owner ON sync_metadata FOR UPDATE USING (is_owner()) WITH CHECK (is_owner());

-- Grant execute permissions on RPCs to authenticated users (internal checks enforce role)
REVOKE ALL ON FUNCTION complete_sale(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION receive_purchase(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION adjust_stock(UUID, INTEGER, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION refund_sale(UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_customer_payment(UUID, BIGINT, tender_method, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_supplier_payment(UUID, BIGINT, TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION generate_internal_barcode() TO authenticated;
GRANT EXECUTE ON FUNCTION complete_sale(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION receive_purchase(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION adjust_stock(UUID, INTEGER, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION refund_sale(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION record_customer_payment(UUID, BIGINT, tender_method, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION record_supplier_payment(UUID, BIGINT, TEXT, TEXT) TO authenticated;

