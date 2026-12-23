-- =============================================================================
-- Butt Auto & Oil — Migration 004: Single Admin Role Mode
-- =============================================================================
-- Keeps the existing PostgreSQL user_role enum ('owner') for compatibility
-- with all existing RLS policies and atomic RPCs, while making every user
-- an Admin ('owner') with full access — no Cashier/Admin split.
-- =============================================================================

-- 1. Update signup trigger so every new auth user is created as Admin ('owner')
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

-- 2. Backfill any auth.users missing a profile row & promote everyone to Admin
INSERT INTO public.profiles (id, full_name, email, role, is_active)
SELECT
  u.id,
  COALESCE(NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''), 'Admin'),
  u.email,
  'owner',
  true
FROM auth.users u
ON CONFLICT (id) DO UPDATE
  SET role = 'owner', is_active = true;

-- 3. Update app_settings with full Admin checkout defaults & shop details
UPDATE public.app_settings
SET
  allow_cashier_discount = true,
  max_cashier_discount_pct = 100.00,
  allow_cashier_credit_sale = true
WHERE id = 1;

