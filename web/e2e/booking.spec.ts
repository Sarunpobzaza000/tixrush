import { expect, test } from "./fixtures";
import { enterSeatMap, holdSeat, seat } from "./helpers";

test.describe("booking flow", () => {
  test("a new visitor goes through the waiting room to the seat map", async ({ page }) => {
    await enterSeatMap(page);
    await expect(page.getByTestId("seat-summary")).toContainText("Available");
    await expect(page.locator('[data-testid^="seat-"][data-status]')).toHaveCount(100);
  });

  test("hold a seat, then confirm it", async ({ page }) => {
    await enterSeatMap(page);
    await holdSeat(page, 23); // row C, seat 3

    await page.getByRole("button", { name: "Confirm booking" }).click();

    await expect(page).toHaveURL(/\/confirmed\?seat=23&booking=\d+/);
    await expect(page.getByRole("heading", { name: "You're booked" })).toBeVisible();
    await expect(page.getByTestId("ticket-row")).toHaveText("C");
    await expect(page.getByTestId("ticket-seat")).toHaveText("3");
  });

  test("release gives the seat back", async ({ page }) => {
    await enterSeatMap(page);
    await holdSeat(page, 24);

    await page.getByRole("button", { name: "Release seat" }).click();

    await expect(seat(page, 24)).toHaveAttribute("data-status", "available");
    await expect(page.getByTestId("hold-timer")).toBeHidden();
  });

  test("one seat per person", async ({ page }) => {
    await enterSeatMap(page);
    await holdSeat(page, 25);

    await seat(page, 26).click();

    await expect(page.getByTestId("notice")).toContainText("One seat per person");
    await expect(seat(page, 26)).toHaveAttribute("data-status", "available");
  });
});
