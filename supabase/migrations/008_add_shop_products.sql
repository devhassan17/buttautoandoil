-- =============================================================================
-- Butt Auto & Oil — Migration 008: Add Verified Products from Shop Rate List
-- =============================================================================
-- Verified brands & official product lines:
--   - Rubia       -> TotalEnergies / Total Parco (Total Rubia diesel engine oil)
--   - R-1 / R-2   -> Shell Pakistan (Shell Rimula R1 / R2 diesel engine oil)
--   - R4 X        -> Shell Pakistan (Shell Rimula R4 X diesel engine oil)
--   - Delo Silver -> Caltex / Chevron (Caltex Delo Silver diesel engine oil)
--
-- Prices are stored in paisa (PKR * 100) as retail_price_paisa.
-- purchase_cost_paisa and stock_qty default to 0 because the slip does not
-- list purchase costs or opening stock quantities — update them anytime in
-- Products & Prices (/products) or Add Stock (/inventory).
-- =============================================================================

-- Ensure required categories exist
INSERT INTO categories (name, slug, description, sort_order) VALUES
  ('Engine Oil', 'engine-oil', 'Synthetic, semi-synthetic, mineral & diesel engine oils', 1),
  ('Brake Fluid', 'brake-fluid', 'DOT 3, DOT 4 and clutch fluids', 3),
  ('Grease', 'grease', 'Multi-purpose lithium and high-temp automotive grease', 5),
  ('Air Filters', 'air-filters', 'Engine and cabin air filters & mesh (jali)', 7),
  ('Battery & Misc', 'battery-misc', 'Battery distilled water and workshop consumables', 9)
ON CONFLICT (slug) DO NOTHING;

-- Insert all 15 verified products (unique SKUs & Code 128 barcodes starting at BAO100501)
WITH cat AS (
  SELECT id, slug FROM categories
)
INSERT INTO products (
  name, brand, category_id, sku, internal_barcode,
  size_spec, unit, purchase_cost_paisa, avg_cost_paisa,
  retail_price_paisa, stock_qty, min_stock_threshold, is_active
) VALUES
  ('Total Rubia Diesel Oil (Drum)', 'Total', (SELECT id FROM cat WHERE slug='engine-oil'), 'TOT-RUB-8LD', 'BAO100501', '8L Drum', 'Drum', 0, 0, 740000, 0, 2, true),
  ('Total Rubia Diesel Oil', 'Total', (SELECT id FROM cat WHERE slug='engine-oil'), 'TOT-RUB-4L', 'BAO100502', '4L', 'Gallon', 0, 0, 438000, 0, 4, true),
  ('Shell Rimula R2 Diesel Oil', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), 'SHL-R2-4L', 'BAO100503', '4L', 'Gallon', 0, 0, 448000, 0, 4, true),
  ('Shell Rimula R2 Diesel Oil (Drum)', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), 'SHL-R2-8LD', 'BAO100504', '8L Drum', 'Drum', 0, 0, 780000, 0, 2, true),
  ('Shell Rimula R1 Diesel Oil', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), 'SHL-R1-4L', 'BAO100505', '4L', 'Gallon', 0, 0, 410000, 0, 4, true),
  ('Shell Rimula R1 Diesel Oil', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), 'SHL-R1-10L', 'BAO100506', '10L', 'Can', 0, 0, 1020000, 0, 2, true),
  ('Shell Rimula R4 X Diesel Oil', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), 'SHL-R4X-4L', 'BAO100507', '4L', 'Gallon', 0, 0, 505000, 0, 4, true),
  ('Shell Rimula R2 Diesel Oil', 'Shell', (SELECT id FROM cat WHERE slug='engine-oil'), 'SHL-R2-10L', 'BAO100508', '10L', 'Can', 0, 0, 1120000, 0, 2, true),
  ('Caltex Delo Silver Diesel Oil', 'Caltex', (SELECT id FROM cat WHERE slug='engine-oil'), 'CAL-DELO-4L', 'BAO100509', '4L', 'Gallon', 0, 0, 474000, 0, 4, true),
  ('Caltex Delo Silver Diesel Oil', 'Caltex', (SELECT id FROM cat WHERE slug='engine-oil'), 'CAL-DELO-10L', 'BAO100510', '10L', 'Can', 0, 0, 1190000, 0, 2, true),
  ('Caltex Delo Silver Diesel Oil', 'Caltex', (SELECT id FROM cat WHERE slug='engine-oil'), 'CAL-DELO-1L', 'BAO100511', '1L', 'Bottle', 0, 0, 121000, 0, 6, true),
  ('Brake Oil', 'Universal', (SELECT id FROM cat WHERE slug='brake-fluid'), 'BAO-BRK-1PC', 'BAO100512', '1 Bottle', 'Bottle', 0, 0, 50000, 0, 5, true),
  ('Automotive Grease', 'Universal', (SELECT id FROM cat WHERE slug='grease'), 'BAO-GRS-1KG', 'BAO100513', '1kg', 'Tub', 0, 0, 150000, 0, 4, true),
  ('Battery Water', 'Universal', (SELECT id FROM cat WHERE slug='battery-misc'), 'BAO-BTW-1PC', 'BAO100514', '1 Bottle', 'Bottle', 0, 0, 10000, 0, 10, true),
  ('Air Cleaner Jali', 'Universal', (SELECT id FROM cat WHERE slug='air-filters'), 'BAO-ACJ-1PC', 'BAO100515', 'Standard', 'Piece', 0, 0, 130000, 0, 4, true)
ON CONFLICT (sku) DO NOTHING;

-- Advance internal barcode sequence so future auto-generated barcodes never collide
SELECT setval(
  'internal_barcode_seq',
  GREATEST(100515, (SELECT COALESCE(MAX(CAST(substring(internal_barcode FROM 4) AS BIGINT)), 100515) FROM products WHERE internal_barcode ~ '^BAO[0-9]+$')),
  true
);

