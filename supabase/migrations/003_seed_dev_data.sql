-- =============================================================================
-- Butt Auto & Oil — Optional Development / Starter Catalog Seed Data
-- =============================================================================
-- NOTE: No hardcoded user passwords or credentials are created here.
-- After creating your first user in Supabase Auth (Dashboard -> Authentication),
-- promote them to Owner/Admin by running:
--
--   UPDATE public.profiles
--   SET role = 'owner', is_active = true
--   WHERE email = 'owner@buttautoandoil.pk';
--
-- All prices below are in paisa (PKR * 100).
-- =============================================================================

-- Categories
INSERT INTO categories (name, slug, description, sort_order) VALUES
  ('Engine Oil', 'engine-oil', 'Synthetic, semi-synthetic, and mineral engine oils', 1),
  ('Gear Oil', 'gear-oil', 'Manual and automatic transmission fluids (ATF/CVTF)', 2),
  ('Brake Fluid', 'brake-fluid', 'DOT 3, DOT 4 and clutch fluids', 3),
  ('Coolant', 'coolant', 'Radiator coolants and antifreeze solutions', 4),
  ('Grease', 'grease', 'Multi-purpose lithium and high-temp automotive grease', 5),
  ('Oil Filters', 'oil-filters', 'Genuine and OEM spin-on & cartridge oil filters', 6),
  ('Air Filters', 'air-filters', 'Engine and cabin air filters', 7),
  ('Additives', 'additives', 'Fuel injectors, engine flush & radiator treatments', 8)
ON CONFLICT (slug) DO NOTHING;

-- Suppliers
INSERT INTO suppliers (name, contact_person, phone, address, notes) VALUES
  ('Shell Pakistan Distributor — Lahore', 'Imran Malik', '+92 321 4112233', 'Badami Bagh Auto Market, Lahore', 'Primary Shell Helix & Advance stockist'),
  ('Total Parco Regional Supply', 'Kamran Qureshi', '+92 300 4556677', 'Kot Lakhpat Industrial Area, Lahore', 'Total Quartz & Rubia'),
  ('PSO Lubricants Depot', 'Faisal Butt', '+92 333 4889900', 'Ferozepur Road, Lahore', 'PSO Carient & Blaze'),
  ('Guard Auto Filters Agency', 'Salman Sheikh', '+92 301 4223344', 'McLeod Road, Lahore', 'Oil, air & fuel filters wholesale'),
  ('ZIC & Liqui Moly Imports', 'Usman Raza', '+92 322 4778899', 'Cavalry Ground Commercial, Lahore', 'Imported Korean & German lubricants')
ON CONFLICT DO NOTHING;

-- Starter automotive products (with unique Code 128 internal barcodes)
WITH cat AS (
  SELECT id, slug FROM categories
), sup AS (
  SELECT id, name FROM suppliers
)
INSERT INTO products (
  name, brand, category_id, supplier_id, sku, internal_barcode, manufacturer_barcode,
  size_spec, unit, purchase_cost_paisa, avg_cost_paisa, retail_price_paisa,
  wholesale_price_paisa, stock_qty, min_stock_threshold
) VALUES
  ('Shell Helix HX7 5W-30', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'Shell%'), 'SHL-HX7-5W30-4L', 'BAO100001', '5011987141230', '4L', 'Gallon', 760000, 760000, 880000, 835000, 18, 6),
  ('Shell Helix HX7 5W-30', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'Shell%'), 'SHL-HX7-5W30-1L', 'BAO100002', '5011987141247', '1L', 'Bottle', 198000, 198000, 235000, 220000, 24, 8),
  ('Shell Helix Ultra 0W-20', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'Shell%'), 'SHL-ULT-0W20-4L', 'BAO100003', NULL, '4L', 'Gallon', 1020000, 1020000, 1180000, 1120000, 10, 4),
  ('Total Quartz 9000 5W-40', 'Total', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'Total%'), 'TOT-Q9K-5W40-4L', 'BAO100004', '3425901018562', '4L', 'Gallon', 890000, 890000, 1020000, 975000, 12, 4),
  ('Total Quartz 7000 10W-40', 'Total', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'Total%'), 'TOT-Q7K-10W40-4L', 'BAO100005', NULL, '4L', 'Gallon', 680000, 680000, 790000, 750000, 4, 6),
  ('Havoline Formula 10W-30', 'Caltex', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'Total%'), 'CAL-HAV-10W30-3L', 'BAO100006', NULL, '3L', 'Gallon', 520000, 520000, 610000, 580000, 15, 5),
  ('ZIC X7 5W-30 Fully Synthetic', 'ZIC', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'ZIC%'), 'ZIC-X7-5W30-4L', 'BAO100007', '8801025120049', '4L', 'Gallon', 720000, 720000, 835000, 795000, 14, 5),
  ('Liqui Moly Leichtlauf 5W-40', 'Liqui Moly', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'ZIC%'), 'LQM-LL-5W40-5L', 'BAO100008', '4100420038648', '5L', 'Can', 1620000, 1620000, 1850000, 1780000, 3, 4),
  ('PSO Carient Pro 20W-50', 'PSO', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'PSO%'), 'PSO-CAR-20W50-4L', 'BAO100009', NULL, '4L', 'Gallon', 450000, 450000, 530000, 500000, 22, 8),
  ('PSO Carient Pro 20W-50', 'PSO', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'PSO%'), 'PSO-CAR-20W50-1L', 'BAO100010', NULL, '1L', 'Bottle', 118000, 118000, 145000, 135000, 30, 10),
  ('Kixx G1 5W-30 Dexos', 'Kixx', (SELECT id FROM cat WHERE slug='engine-oil'), (SELECT id FROM sup WHERE name LIKE 'ZIC%'), 'KIX-G1-5W30-4L', 'BAO100011', NULL, '4L', 'Gallon', 650000, 650000, 760000, 720000, 9, 5),
  ('Shell Spirax S2 ATF D2', 'Shell', (SELECT id FROM cat WHERE slug='gear-oil'), (SELECT id FROM sup WHERE name LIKE 'Shell%'), 'SHL-SPX-ATF-1L', 'BAO100012', NULL, '1L', 'Bottle', 148000, 148000, 185000, 170000, 16, 5),
  ('Caltex Delo Gear 85W-140', 'Caltex', (SELECT id FROM cat WHERE slug='gear-oil'), (SELECT id FROM sup WHERE name LIKE 'Total%'), 'CAL-GR-85W140-1L', 'BAO100013', NULL, '1L', 'Bottle', 135000, 135000, 165000, 155000, 2, 5),
  ('Shell Brake & Clutch Fluid DOT 4', 'Shell', (SELECT id FROM cat WHERE slug='brake-fluid'), (SELECT id FROM sup WHERE name LIKE 'Shell%'), 'SHL-DOT4-500ML', 'BAO100014', NULL, '500ml', 'Bottle', 85000, 85000, 115000, 105000, 20, 6),
  ('ZIC Coolant Super Antifreeze', 'ZIC', (SELECT id FROM cat WHERE slug='coolant'), (SELECT id FROM sup WHERE name LIKE 'ZIC%'), 'ZIC-CLT-GREEN-1L', 'BAO100015', NULL, '1L', 'Bottle', 62000, 62000, 85000, 78000, 19, 6),
  ('Shell Gadus S2 V220 Grease', 'Shell', (SELECT id FROM cat WHERE slug='grease'), (SELECT id FROM sup WHERE name LIKE 'Shell%'), 'SHL-GAD-500G', 'BAO100016', NULL, '500g', 'Tub', 95000, 95000, 125000, 115000, 0, 4),
  ('Guard Oil Filter — Corolla/Civic', 'Guard', (SELECT id FROM cat WHERE slug='oil-filters'), (SELECT id FROM sup WHERE name LIKE 'Guard%'), 'GRD-OF-TOY01', 'BAO100017', NULL, 'Standard', 'Piece', 42000, 42000, 65000, 58000, 35, 10),
  ('Guard Air Filter — Suzuki Alto 660cc', 'Guard', (SELECT id FROM cat WHERE slug='air-filters'), (SELECT id FROM sup WHERE name LIKE 'Guard%'), 'GRD-AF-ALT660', 'BAO100018', NULL, 'Standard', 'Piece', 55000, 55000, 85000, 75000, 11, 5)
ON CONFLICT (sku) DO NOTHING;

-- Sample local workshop customers for credit testing
INSERT INTO customers (name, phone, notes, credit_limit_paisa, balance_paisa) VALUES
  ('Malik Autos Workshop', '+92 300 9441122', 'Regular mechanic account — Johar Town', 15000000, 0),
  ('Haji Rasheed Motors', '+92 321 8877665', 'Fleet maintenance customer', 25000000, 0),
  ('Walk-in Customer', NULL, 'Default cash sale customer', NULL, 0)
ON CONFLICT DO NOTHING;

