import { expect, test } from "@playwright/test";

/**
 * The shell loads and every tab renders its own screen. This is a wiring
 * check, not a rules check: the rules are covered by the Worker tests, which
 * are far cheaper than a browser.
 */

const SCREENS = [
  { path: "/", heading: "Now" },
  { path: "/backlog", heading: "Backlog" },
  { path: "/pick", heading: "What sounds good?" },
  { path: "/add", heading: "Quick add" },
  { path: "/done", heading: "Done" },
  { path: "/help", heading: "How this works" },
];

test.describe("app shell", () => {
  for (const screen of SCREENS) {
    test(`${screen.path} renders`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.message));

      await page.goto(screen.path);
      await expect(page.getByRole("heading", { name: screen.heading, level: 1 })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test("the tab bar moves between screens", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Now");

    await page.getByRole("link", { name: "Backlog", exact: true }).click();
    await expect(page).toHaveURL("/backlog");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Backlog");

    await page.getByRole("link", { name: "Done", exact: true }).click();
    await expect(page).toHaveURL("/done");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Done");
  });
});
