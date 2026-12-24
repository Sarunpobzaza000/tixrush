import { expect, test } from "./fixtures";
import { enterSeatMap, holdSeat, seat } from "./helpers";

// The test server runs with HOLD_TTL=8s (playwright.config.ts)
test("an expired hold goes back to everyone", async ({ browser }) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await enterSeatMap(alice);
  await enterSeatMap(bob);

  await holdSeat(alice, 60);
  await expect(seat(bob, 60)).toHaveAttribute("data-status", "held");

  // nobody clicks anything: Redis expires the key and SSE tells both pages
  await expect(alice.getByTestId("notice")).toContainText("Your hold ran out", { timeout: 15_000 });
  await expect(seat(alice, 60)).toHaveAttribute("data-status", "available");
  await expect(seat(bob, 60)).toHaveAttribute("data-status", "available", { timeout: 15_000 });
});
