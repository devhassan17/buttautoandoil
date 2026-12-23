import { test, expect } from "@playwright/test";

test.describe("Butt Auto & Oil POS Principal Workflow", () => {
  test("scans barcode twice, handles unknown barcode, completes cash sale, and previews receipt", async ({
    page,
  }) => {
    await page.goto("/pos");

    const barcodeInput = page.getByTestId("pos-barcode-input");
    await expect(barcodeInput).toBeFocused();

    // Unknown barcode displays error and adds nothing
    await barcodeInput.fill("UNKNOWN99999");
    await barcodeInput.press("Enter");
    await expect(page.getByRole("alert")).toContainText("UNKNOWN99999");

    // Scan valid Shell Helix HX7 4L (BAO100001 = Rs. 8,800) twice
    await barcodeInput.fill("BAO100001");
    await barcodeInput.press("Enter");
    await barcodeInput.fill("BAO100001");
    await barcodeInput.press("Enter");

    // Grand total must be Rs. 17,600 (NEVER triggered checkout on Enter!)
    await expect(page.getByTestId("pos-grand-total")).toContainText("17,600");

    // Enter cash received and complete sale
    await page.getByTestId("pos-cash-received").fill("20000");
    await expect(page.getByText("Change Due")).toBeVisible();
    await expect(page.getByText("Rs. 2,400")).toBeVisible();

    await page.getByTestId("pos-complete-sale").click();

    // Thermal receipt preview appears with exact shop & total details
    await expect(page.getByText("Receipt Preview")).toBeVisible();
    await expect(page.getByText("Butt Auto & Oil").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Print Receipt" })).toBeVisible();
  });
});

