-- =============================================================================
-- Butt Auto & Oil — Migration 006: Safe Test Order Cleanup RPC
-- =============================================================================
-- Deletes all test sales, sale_items, sale payments, receipt counters, and
-- sale/refund ledger entries while preserving products, categories, suppliers,
-- customers, purchases, and app_settings.
-- Requires Admin ('owner') role AND exact confirmation string 'DELETE'.
-- =============================================================================

CREATE OR REPLACE FUNCTION cleanup_test_sales(
  p_mode TEXT DEFAULT 'restore_stock',
  p_confirm TEXT DEFAULT ''
)
RETURNS JSONB AS $$
DECLARE
  v_deleted_sales INTEGER := 0;
  v_rec RECORD;
BEGIN
  IF NOT is_owner() THEN
    RAISE EXCEPTION 'Only Admin can clean up test orders.';
  END IF;

  IF p_confirm <> 'DELETE' THEN
    RAISE EXCEPTION 'Confirmation text DELETE is required.';
  END IF;

  IF p_mode NOT IN ('restore_stock', 'clear_only') THEN
    RAISE EXCEPTION 'Invalid cleanup mode. Use restore_stock or clear_only.';
  END IF;

  -- Optionally restore sold quantities back to products and reverse unpaid credit on test sales
  IF p_mode = 'restore_stock' THEN
    FOR v_rec IN
      SELECT si.product_id, SUM(si.quantity)::INTEGER AS restore_qty
      FROM sale_items si
      INNER JOIN sales s ON s.id = si.sale_id
      WHERE s.status = 'completed'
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
      WHERE status = 'completed'
        AND customer_id IS NOT NULL
        AND credit_due_paisa > 0
      GROUP BY customer_id
    LOOP
      UPDATE customers
      SET balance_paisa = GREATEST(0, balance_paisa - v_rec.restore_credit)
      WHERE id = v_rec.customer_id;
    END LOOP;
  END IF;

  SELECT count(*)::INTEGER INTO v_deleted_sales FROM sales;

  -- Temporarily disable immutability triggers inside this single atomic transaction
  ALTER TABLE stock_movements DISABLE TRIGGER trg_stock_movements_immutable;
  ALTER TABLE customer_ledger DISABLE TRIGGER trg_customer_ledger_immutable;

  DELETE FROM customer_ledger WHERE sale_id IS NOT NULL;
  DELETE FROM stock_movements WHERE reference_type IN ('sale', 'refund');
  UPDATE sync_metadata SET sale_id = NULL WHERE sale_id IS NOT NULL;
  DELETE FROM sync_metadata WHERE id IS NOT NULL;
  DELETE FROM payments WHERE sale_id IS NOT NULL;
  DELETE FROM sale_items WHERE id IS NOT NULL;
  DELETE FROM sales WHERE id IS NOT NULL;
  DELETE FROM daily_receipt_counters WHERE counter_date IS NOT NULL;

  -- Immediately re-enable immutability guards before committing
  ALTER TABLE stock_movements ENABLE TRIGGER trg_stock_movements_immutable;
  ALTER TABLE customer_ledger ENABLE TRIGGER trg_customer_ledger_immutable;

  RETURN jsonb_build_object(
    'deleted_sales', v_deleted_sales,
    'mode', p_mode
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION cleanup_test_sales(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup_test_sales(TEXT, TEXT) TO authenticated;

