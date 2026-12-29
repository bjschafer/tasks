import { expect, type Page, type Route, test } from "@playwright/test";
import type { Item, Me } from "../src/shared/api";

test.use({ serviceWorkers: "block" });

const email = "owner@example.test";
const at = new Date().toISOString();
const item = (state: Item["state"]): Item => ({
  id: "taxes",
  title: "Do the taxes",
  note: "",
  state,
  is_look: false,
  size: "1h",
  due_at: null,
  found: null,
  spawned_from: null,
  created_by: email,
  created_at: at,
  updated_at: at,
  promoted_at: state === "now" ? at : null,
  completed_at: null,
  started_at: null,
});

// Nothing here reaches the dev user's data.
async function mock(page: Page, state: Item["state"]) {
  const writes: string[] = [];
  page.on("request", (req) => {
    const { pathname } = new URL(req.url());
    if (pathname.startsWith("/api/") && req.method() !== "GET") writes.push(pathname);
  });
  const me: Me = { email, now_cap: 3, now_count: state === "now" ? 1 : 0, prefs: {} };
  await page.route("**/api/v1/me", (route) => route.fulfill({ json: me }));
  await page.route("**/api/v1/items?view=*", (route) =>
    route.fulfill({ json: { items: [item(state)] } }),
  );
  return writes;
}

test("a barrier asks for a strategy that can be retried, swapped, changed and closed", async ({
  page,
}) => {
  const writes = await mock(page, "backlog");
  const asked: unknown[] = [];
  const answers = [null, "Just open the folder.", "Just find one form.", "Put music on."];
  await page.route("**/api/v1/ai/approach", (route) => {
    const suggestion = answers[asked.length];
    asked.push(route.request().postDataJSON());
    return suggestion
      ? route.fulfill({ json: { suggestion } })
      : route.fulfill({ status: 502, json: { error: "ai_failed", message: "nope" } });
  });
  await page.goto("/pick");
  await page.getByRole("button", { name: /Do the taxes/ }).click();
  const toggle = page.getByRole("button", { name: "I don’t wanna" });
  await toggle.click();
  const panel = page.getByRole("group", { name: "What’s in the way?" });
  expect(writes).toEqual([]);

  await panel.getByRole("button", { name: "Feels like a lot" }).click();
  await expect(panel.getByText(/Couldn’t get a suggestion/)).toBeVisible();
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByText("Just open the folder.")).toBeVisible();
  await panel.getByRole("button", { name: "Try another" }).click();
  await expect(panel.getByText("Just find one form.")).toBeVisible();
  await panel.getByRole("button", { name: "Boring" }).click();
  await expect(panel.getByText("Put music on.")).toBeVisible();
  await expect(panel.getByText("Just find one form.")).toHaveCount(0);
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
  await toggle.click();
  await expect(panel.getByText("Put music on.")).toHaveCount(0);

  const item_id = "taxes";
  expect(asked).toEqual([
    { item_id, barrier: "big" },
    { item_id, barrier: "big" },
    { item_id, barrier: "big", avoid: ["Just open the folder."] },
    { item_id, barrier: "boring" },
  ]);
  expect(writes).toEqual(Array(4).fill("/api/v1/ai/approach"));
});

test("a late answer for an earlier barrier never appears on Now", async ({ page }) => {
  await mock(page, "now");
  const held: Route[] = [];
  await page.route("**/api/v1/ai/approach", (route) => void held.push(route));
  await page.goto("/");
  await page.getByRole("button", { name: "I don’t wanna" }).click();
  const panel = page.getByRole("group", { name: "What’s in the way?" });
  await panel.getByRole("button", { name: "Low energy" }).click();
  await expect.poll(() => held.length).toBe(1);
  await panel.getByRole("button", { name: "No idea" }).click();
  await expect.poll(() => held.length).toBe(2);
  await held[1]!.fulfill({ json: { suggestion: "Which year is it for?" } });
  await held[0]!.fulfill({ json: { suggestion: "Too late." } }).catch(() => {});
  await expect(panel.getByText("Which year is it for?")).toBeVisible();
  await expect(panel.getByText("Too late.")).toHaveCount(0);
});
