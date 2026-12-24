import { test as base, expect } from "@playwright/test";
import { resetData } from "./reset";

// Every test starts from fresh data, so each one can run alone, in any order, as often as you like
// (for example when you press play on a single test in `npx playwright test --ui`).
export const test = base.extend<{ freshData: void }>({
  freshData: [
    // Playwright fixtures always take an object first; this one needs nothing from it
    async ({}, use) => {
      resetData();
      await use();
    },
    { auto: true },
  ],
});

export { expect };
