-- =============================================================================
-- Butt Auto & Oil — Migration 005: Allow Admin to delete customers
-- =============================================================================
-- Suppliers already have a FOR ALL policy in migration 002.
-- Customers had SELECT, INSERT, and UPDATE only — add DELETE for Admin ('owner').
-- =============================================================================

DROP POLICY IF EXISTS customers_delete_owner ON customers;
CREATE POLICY customers_delete_owner ON customers
  FOR DELETE USING (is_owner());

