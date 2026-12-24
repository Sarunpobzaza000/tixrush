import { expect, test } from "./fixtures";
import { enterSeatMap } from "./helpers";

// Regression test for BUG-02 (GitHub #5): when the stream answers with an error page
// (Go is down, so the Next.js proxy returns 500), the browser stops retrying for good.
// The page must reconnect by itself once the server is back.
test("BUG-02: the seat page reconnects after the stream returned 500", async ({ page }) => {
  await enterSeatMap(page);

  // "Server down": every stream request gets a 500. Reload so the page connects again and gets one.
  let served500 = 0;
  await page.route("**/api/events/1/stream", (route) => {
    served500++;
    return route.fulfill({ status: 500, body: "down" });
  });
  await page.reload();
  await expect.poll(() => served500, { message: "the page should have hit the 500" }).toBeGreaterThan(0);
  await expect(page.getByTestId("live-status")).toHaveAttribute("data-live", "false");
  // Let every connection attempt from the reload get its 500 (dev mode opens the stream twice).
  // 1 s is shorter than the page's own 2 s retry, so this wait cannot hide the bug.
  await page.waitForTimeout(1_000);

  // "Server back": stop answering 500. Without the fix the badge stays on Connecting… forever.
  await page.unroute("**/api/events/1/stream");
  await expect(page.getByTestId("live-status")).toHaveAttribute("data-live", "true");
});
