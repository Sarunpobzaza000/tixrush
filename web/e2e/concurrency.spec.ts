import { expect, test } from "./fixtures";
import { enterSeatMap, holdSeat, seat } from "./helpers";

// Each browser context has its own sessionStorage, so these are two different users
test.describe("two users at the same time", () => {
  test("a hold shows up on the other user's screen without a refresh", async ({ browser }) => {
    const alice = await (await browser.newContext()).newPage();
    const bob = await (await browser.newContext()).newPage();
    await enterSeatMap(alice);
    await enterSeatMap(bob);

    await holdSeat(alice, 41);
    await expect(seat(bob, 41)).toHaveAttribute("data-status", "held"); // pushed by SSE

    // A held seat is aria-disabled, and Playwright waits for disabled elements to become enabled.
    // force: true clicks it anyway, like an impatient user would.
    await seat(bob, 41).click({ force: true });
    await expect(seat(bob, 41)).toHaveAttribute("data-status", "held");
    await expect(bob.getByTestId("hold-timer")).toBeHidden();

    await alice.getByRole("button", { name: "Confirm booking" }).click();
    await expect(seat(bob, 41)).toHaveAttribute("data-status", "booked");
  });

  test("both click the same seat at once: exactly one gets it", async ({ browser }) => {
    const alice = await (await browser.newContext()).newPage();
    const bob = await (await browser.newContext()).newPage();
    await enterSeatMap(alice);
    await enterSeatMap(bob);

    await Promise.all([seat(alice, 42).click(), seat(bob, 42).click()]);

    // wait until both pages have settled on a result
    for (const page of [alice, bob]) {
      await expect(seat(page, 42)).toHaveAttribute("data-status", /^(mine|held)$/);
    }
    const winners = [];
    for (const page of [alice, bob]) {
      if ((await seat(page, 42).getAttribute("data-status")) === "mine") winners.push(page);
    }
    expect(winners).toHaveLength(1);

    // The other user has no hold. (They see either the "Someone just took seat E2" message,
    // or, if the SSE update arrived before their click, a seat that was already held.)
    const loser = winners[0] === alice ? bob : alice;
    await expect(loser.getByTestId("hold-timer")).toBeHidden();
    await expect(seat(loser, 42)).toHaveAttribute("data-status", "held");
  });
});
