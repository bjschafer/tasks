import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, Me, PromoteResponse } from "../src/shared/api";

/**
 * Review screen (spec §10 item 3, §7.2). Its queue and pacing branches use
 * real mutations with only the fixed-age review responses intercepted.
 *
 * - Backlog: fully real. 7-day backdating is not possible through the API
 *   (§7.2's "untouched" window is fixed, not a pref), so there is no way to
 *   make a freshly-created item actually show up in the queue; this only
 *   exercises the Mine/Anyone chips, which are real regardless of what the
 *   queue holds.
 * - Now (R11 stale): the API's "stale" flag needs a Now item untouched for
 *   `now_stale_days`, which again means waiting real days. Instead, a real
 *   item is seeded and GET /review/next is intercepted to hand it back
 *   decorated with `stale: true`; the "Keep in Now" click still calls the
 *   real API, so /keep itself is exercised end to end.
 * - Recent captures: a real share capture is shown through an intercepted
 *   recent response, while its Keep action calls the real API.
 *
 * Runs serial, like flows.spec.ts, and does not touch Now beyond the one
 * item it seeds: another spec owns clearing/filling it.
 */

const API = "/api/v1";

test.describe.configure({ mode: "serial" });
// The PWA's service worker handles fetches, which would hide page.route's
// mock of /review/next below from Playwright.
test.use({ serviceWorkers: "block" });

async function api<T>(
  request: APIRequestContext,
  path: string,
  init?: { method?: string; data?: unknown },
): Promise<T> {
  const res = await request.fetch(API + path, {
    method: init?.method ?? "GET",
    ...(init?.data === undefined ? {} : { data: init.data }),
  });
  const body = await res.text();
  const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : null;
  // The local dev worker has no calendar; the item is saved regardless.
  if (!res.ok() && parsed?.error === "calendar_failed" && parsed.item) return parsed.item as T;
  if (!res.ok()) throw new Error(`${init?.method ?? "GET"} ${path} -> ${res.status()} ${body}`);
  return parsed as T;
}

let savedPrefs: Record<string, unknown> | undefined;

test.beforeAll(async ({ request }) => {
  const me = await api<Me>(request, "/me");
  savedPrefs = me.prefs;
  // Not load-bearing for the mocked Now case below (the response is
  // intercepted regardless), but the task calls for it as prep for the
  // stale case; restored in afterAll either way.
  await api(request, "/me", {
    method: "PATCH",
    data: { prefs: { ...me.prefs, now_stale_days: 1 } },
  });
});

test.afterAll(async ({ request }) => {
  if (savedPrefs) {
    await api(request, "/me", { method: "PATCH", data: { prefs: savedPrefs } });
  }
});

test("the Mine/Anyone chips switch the review queue", async ({ page, request }) => {
  const title = `Review chip check ${Date.now()}`;
  const created = await api<Item>(request, "/items", {
    method: "POST",
    data: { title, source: "web" },
  });

  await page.goto("/review");
  await expect(page.getByRole("heading", { name: "Review", level: 1 })).toBeVisible();

  const mineChip = page.getByRole("button", { name: "Mine", exact: true });
  const anyoneChip = page.getByRole("button", { name: "Anyone", exact: true });
  await expect(mineChip).toBeVisible();
  await expect(anyoneChip).toBeVisible();
  await expect(mineChip).toHaveAttribute("aria-pressed", "true");

  const anyoneRequest = page.waitForRequest(
    (req) => req.url().includes("/api/v1/review/next") && req.url().includes("assignee=anyone"),
  );
  await anyoneChip.click();
  await anyoneRequest;
  await expect(anyoneChip).toHaveAttribute("aria-pressed", "true");
  await expect(mineChip).toHaveAttribute("aria-pressed", "false");

  // Leave this direct capture out of the new recent queue for later tests.
  await api(request, `/items/${created.id}/keep`, { method: "POST" });
});

test("the Review tab opens recent capture sorting and Keep for later advances it", async ({
  page,
  request,
}) => {
  const title = `Recent capture ${Date.now()}`;
  const created = await api<Item>(request, "/items", {
    method: "POST",
    data: { title, source: "share" },
  });

  await page.goto("/");
  await expect(page.getByRole("link", { name: /Sort recent captures/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Check in on ready items/ })).toHaveCount(0);

  let recentCalls = 0;
  await page.route("**/api/v1/review/next?**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("mode") !== "recent") return route.continue();
    recentCalls += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        mode: "recent",
        item: recentCalls === 1 ? created : null,
        remaining: recentCalls === 1 ? 1 : 0,
      }),
    });
  });

  await page.getByRole("link", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/review$/);
  await page.getByRole("link", { name: "Recent captures" }).click();
  await expect(page).toHaveURL(/\/review\/recent$/);
  await expect(page.getByRole("link", { name: "Recent captures" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to Now" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Keep for later" })).toBeVisible();

  const keepRequest = page.waitForRequest(
    (req) => req.url().endsWith(`/items/${created.id}/keep`) && req.method() === "POST",
  );
  await page.getByRole("button", { name: "Keep for later" }).click();
  await keepRequest;
  await expect(page.getByText("No recent captures need sorting.", { exact: false })).toBeVisible();
});

test("a backlog item can be brought back later without changing its deadline", async ({
  page,
  request,
}) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  const dateAfter = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };
  const dueDate = dateAfter(1);
  const bringBackDate = dateAfter(7);
  const title = `Bring back ${Date.now()}`;
  const created = await api<Item>(request, "/items", {
    method: "POST",
    data: { title, due_at: dueDate, source: "web" },
  });

  let recentCalls = 0;
  await page.route("**/api/v1/review/next?**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("mode") !== "recent") return route.continue();
    recentCalls += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        mode: "recent",
        item: recentCalls === 1 ? created : null,
        remaining: recentCalls === 1 ? 1 : 0,
      }),
    });
  });

  await page.goto("/review/recent");
  await page.getByRole("button", { name: "Bring back…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Date").fill(bringBackDate);
  await expect(dialog.getByText("before it comes back", { exact: false })).toBeVisible();

  const scheduleRequest = page.waitForRequest(
    (req) => req.url().endsWith(`/items/${created.id}/resurface`) && req.method() === "POST",
  );
  await dialog.getByRole("button", { name: "Bring back", exact: true }).click();
  await scheduleRequest;
  await expect(page.getByText("No recent captures need sorting.", { exact: false })).toBeVisible();

  await page.goto(`/items/${created.id}`);
  await expect(page.getByText("Comes back", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Date").first()).toHaveValue(dueDate);
  await page.getByRole("button", { name: "Reschedule", exact: true }).click();
  const cancelRequest = page.waitForRequest(
    (req) => req.url().endsWith(`/items/${created.id}/resurface`) && req.method() === "DELETE",
  );
  await page.getByRole("dialog").getByRole("button", { name: "Cancel schedule" }).click();
  await cancelRequest;
  await expect(page.getByText("Comes back", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Date").first()).toHaveValue(dueDate);
});

test("review pauses after three decisions and can continue with another batch", async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const dueAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const items = await Promise.all(
    Array.from({ length: 4 }, (_, index) =>
      api<Item>(request, "/items", {
        method: "POST",
        data: {
          title: `Review batch ${stamp} ${index + 1}`,
          source: "share",
          ...(index === 0 ? { due_at: dueAt } : {}),
        },
      }),
    ),
  );

  let recentCalls = 0;
  await page.route("**/api/v1/review/next?**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("mode") !== "recent") return route.continue();
    const item = items[recentCalls] ?? null;
    const remaining = item ? items.length - recentCalls : 0;
    recentCalls += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ mode: "recent", item, remaining }),
    });
  });

  let failFirstKeep = true;
  await page.route(`**/api/v1/items/${items[0]!.id}/keep`, (route) => {
    if (!failFirstKeep) return route.continue();
    failFirstKeep = false;
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal", message: "Try again" }),
    });
  });

  await page.goto("/review/recent");
  await expect(page.getByRole("heading", { name: items[0]!.title, level: 2 })).toBeVisible();
  await expect(page.locator(".screen-header .cap-badge")).toHaveText("0 of 3");
  await expect(page.locator(".review-due")).toContainText("overdue");

  // Canceling a dialog and a failed mutation both leave the item and batch
  // progress unchanged.
  await page.getByRole("button", { name: "Drop", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".screen-header .cap-badge")).toHaveText("0 of 3");

  await page.getByRole("button", { name: "Keep for later" }).click();
  await expect(page.getByText("Try again", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: items[0]!.title, level: 2 })).toBeVisible();
  await expect(page.locator(".screen-header .cap-badge")).toHaveText("0 of 3");

  await page.getByRole("button", { name: "Keep for later" }).click();
  await expect(page.getByRole("heading", { name: items[1]!.title, level: 2 })).toBeVisible();
  await expect(page.locator(".screen-header .cap-badge")).toHaveText("1 of 3");

  await page.getByRole("button", { name: "Keep for later" }).click();
  await expect(page.getByRole("heading", { name: items[2]!.title, level: 2 })).toBeVisible();
  await expect(page.locator(".screen-header .cap-badge")).toHaveText("2 of 3");

  await page.getByRole("button", { name: "Keep for later" }).click();

  await expect(
    page.getByRole("heading", { name: "That's enough for now", level: 2 }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Now" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review more" })).toBeVisible();
  expect(recentCalls).toBe(3);

  await page.getByRole("button", { name: "Review more" }).click();
  await expect(page.getByRole("heading", { name: items[3]!.title, level: 2 })).toBeVisible();
  await expect(page.locator(".screen-header .cap-badge")).toHaveText("0 of 3");

  await page.getByRole("button", { name: "Keep for later" }).click();
  await expect(page.getByText("No recent captures need sorting.", { exact: false })).toBeVisible();
});

test("a Now check-in offers plain choices, and keep calls the real API", async ({
  page,
  request,
}) => {
  const title = `Review stale now ${Date.now()}`;
  const created = await api<Item>(request, "/items", {
    method: "POST",
    data: { title, size: "15m", source: "web" },
  });
  const promoted = await api<PromoteResponse>(request, `/items/${created.id}/promote`, {
    method: "POST",
  });
  const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
  const staleItem = {
    ...promoted.item,
    stale: true,
    touched_at: fourDaysAgo,
    promoted_at: promoted.item.promoted_at ?? fourDaysAgo,
  };

  await page.route("**/api/v1/review/next**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ mode: "aging", item: staleItem, remaining: 1 }),
    }),
  );

  await page.goto("/review");
  await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  await expect(page.locator(".review-caption")).toHaveText("Still relevant?");
  await expect(page.locator(".review-meta")).toContainText("In Now for");
  await expect(page.locator(".review-meta")).toContainText("Last activity");

  await expect(page.getByRole("button", { name: "Keep in Now" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Put aside" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Look", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Split", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Drop", exact: true })).toBeVisible();

  const keepRequest = page.waitForRequest(
    (req) => req.url().endsWith(`/items/${created.id}/keep`) && req.method() === "POST",
  );
  await page.getByRole("button", { name: "Keep in Now" }).click();
  await keepRequest;

  // The mocked route keeps handing back the same id; Review's safety net
  // reports the failed advance rather than claiming the queue is empty.
  await expect(page.getByText("Could not load the next item.", { exact: false })).toBeVisible();
  await expect(page.getByText("Nothing needs a check-in.", { exact: false })).toHaveCount(0);
});
