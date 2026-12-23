import { describe, expect, it } from "vitest";
import { createInitialDemoState } from "@/lib/demo-seed";
import {
  applyAdjustStock,
  applyCompleteSale,
  applyCustomerPayment,
  applyReceivePurchase,
  applyRefundSale,
} from "@/lib/demo-engine";
import type { OfflineSalePayload } from "@/types/database";

function makeCashPayload(overrides: Partial<OfflineSalePayload> = {}): OfflineSalePayload {
  const s = createInitialDemoState();
  const prod = s.products[0]!; // Shell Helix HX7 4L, stock 18, price Rs. 8,800
  return {
    idempotency_key: "sale-idem-0001",
    device_id: "pos-test-1",
    client_created_at: new Date().toISOString(),
    source: "online",
    payment_method: "cash",
    customer_id: null,
    order_discount_paisa: 0,
    amount_tendered_paisa: prod.retail_price_paisa * 2,
    notes: null,
    estimated_total_paisa: prod.retail_price_paisa * 2,
    items: [
      {
        product_id: prod.id,
        product_name: prod.name,
        size_spec: prod.size_spec,
        barcode: prod.internal_barcode,
        quantity: 2,
        expected_unit_price_paisa: prod.retail_price_paisa,
        line_discount_paisa: 0,
      },
    ],
    ...overrides,
  };
}

describe("Atomic POS checkout, idempotency, offline sync & inventory ledger", () => {
  it("completes sale, deducts stock atomically, and freezes weighted-average COGS", () => {
    const initial = createInitialDemoState();
    const prod = initial.products[0]!;
    const { nextState, result } = applyCompleteSale(initial, makeCashPayload());

    expect(result.status).toBe("completed");
    expect(result.duplicate).toBe(false);
    expect(result.total_paisa).toBe(prod.retail_price_paisa * 2);

    const updatedProd = nextState.products.find((p) => p.id === prod.id)!;
    expect(updatedProd.stock_qty).toBe(prod.stock_qty - 2);
    expect(nextState.stock_movements).toHaveLength(1);
    expect(nextState.stock_movements[0]?.quantity_delta).toBe(-2);
    expect(nextState.sales[0]?.cogs_paisa).toBe(prod.avg_cost_paisa * 2);
  });

  it("prevents duplicate sale & double stock deduction when same idempotency_key is retried", () => {
    const initial = createInitialDemoState();
    const prod = initial.products[0]!;
    const payload = makeCashPayload({ idempotency_key: "sale-retry-key-999" });

    const first = applyCompleteSale(initial, payload);
    const second = applyCompleteSale(first.nextState, payload);

    expect(second.result.duplicate).toBe(true);
    expect(second.result.receipt_number).toBe(first.result.receipt_number);
    expect(second.nextState.sales).toHaveLength(1);
    expect(second.nextState.stock_movements).toHaveLength(1);
    expect(second.nextState.products.find((p) => p.id === prod.id)?.stock_qty).toBe(
      prod.stock_qty - 2
    );
  });

  it("rejects sale when stock is insufficient (online checkout)", () => {
    const initial = createInitialDemoState();
    const outOfStock = initial.products.find((p) => p.stock_qty === 0)!;
    expect(() =>
      applyCompleteSale(
        initial,
        makeCashPayload({
          idempotency_key: "sale-oos-001",
          amount_tendered_paisa: outOfStock.retail_price_paisa,
          items: [
            {
              product_id: outOfStock.id,
              product_name: outOfStock.name,
              size_spec: outOfStock.size_spec,
              barcode: outOfStock.internal_barcode,
              quantity: 1,
              expected_unit_price_paisa: outOfStock.retail_price_paisa,
              line_discount_paisa: 0,
            },
          ],
        })
      )
    ).toThrow(/Insufficient stock/i);
  });

  it("flags offline sync conflict when price or stock changed while offline (never discards)", () => {
    const initial = createInitialDemoState();
    const prod = initial.products[0]!;
    const payload = makeCashPayload({
      idempotency_key: "offline-conflict-001",
      source: "offline_sync",
      items: [
        {
          product_id: prod.id,
          product_name: prod.name,
          size_spec: prod.size_spec,
          barcode: prod.internal_barcode,
          quantity: 1,
          expected_unit_price_paisa: prod.retail_price_paisa - 50000, // stale offline price
          line_discount_paisa: 0,
        },
      ],
    });

    const { nextState, result } = applyCompleteSale(initial, payload);
    expect(result.status).toBe("conflict");
    expect(result.conflicts?.[0]?.type).toBe("price_mismatch");
    expect(nextState.sync_metadata).toHaveLength(1);
    expect(nextState.sync_metadata[0]?.status).toBe("conflict");
    // Stock must remain untouched when conflicted
    expect(nextState.products.find((p) => p.id === prod.id)?.stock_qty).toBe(prod.stock_qty);
  });

  it("ignores tampered client price and always uses authoritative catalog price", () => {
    const initial = createInitialDemoState();
    const prod = initial.products[0]!;
    const { result } = applyCompleteSale(
      initial,
      makeCashPayload({
        idempotency_key: "sale-tamper-check-1",
        estimated_total_paisa: 100, // attacker sends fake total
        amount_tendered_paisa: prod.retail_price_paisa * 2,
        items: [
          {
            product_id: prod.id,
            product_name: prod.name,
            size_spec: prod.size_spec,
            barcode: prod.internal_barcode,
            quantity: 2,
            expected_unit_price_paisa: 50, // attacker sends fake price
            line_discount_paisa: 0,
          },
        ],
      })
    );
    expect(result.total_paisa).toBe(prod.retail_price_paisa * 2);
  });

  it("updates weighted-average cost on purchase receipt and prevents duplicate receipt", () => {
    const initial = createInitialDemoState();
    const prod = initial.products[0]!; // stock 18, avg cost 760000
    const supplier = initial.suppliers[0]!;
    const input = {
      idempotency_key: "pur-idem-100",
      supplier_id: supplier.id,
      invoice_number: "INV-SHL-001",
      purchase_date: "2026-12-23",
      paid_paisa: 1000000,
      notes: null,
      items: [{ product_id: prod.id, quantity: 6, unit_cost_paisa: 840000 }],
    };

    const first = applyReceivePurchase(initial, input);
    const updated = first.nextState.products.find((p) => p.id === prod.id)!;
    // (18 * 760000 + 6 * 840000) / 24 = 780000
    expect(updated.stock_qty).toBe(24);
    expect(updated.avg_cost_paisa).toBe(780000);
    expect(first.nextState.suppliers[0]?.payable_balance_paisa).toBe(6 * 840000 - 1000000);

    // Retry must be idempotent
    const second = applyReceivePurchase(first.nextState, input);
    expect(second.duplicate).toBe(true);
    expect(second.nextState.products.find((p) => p.id === prod.id)?.stock_qty).toBe(24);
  });

  it("handles credit sale, partial customer repayment, and refund ledger reversal", () => {
    const initial = createInitialDemoState();
    const customer = initial.customers[0]!;
    const startBal = customer.balance_paisa;
    const prod = initial.products[1]!; // price 235000

    const saleRes = applyCompleteSale(
      initial,
      makeCashPayload({
        idempotency_key: "sale-credit-1",
        payment_method: "credit",
        customer_id: customer.id,
        amount_tendered_paisa: 0,
        items: [
          {
            product_id: prod.id,
            product_name: prod.name,
            size_spec: prod.size_spec,
            barcode: prod.internal_barcode,
            quantity: 2,
            expected_unit_price_paisa: prod.retail_price_paisa,
            line_discount_paisa: 0,
          },
        ],
      })
    );

    expect(saleRes.nextState.customers[0]?.balance_paisa).toBe(startBal + 470000);

    const afterPay = applyCustomerPayment(saleRes.nextState, {
      customer_id: customer.id,
      amount_paisa: 200000,
      method: "jazzcash",
      reference: "JC-991",
      notes: "Partial settlement",
      idempotency_key: "cpay-1",
    });
    expect(afterPay.customers[0]?.balance_paisa).toBe(startBal + 270000);

    const afterRefund = applyRefundSale(afterPay, {
      sale_id: saleRes.result.sale_id!,
      reason: "Customer returned unopened bottles",
      idempotency_key: "refund-1",
    });
    expect(afterRefund.products.find((p) => p.id === prod.id)?.stock_qty).toBe(prod.stock_qty);
    expect(afterRefund.customers[0]?.balance_paisa).toBe(startBal - 200000);
    expect(afterRefund.sales[0]?.status).toBe("refunded");
  });

  it("enforces mandatory reason on manual stock adjustment", () => {
    const initial = createInitialDemoState();
    const prod = initial.products[0]!;
    expect(() =>
      applyAdjustStock(initial, {
        product_id: prod.id,
        quantity_delta: -1,
        reason: "no",
        idempotency_key: "adj-bad",
      })
    ).toThrow(/reason/i);

    const next = applyAdjustStock(initial, {
      product_id: prod.id,
      quantity_delta: -1,
      reason: "Leaked gallon during unloading",
      idempotency_key: "adj-good",
    });
    expect(next.products[0]?.stock_qty).toBe(prod.stock_qty - 1);
    expect(next.stock_movements[0]?.movement_type).toBe("adjustment_out");
  });
});

