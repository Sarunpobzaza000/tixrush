import { expect, type Page } from "@playwright/test";

// Seat ids in the database are 1-100; the page shows them as rows A-J of 10 seats
export const seat = (page: Page, id: number) => page.getByTestId(`seat-${id}`);

// Open the site as a new visitor: waiting room first, then the seat map with a live connection
export async function enterSeatMap(page: Page) {
  // Remember every URL the tab visits: the queue page can be on screen for less than a second
  const visited: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname);
  });

  await page.goto("/");
  // The live badge exists only on the seat map, which needs an access pass from the queue
  await expect(page.getByTestId("live-status")).toHaveAttribute("data-live", "true", { timeout: 20_000 });
  expect(visited, "should pass through the waiting room first").toContain("/queue");
}

export async function holdSeat(page: Page, id: number) {
  await seat(page, id).click();
  await expect(seat(page, id)).toHaveAttribute("data-status", "mine");
  await expect(page.getByTestId("hold-timer")).toBeVisible();
}
