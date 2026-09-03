import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, ItemsResponse } from "../src/shared/api";

/**
 * Flows the Worker tests cannot see, because they live in the frontend's
 * orchestration rather than in any one endpoint: the promote flow answering
 * the API's preconditions for the user, and the backlog filter.
 *
 * Each test seeds through the API and clears Now first, so it does not care
 * what the local D1 happened to hold.
 *
 * The desktop project skips this file (see playwright.config.ts): both
 * projects share the one local D1 and the one dev user, so a second parallel
 * run would fight this one over the same Now cap. The flows do not differ by
 * engine, so running them once is enough.
 */

const API = "/api/v1";

test.describe.configure({ mode: "serial" });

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

/** Now is per-person and capped, so a promote test needs the room first. */
async function clearNow(request: APIRequestContext) {
  const { items } = await api<ItemsResponse>(request, "/items?view=now");
  for (const item of items) {
    await api(request, `/items/${item.id}/demote`, {
      method: "POST",
      data: { reason: "not_today" },
    });
  }
}

test("promoting an unclaimed item claims it in one press", async ({ page, request }) => {
  await clearNow(request);
  const title = `Unclaimed ${Date.now()}`;
  await api<Item>(request, "/items", {
    method: "POST",
    data: { title, assignee: "anyone", size: "15m", source: "web" },
  });

  await page.goto("/backlog");
  const card = page.locator(".item-card", { hasText: title });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Promote", exact: true }).click();

  // No size prompt and no swap prompt: it leaves the backlog on its own, and
  // waiting for that is also what keeps the promote from being cut off by the
  // navigation below.
  await expect(card).toHaveCount(0);

  await page.goto("/");
  await expect(page.locator(".item-card", { hasText: title })).toBeVisible();

  const { items } = await api<ItemsResponse>(request, "/items?view=now");
  const promoted = items.find((i) => i.title === title);
  expect(promoted?.assignee).toBe("braxton@cmdcentral.xyz");
});

test("the backlog filter chips can always get back to the default view", async ({
  page,
  request,
}) => {
  const mine = `Mine ${Date.now()}`;
  const anyone = `Anyone ${Date.now()}`;
  await api(request, "/items", { method: "POST", data: { title: mine, source: "web" } });
  await api(request, "/items", {
    method: "POST",
    data: { title: anyone, assignee: "anyone", source: "web" },
  });

  await page.goto("/backlog");
  await expect(page.locator(".item-card", { hasText: anyone })).toBeVisible();

  await page.getByRole("button", { name: "Mine", exact: true }).click();
  await expect(page.locator(".item-card", { hasText: anyone })).toHaveCount(0);

  await page.getByRole("button", { name: "Mine + Anyone" }).click();
  await expect(page.locator(".item-card", { hasText: anyone })).toBeVisible();
  await expect(page.locator(".item-card", { hasText: mine })).toBeVisible();
});

test("a picker closes on a tap outside it", async ({ page, request }) => {
  const title = `Reassign me ${Date.now()}`;
  await api(request, "/items", { method: "POST", data: { title, source: "web" } });

  await page.goto("/backlog");
  const card = page.locator(".item-card", { hasText: title });
  await card.getByRole("button", { name: "Reassign" }).click();
  await expect(page.locator("dialog[open]")).toBeVisible();

  // Top-left of the viewport is backdrop for every dialog in the app.
  await page.mouse.click(8, 8);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});
