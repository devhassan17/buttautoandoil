import { describe, expect, it } from "vitest";
import {
  calculateCartTotals,
  calculateWeightedAverageCost,
  formatPKR,
  isDiscountWithinCashierLimit,
  pkrToPaisa,
} from "@/lib/money";
import { generateNextInternalBarcode, generateNextSku } from "@/lib/utils";

describe("Integer paisa monetary calculations", () => {
  it("converts PKR strings and numbers accurately without float drift", () => {
    expect(pkrToPaisa("8800")).toBe(880000);
    expect(pkrToPaisa("1,980.50")).toBe(198050);
    expect(pkrToPaisa("Rs. 2,350.25")).toBe(235025);
    expect(pkrToPaisa(19.99)).toBe(1999);
    expect(formatPKR(880000)).toBe("Rs. 8,800");
    expect(formatPKR(198050)).toBe("Rs. 1,980.50");
  });

  it("calculates subtotal, discounts, tax, COGS, gross profit, and change", () => {
    const result = calculateCartTotals({
      items: [
        { quantity: 2, unit_price_paisa: 880000, unit_cost_paisa: 760000, line_discount_paisa: 20000 },
        { quantity: 1, unit_price_paisa: 65000, unit_cost_paisa: 42000, line_discount_paisa: 0 },
      ],
      order_discount_paisa: 5000,
      tax_enabled: false,
      tax_rate_pct: 0,
      amount_tendered_paisa: 2000000,
    });

    expect(result.subtotal_paisa).toBe(1825000);
    expect(result.total_discount_paisa).toBe(25000);
    expect(result.total_paisa).toBe(1800000);
    expect(result.cogs_paisa).toBe(1562000);
    expect(result.gross_profit_paisa).toBe(238000);
    expect(result.change_paisa).toBe(200000);
    expect(result.shortfall_paisa).toBe(0);
    expect(result.item_count).toBe(3);
  });

  it("caps discounts so totals never become negative", () => {
    const result = calculateCartTotals({
      items: [
        { quantity: 1, unit_price_paisa: 100000, unit_cost_paisa: 70000, line_discount_paisa: 500000 },
      ],
      order_discount_paisa: 50000,
    });
    expect(result.total_paisa).toBe(0);
    expect(result.total_discount_paisa).toBe(100000);
  });

  it("calculates weighted-average cost consistently", () => {
    // 10 units @ Rs. 7,000 + 10 units @ Rs. 8,000 = Rs. 7,500
    expect(calculateWeightedAverageCost(10, 700000, 10, 800000)).toBe(750000);
    // Zero opening stock resets cleanly to new received cost
    expect(calculateWeightedAverageCost(0, 500000, 6, 820000)).toBe(820000);
    // Negative edge case resets cleanly
    expect(calculateWeightedAverageCost(-2, 500000, 5, 600000)).toBe(600000);
    // 4 units @ 100 + 2 units @ 130 = 660 / 6 = 110
    expect(calculateWeightedAverageCost(4, 10000, 2, 13000)).toBe(11000);
  });

  it("enforces cashier discount limit percentage", () => {
    expect(isDiscountWithinCashierLimit(100000, 5000, true, 5)).toBe(true);
    expect(isDiscountWithinCashierLimit(100000, 5001, true, 5)).toBe(false);
    expect(isDiscountWithinCashierLimit(100000, 100, false, 10)).toBe(false);
    expect(isDiscountWithinCashierLimit(100000, 0, false, 0)).toBe(true);
  });

  it("generates sequential unique internal Code 128 barcodes", () => {
    expect(generateNextInternalBarcode(["BAO100001", "BAO100018", "CUSTOM99"])).toBe("BAO100019");
    expect(generateNextInternalBarcode([])).toBe("BAO100001");
  });

  it("generates unique auto SKUs from brand and size", () => {
    expect(generateNextSku([], "Shell", "4L")).toBe("SHEL-4L-001");
    expect(generateNextSku(["SHEL-4L-001", "SHEL-4L-002"], "Shell", "4L")).toBe("SHEL-4L-003");
    expect(generateNextSku([], "", "")).toBe("BAO-001");
  });
});

