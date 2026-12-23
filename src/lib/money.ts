/**
 * Exact integer minor-unit (paisa = PKR * 100) monetary arithmetic helpers.
 * Floating-point math is NEVER used to compute financial totals.
 */

export const PAISA_PER_RUPEE = 100;

export function pkrToPaisa(input: string | number): number {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return 0;
    return Math.round(input * PAISA_PER_RUPEE);
  }
  const cleaned = input.replace(/rs\.?/gi, "").replace(/[,\s]/g, "").trim();
  if (!cleaned) return 0;
  const match = cleaned.match(/^(-)?(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) {
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) return 0;
    return Math.round(parsed * PAISA_PER_RUPEE);
  }
  const sign = match[1] === "-" ? -1 : 1;
  const whole = BigInt(match[2] ?? "0");
  const fracRaw = (match[3] ?? "").padEnd(2, "0");
  const frac = BigInt(fracRaw);
  return sign * Number(whole * BigInt(100) + frac);
}

export function paisaToPkrNumber(paisa: number): number {
  return Math.round(paisa) / PAISA_PER_RUPEE;
}

export function paisaToInputString(paisa: number): string {
  const safe = Math.round(paisa);
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const sign = safe < 0 ? "-" : "";
  return frac === 0 ? `${sign}${whole}` : `${sign}${whole}.${String(frac).padStart(2, "0")}`;
}

export function formatPKR(
  paisa: number,
  options: { symbol?: string; showDecimals?: boolean } = {}
): string {
  const { symbol = "Rs.", showDecimals = false } = options;
  const safe = Math.round(paisa);
  const isNeg = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const formattedWhole = whole.toLocaleString("en-PK");
  const body =
    showDecimals || frac !== 0
      ? `${formattedWhole}.${String(frac).padStart(2, "0")}`
      : formattedWhole;
  return `${isNeg ? "-" : ""}${symbol} ${body}`;
}

export interface CartCalculationInput {
  items: Array<{
    quantity: number;
    unit_price_paisa: number;
    unit_cost_paisa: number;
    line_discount_paisa: number;
  }>;
  order_discount_paisa?: number;
  tax_enabled?: boolean;
  tax_rate_pct?: number;
  amount_tendered_paisa?: number;
}

export interface CartCalculationResult {
  subtotal_paisa: number;
  line_discounts_paisa: number;
  order_discount_paisa: number;
  total_discount_paisa: number;
  taxable_paisa: number;
  tax_paisa: number;
  total_paisa: number;
  cogs_paisa: number;
  gross_profit_paisa: number;
  change_paisa: number;
  shortfall_paisa: number;
  item_count: number;
}

export function calculateCartTotals(input: CartCalculationInput): CartCalculationResult {
  let subtotal = 0;
  let lineDiscounts = 0;
  let cogs = 0;
  let itemCount = 0;

  for (const item of input.items) {
    const qty = Math.max(0, Math.trunc(item.quantity));
    const unitPrice = Math.max(0, Math.round(item.unit_price_paisa));
    const unitCost = Math.max(0, Math.round(item.unit_cost_paisa));
    const lineGross = unitPrice * qty;
    const lineDisc = Math.min(lineGross, Math.max(0, Math.round(item.line_discount_paisa)));

    subtotal += lineGross;
    lineDiscounts += lineDisc;
    cogs += unitCost * qty;
    itemCount += qty;
  }

  const remainingAfterLineDisc = Math.max(0, subtotal - lineDiscounts);
  const orderDiscount = Math.min(
    remainingAfterLineDisc,
    Math.max(0, Math.round(input.order_discount_paisa ?? 0))
  );
  const totalDiscount = lineDiscounts + orderDiscount;
  const taxable = subtotal - totalDiscount;

  let tax = 0;
  if (input.tax_enabled && (input.tax_rate_pct ?? 0) > 0) {
    // Integer-safe basis-points calculation (rate * 100)
    const rateBps = Math.round((input.tax_rate_pct ?? 0) * 100);
    tax = Math.round((taxable * rateBps) / 10000);
  }

  const total = taxable + tax;
  const grossProfit = taxable - cogs;
  const tendered = Math.max(0, Math.round(input.amount_tendered_paisa ?? 0));
  const change = Math.max(0, tendered - total);
  const shortfall = Math.max(0, total - tendered);

  return {
    subtotal_paisa: subtotal,
    line_discounts_paisa: lineDiscounts,
    order_discount_paisa: orderDiscount,
    total_discount_paisa: totalDiscount,
    taxable_paisa: taxable,
    tax_paisa: tax,
    total_paisa: total,
    cogs_paisa: cogs,
    gross_profit_paisa: grossProfit,
    change_paisa: change,
    shortfall_paisa: shortfall,
    item_count: itemCount,
  };
}

/**
 * Weighted-average unit cost calculation in integer paisa.
 * If existing stock is zero or negative, resets cost to the newly received unit cost.
 */
export function calculateWeightedAverageCost(
  currentStockQty: number,
  currentAvgCostPaisa: number,
  receivedQty: number,
  receivedUnitCostPaisa: number
): number {
  const safeRecvQty = Math.max(0, Math.trunc(receivedQty));
  if (safeRecvQty === 0) return Math.max(0, Math.round(currentAvgCostPaisa));
  const safeRecvCost = Math.max(0, Math.round(receivedUnitCostPaisa));
  const effectiveOldStock = Math.max(0, Math.trunc(currentStockQty));
  const safeOldCost = Math.max(0, Math.round(currentAvgCostPaisa));

  const totalQty = effectiveOldStock + safeRecvQty;
  const totalValue =
    BigInt(effectiveOldStock) * BigInt(safeOldCost) +
    BigInt(safeRecvQty) * BigInt(safeRecvCost);
  // Half-up integer rounding
  return Number((totalValue + BigInt(Math.floor(totalQty / 2))) / BigInt(totalQty));
}

export function isDiscountWithinCashierLimit(
  subtotalPaisa: number,
  discountPaisa: number,
  allowCashierDiscount: boolean,
  maxCashierDiscountPct: number
): boolean {
  if (discountPaisa <= 0) return true;
  if (!allowCashierDiscount) return false;
  const limitBps = Math.round(maxCashierDiscountPct * 100);
  const maxAllowed = Math.floor((subtotalPaisa * limitBps) / 10000);
  return discountPaisa <= maxAllowed;
}

