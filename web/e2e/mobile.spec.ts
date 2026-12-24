import { expect, test } from "./fixtures";
import { enterSeatMap, holdSeat } from "./helpers";

// Runs in the "mobile" project only (Pixel 7 screen, see playwright.config.ts)
test("the seat map fits a phone screen and the selection sits below it", async ({ page }) => {
  await enterSeatMap(page);

  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(fits, "page should not scroll sideways").toBe(true);

  await holdSeat(page, 77);
  const map = await page.getByRole("region", { name: "Seat map" }).boundingBox();
  const panel = await page.getByRole("complementary", { name: "Your selection" }).boundingBox();
  expect(map && panel && panel.y >= map.y + map.height, "selection panel should be below the map").toBe(true);
});
