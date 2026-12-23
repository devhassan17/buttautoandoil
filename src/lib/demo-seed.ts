import type {
  AppSettings,
  Category,
  Customer,
  CustomerLedgerEntry,
  Product,
  Profile,
  Purchase,
  Sale,
  StockMovement,
  Supplier,
  SupplierLedgerEntry,
  SyncMetadataRecord,
} from "@/types/database";

export interface DemoStoreState {
  profile: Profile;
  settings: AppSettings;
  categories: Category[];
  suppliers: Supplier[];
  products: Product[];
  customers: Customer[];
  sales: Sale[];
  purchases: Purchase[];
  stock_movements: StockMovement[];
  customer_ledger: CustomerLedgerEntry[];
  supplier_ledger: SupplierLedgerEntry[];
  sync_metadata: SyncMetadataRecord[];
  daily_counter: Record<string, number>;
}

const now = new Date().toISOString();

export function createInitialDemoState(): DemoStoreState {
  const categories: Category[] = [
    { id: "11111111-1111-4111-8111-111111111101", name: "Engine Oil", slug: "engine-oil", description: "Synthetic, semi-synthetic & mineral engine oils", sort_order: 1, is_active: true, created_at: now, updated_at: now },
    { id: "11111111-1111-4111-8111-111111111102", name: "Gear Oil", slug: "gear-oil", description: "Manual & automatic transmission fluids", sort_order: 2, is_active: true, created_at: now, updated_at: now },
    { id: "11111111-1111-4111-8111-111111111103", name: "Brake Fluid", slug: "brake-fluid", description: "DOT 3 & DOT 4 brake/clutch fluids", sort_order: 3, is_active: true, created_at: now, updated_at: now },
    { id: "11111111-1111-4111-8111-111111111104", name: "Coolant", slug: "coolant", description: "Radiator coolants and antifreeze", sort_order: 4, is_active: true, created_at: now, updated_at: now },
    { id: "11111111-1111-4111-8111-111111111105", name: "Grease", slug: "grease", description: "Multi-purpose automotive grease", sort_order: 5, is_active: true, created_at: now, updated_at: now },
    { id: "11111111-1111-4111-8111-111111111106", name: "Oil Filters", slug: "oil-filters", description: "Genuine and OEM oil filters", sort_order: 6, is_active: true, created_at: now, updated_at: now },
    { id: "11111111-1111-4111-8111-111111111107", name: "Air Filters", slug: "air-filters", description: "Engine & cabin air filters", sort_order: 7, is_active: true, created_at: now, updated_at: now },
  ];

  const suppliers: Supplier[] = [
    { id: "22222222-2222-4222-8222-222222222201", name: "Shell Pakistan Distributor — Lahore", contact_person: "Imran Malik", phone: "+92 321 4112233", address: "Badami Bagh Auto Market, Lahore", notes: "Primary Shell stockist", payable_balance_paisa: 0, is_active: true, created_at: now, updated_at: now },
    { id: "22222222-2222-4222-8222-222222222202", name: "Total Parco Regional Supply", contact_person: "Kamran Qureshi", phone: "+92 300 4556677", address: "Kot Lakhpat Industrial Area, Lahore", notes: "Total & Caltex distributor", payable_balance_paisa: 0, is_active: true, created_at: now, updated_at: now },
    { id: "22222222-2222-4222-8222-222222222203", name: "PSO Lubricants Depot", contact_person: "Faisal Butt", phone: "+92 333 4889900", address: "Ferozepur Road, Lahore", notes: "PSO Carient & Blaze", payable_balance_paisa: 0, is_active: true, created_at: now, updated_at: now },
    { id: "22222222-2222-4222-8222-222222222204", name: "Guard Auto Filters Agency", contact_person: "Salman Sheikh", phone: "+92 301 4223344", address: "McLeod Road, Lahore", notes: "Oil, air & fuel filters", payable_balance_paisa: 0, is_active: true, created_at: now, updated_at: now },
    { id: "22222222-2222-4222-8222-222222222205", name: "ZIC & Liqui Moly Imports", contact_person: "Usman Raza", phone: "+92 322 4778899", address: "Cavalry Ground Commercial, Lahore", notes: "Imported lubricants", payable_balance_paisa: 0, is_active: true, created_at: now, updated_at: now },
  ];

  const makeProd = (
    idx: number,
    name: string,
    brand: string,
    catIdx: number,
    supIdx: number,
    sku: string,
    barcode: string,
    mfgBarcode: string | null,
    size: string,
    unit: string,
    costPkr: number,
    retailPkr: number,
    wholesalePkr: number,
    stock: number,
    minStock: number
  ): Product => {
    const cat = categories[catIdx];
    const sup = suppliers[supIdx];
    return {
      id: `33333333-3333-4333-8333-3333333333${String(idx).padStart(2, "0")}`,
      name,
      brand,
      category_id: cat?.id ?? null,
      category_name: cat?.name,
      supplier_id: sup?.id ?? null,
      supplier_name: sup?.name,
      sku,
      internal_barcode: barcode,
      manufacturer_barcode: mfgBarcode,
      size_spec: size,
      unit,
      purchase_cost_paisa: costPkr * 100,
      avg_cost_paisa: costPkr * 100,
      retail_price_paisa: retailPkr * 100,
      wholesale_price_paisa: wholesalePkr * 100,
      stock_qty: stock,
      min_stock_threshold: minStock,
      image_url: null,
      is_active: true,
      version: 1,
      created_at: now,
      updated_at: now,
    };
  };

  const products: Product[] = [
    makeProd(1, "Shell Helix HX7 5W-30", "Shell", 0, 0, "SHL-HX7-5W30-4L", "BAO100001", "5011987141230", "4L", "Gallon", 7600, 8800, 8350, 18, 6),
    makeProd(2, "Shell Helix HX7 5W-30", "Shell", 0, 0, "SHL-HX7-5W30-1L", "BAO100002", "5011987141247", "1L", "Bottle", 1980, 2350, 2200, 24, 8),
    makeProd(3, "Shell Helix Ultra 0W-20", "Shell", 0, 0, "SHL-ULT-0W20-4L", "BAO100003", null, "4L", "Gallon", 10200, 11800, 11200, 10, 4),
    makeProd(4, "Total Quartz 9000 5W-40", "Total", 0, 1, "TOT-Q9K-5W40-4L", "BAO100004", "3425901018562", "4L", "Gallon", 8900, 10200, 9750, 12, 4),
    makeProd(5, "Total Quartz 7000 10W-40", "Total", 0, 1, "TOT-Q7K-10W40-4L", "BAO100005", null, "4L", "Gallon", 6800, 7900, 7500, 4, 6),
    makeProd(6, "Havoline Formula 10W-30", "Caltex", 0, 1, "CAL-HAV-10W30-3L", "BAO100006", null, "3L", "Gallon", 5200, 6100, 5800, 15, 5),
    makeProd(7, "ZIC X7 5W-30 Fully Synthetic", "ZIC", 0, 4, "ZIC-X7-5W30-4L", "BAO100007", "8801025120049", "4L", "Gallon", 7200, 8350, 7950, 14, 5),
    makeProd(8, "Liqui Moly Leichtlauf 5W-40", "Liqui Moly", 0, 4, "LQM-LL-5W40-5L", "BAO100008", "4100420038648", "5L", "Can", 16200, 18500, 17800, 3, 4),
    makeProd(9, "PSO Carient Pro 20W-50", "PSO", 0, 2, "PSO-CAR-20W50-4L", "BAO100009", null, "4L", "Gallon", 4500, 5300, 5000, 22, 8),
    makeProd(10, "PSO Carient Pro 20W-50", "PSO", 0, 2, "PSO-CAR-20W50-1L", "BAO100010", null, "1L", "Bottle", 1180, 1450, 1350, 30, 10),
    makeProd(11, "Shell Spirax S2 ATF D2", "Shell", 1, 0, "SHL-SPX-ATF-1L", "BAO100011", null, "1L", "Bottle", 1480, 1850, 1700, 16, 5),
    makeProd(12, "Caltex Delo Gear 85W-140", "Caltex", 1, 1, "CAL-GR-85W140-1L", "BAO100012", null, "1L", "Bottle", 1350, 1650, 1550, 2, 5),
    makeProd(13, "Shell Brake Fluid DOT 4", "Shell", 2, 0, "SHL-DOT4-500ML", "BAO100013", null, "500ml", "Bottle", 850, 1150, 1050, 20, 6),
    makeProd(14, "ZIC Coolant Antifreeze", "ZIC", 3, 4, "ZIC-CLT-GREEN-1L", "BAO100014", null, "1L", "Bottle", 620, 850, 780, 19, 6),
    makeProd(15, "Shell Gadus S2 Grease", "Shell", 4, 0, "SHL-GAD-500G", "BAO100015", null, "500g", "Tub", 950, 1250, 1150, 0, 4),
    makeProd(16, "Guard Oil Filter — Corolla/Civic", "Guard", 5, 3, "GRD-OF-TOY01", "BAO100016", null, "Standard", "Piece", 420, 650, 580, 35, 10),
    makeProd(17, "Guard Air Filter — Alto 660cc", "Guard", 6, 3, "GRD-AF-ALT660", "BAO100017", null, "Standard", "Piece", 550, 850, 750, 11, 5),
  ];

  const customers: Customer[] = [
    { id: "44444444-4444-4444-8444-444444444401", name: "Malik Autos Workshop", phone: "+92 300 9441122", notes: "Regular mechanic account — Johar Town", credit_limit_paisa: 15000000, balance_paisa: 1450000, is_active: true, created_at: now, updated_at: now },
    { id: "44444444-4444-4444-8444-444444444402", name: "Haji Rasheed Motors", phone: "+92 321 8877665", notes: "Fleet maintenance customer", credit_limit_paisa: 25000000, balance_paisa: 0, is_active: true, created_at: now, updated_at: now },
    { id: "44444444-4444-4444-8444-444444444403", name: "Walk-in Customer", phone: null, notes: "Default retail customer", credit_limit_paisa: null, balance_paisa: 0, is_active: true, created_at: now, updated_at: now },
  ];

  const settings: AppSettings = {
    id: 1,
    shop_name: "Butt Auto & Oil",
    shop_tagline: "Genuine Engine Oils, Lubricants & Auto Filters",
    address: "Near Shell Petrol Pump, Fruit Market, Lahore, Punjab, Pakistan",
    phone: "0320-9432493 / 0323-5080914",
    receipt_paper_width: 80,
    receipt_footer: "Thank you for visiting Butt Auto & Oil! Exchange within 3 days with receipt & unbroken seal.",
    currency_code: "PKR",
    currency_symbol: "Rs.",
    timezone: "Asia/Karachi",
    default_low_stock_threshold: 5,
    allow_cashier_discount: true,
    max_cashier_discount_pct: 5,
    allow_cashier_credit_sale: false,
    allow_negative_stock: false,
    tax_enabled: false,
    tax_rate_pct: 0,
    updated_by: null,
    updated_at: now,
  };

  return {
    profile: {
      id: "00000000-0000-4000-8000-000000000001",
      full_name: "Admin",
      email: "buttautooil@gmail.com",
      phone: "0320-9432493 / 0323-5080914",
      role: "owner",
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    settings,
    categories,
    suppliers,
    products,
    customers,
    sales: [],
    purchases: [],
    stock_movements: [],
    customer_ledger: [
      {
        id: "55555555-5555-4555-8555-555555555501",
        idempotency_key: "opening-bal-malik",
        customer_id: "44444444-4444-4444-8444-444444444401",
        entry_type: "adjustment",
        amount_paisa: 1450000,
        balance_before_paisa: 0,
        balance_after_paisa: 1450000,
        sale_id: null,
        payment_id: null,
        notes: "Opening receivable balance",
        created_by: "00000000-0000-4000-8000-000000000001",
        created_at: now,
      },
    ],
    supplier_ledger: [],
    sync_metadata: [],
    daily_counter: {},
  };
}

