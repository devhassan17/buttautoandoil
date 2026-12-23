import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export const productSchema = z.object({
  name: z.string().trim().min(2, "Product name is required").max(120),
  brand: z.string().trim().min(1, "Brand is required").max(80),
  category_id: z.string().uuid().nullable().optional().or(z.literal("")),
  supplier_id: z.string().uuid().nullable().optional().or(z.literal("")),
  sku: z
    .string()
    .trim()
    .min(2, "SKU is required")
    .max(60)
    .regex(/^[A-Za-z0-9._-]+$/, "SKU can only contain letters, numbers, dashes, dots, or underscores"),
  internal_barcode: z
    .string()
    .trim()
    .min(4, "Barcode must be at least 4 characters")
    .max(40)
    .regex(/^[A-Za-z0-9-]+$/, "Code 128 barcode should contain letters, numbers, or dashes"),
  manufacturer_barcode: z.string().trim().max(40).optional().or(z.literal("")),
  size_spec: z.string().trim().min(1, "Size/spec is required (e.g. 1L, 4L)").max(40),
  unit: z.string().trim().min(1, "Unit is required").max(30),
  purchase_cost_pkr: z.coerce.number().min(0, "Cost cannot be negative"),
  retail_price_pkr: z.coerce.number().min(0, "Retail price cannot be negative"),
  wholesale_price_pkr: z.union([z.coerce.number().min(0), z.literal(""), z.null()]).optional(),
  stock_qty: z.coerce.number().int("Stock must be a whole number"),
  min_stock_threshold: z.coerce.number().int().min(0, "Threshold cannot be negative"),
  image_url: z.string().trim().url("Must be a valid URL").optional().or(z.literal("")),
  is_active: z.boolean().default(true),
});

export type ProductFormValues = z.infer<typeof productSchema>;

export const stockAdjustmentSchema = z.object({
  product_id: z.string().min(1, "Product is required"),
  quantity_delta: z.coerce
    .number()
    .int("Must be a whole number")
    .refine((v) => v !== 0, "Adjustment cannot be zero"),
  reason: z.string().trim().min(3, "Mandatory reason must be at least 3 characters").max(200),
});

export const customerSchema = z.object({
  name: z.string().trim().min(2, "Customer name is required").max(100),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  notes: z.string().trim().max(300).optional().or(z.literal("")),
  credit_limit_pkr: z.union([z.coerce.number().min(0), z.literal(""), z.null()]).optional(),
});

export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Supplier name is required").max(120),
  contact_person: z.string().trim().max(80).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  address: z.string().trim().max(200).optional().or(z.literal("")),
  notes: z.string().trim().max(300).optional().or(z.literal("")),
});

export const purchaseSchema = z.object({
  supplier_id: z.string().min(1, "Select a supplier"),
  invoice_number: z.string().trim().min(1, "Invoice number is required").max(60),
  purchase_date: z.string().min(1, "Purchase date is required"),
  paid_pkr: z.coerce.number().min(0, "Paid amount cannot be negative"),
  notes: z.string().trim().max(300).optional().or(z.literal("")),
  items: z
    .array(
      z.object({
        product_id: z.string().min(1, "Select a product"),
        quantity: z.coerce.number().int().min(1, "Qty must be at least 1"),
        unit_cost_pkr: z.coerce.number().min(0, "Cost cannot be negative"),
      })
    )
    .min(1, "Add at least one product line"),
});

export const settingsSchema = z.object({
  shop_name: z.string().trim().min(2).max(100),
  shop_tagline: z.string().trim().max(150),
  address: z.string().trim().min(2).max(200),
  phone: z.string().trim().min(3).max(40),
  receipt_paper_width: z.coerce.number().refine((v) => v === 58 || v === 80, "Must be 58 or 80 mm"),
  receipt_footer: z.string().trim().max(300),
  currency_code: z.string().trim().min(3).max(5),
  currency_symbol: z.string().trim().min(1).max(8),
  default_low_stock_threshold: z.coerce.number().int().min(0).max(1000),
  allow_cashier_discount: z.boolean(),
  max_cashier_discount_pct: z.coerce.number().min(0).max(100),
  allow_cashier_credit_sale: z.boolean(),
  allow_negative_stock: z.boolean(),
  tax_enabled: z.boolean(),
  tax_rate_pct: z.coerce.number().min(0).max(100),
});

export const completeSalePayloadSchema = z.object({
  idempotency_key: z.string().min(8),
  device_id: z.string().min(1),
  client_created_at: z.string().min(1),
  source: z.enum(["online", "offline_sync"]).default("online"),
  payment_method: z.enum(["cash", "credit", "mixed"]),
  customer_id: z.string().nullable(),
  order_discount_paisa: z.number().int().min(0),
  amount_tendered_paisa: z.number().int().min(0),
  notes: z.string().max(300).nullable(),
  items: z
    .array(
      z.object({
        product_id: z.string().min(1),
        quantity: z.number().int().min(1),
        line_discount_paisa: z.number().int().min(0),
        expected_unit_price_paisa: z.number().int().min(0).optional(),
      })
    )
    .min(1),
});

