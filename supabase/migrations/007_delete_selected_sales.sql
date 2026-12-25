-- =============================================================================
-- Butt Auto & Oil — Migration 007: Delete One or Multiple Selected Sales RPC
-- =============================================================================
-- Allows Admin to delete selected order(s) (one, several, or all) cleanly from
-- the Profit & Reports tab while keeping products, customers, suppliers,
-- purchases, and settings untouched.
-- =============================================================================

CREATE OR REPLACE FUNCTION delete_sales_by_ids(
  p_sale_ids UUID[],
  p_mode TEXT DEFAULT 'restore_stock'
)
RETURNS JSONB AS $$
DECLARE
  v_deleted_sales INTEGER := 0;
  v_remaining INTEGER := 0;
  v_rec RECORD;
BEGIN
  IF NOT is_owner() THEN
    RAISE EXCEPTION 'Only Admin can delete orders.';
  END IF;

  IF p_sale_ids IS NULL OR array_length(p_sale_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Select at least one order to delete.';
  END IF;

  IF p_mode NOT IN ('restore_stock', 'clear_only') THEN
    RAISE EXCEPTION 'Invalid mode. Use restore_stock or clear_only.';
  END IF;

  -- Optionally restore sold quantities back to products and reverse unpaid credit on selected sales
  IF p_mode = 'restore_stock' THEN
    FOR v_rec IN
      SELECT si.product_id, SUM(si.quantity)::INTEGER AS restore_qty
      FROM sale_items si
      INNER JOIN sales s ON s.id = si.sale_id
      WHERE s.id = ANY(p_sale_ids)
        AND s.status = 'completed'
      GROUP BY si.product_id
    LOOP
      UPDATE products
      SET stock_qty = stock_qty + v_rec.restore_qty,
          version = version + 1
      WHERE id = v_rec.product_id;
    END LOOP;

    FOR v_rec IN
      SELECT customer_id, SUM(credit_due_paisa)::BIGINT AS restore_credit
      FROM sales
      WHERE id = ANY(p_sale_ids)
        AND status = 'completed'
        AND customer_id IS NOT NULL
        AND credit_due_paisa > 0
      GROUP BY customer_id
    LOOP
      UPDATE customers
      SET balance_paisa = GREATEST(0, balance_paisa - v_rec.restore_credit)
      WHERE id = v_rec.customer_id;
    END LOOP;
  END IF;

  -- Temporarily disable immutability triggers inside this single atomic transaction
  ALTER TABLE stock_movements DISABLE TRIGGER trg_stock_movements_immutable;
  ALTER TABLE customer_ledger DISABLE TRIGGER trg_customer_ledger_immutable;

  DELETE FROM customer_ledger WHERE sale_id = ANY(p_sale_ids);
  DELETE FROM stock_movements
    WHERE reference_type IN ('sale', 'refund')
      AND reference_id = ANY(p_sale_ids);
  DELETE FROM sync_metadata WHERE sale_id = ANY(p_sale_ids);
  DELETE FROM payments WHERE sale_id = ANY(p_sale_ids);
  DELETE FROM sale_items WHERE sale_id = ANY(p_sale_ids);
  DELETE FROM sales WHERE id = ANY(p_sale_ids);
  GET DIAGNOSTICS v_deleted_sales = ROW_COUNT;

  -- Re-enable immutability guards before committing
  ALTER TABLE stock_movements ENABLE TRIGGER trg_stock_movements_immutable;
  ALTER TABLE customer_ledger ENABLE TRIGGER trg_customer_ledger_immutable;

  -- Reset receipt counter cleanly if no sales remain (WHERE satisfies Supabase safeupdate)
  SELECT count(*)::INTEGER INTO v_remaining FROM sales;
  IF v_remaining = 0 THEN
    DELETE FROM daily_receipt_counters WHERE counter_date IS NOT NULL;
  END IF;

  RETURN jsonb_build_object(
    'deleted_sales', v_deleted_sales,
    'mode', p_mode
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION delete_sales_by_ids(UUID[], TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_sales_by_ids(UUID[], TEXT) TO authenticated;

