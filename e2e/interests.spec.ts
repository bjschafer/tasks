import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("questions are opt-in, stay with their title and disappear on a new draw", async ({
  page,
}) => {
  const items = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    title: `Project ${i}`,
    state: "backlog",
    note: "",
    updated_at: "2026-01-01",
  }));
  await page.route("**/api/v1/items?view=backlog*", (route) => route.fulfill({ json: { items } }));
  const requests: string[][] = [];
  await page.route("**/api/v1/ai/interests", (route) => {
    const { ids } = route.request().postDataJSON();
    requests.push(ids);
    if (requests.length === 1) return route.fulfill({ status: 502 });
    return route.fulfill({ json: { bits: { [ids[0]]: "What would you design?" } } });
  });
  await page.goto("/pick");
  const ask = page.getByRole("button", { name: "What’s interesting here?" });
  await expect(ask).toBeVisible();
  expect(requests).toHaveLength(0);
  await ask.click();
  await page.getByRole("button", { name: "Try questions again" }).click();
  await expect(page.getByText("What would you design?")).toBeVisible();
  const hand = await page.locator(".pick-title").allTextContents();
  expect(requests[1]!.map((id) => `Project ${id}`)).toEqual(hand);
  await expect(
    page.getByRole("listitem").filter({ hasText: "What would you design?" }),
  ).toContainText(hand[0]!);
  await page.getByRole("button", { name: "Show me others" }).click();
  await expect(ask).toBeVisible();
  await expect(page.getByText("What would you design?")).toHaveCount(0);
  expect(requests).toHaveLength(2);
});
