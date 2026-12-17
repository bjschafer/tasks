import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, Me } from "../src/shared/api";

test.use({ serviceWorkers: "block" });

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const email = "member@example.test";
function pick(title: string, overrides: Partial<Item> = {}): Item {
  return {
    id: title.replaceAll(" ", "-"),
    title,
    note: "",
    state: "now",
    assignee: email,
    scope: "household",
    is_look: false,
    size: "1h",
    due_at: null,
    calendar_uid: null,
    found: null,
    spawned_from: null,
    created_by: email,
    created_at: ago(20 * DAY),
    updated_at: ago(6 * DAY),
    promoted_at: ago(6 * DAY),
    completed_at: null,
    touched_at: ago(6 * DAY),
    stale: true,
    started_at: null,
    ...overrides,
  };
}

async function expectNoAgeOrStale(scope: Locator) {
  await expect(
    scope.getByText(/Check in|Last activity|untouched|In Now for|Added \d|ago\b/i),
  ).toHaveCount(0);
}

// Both browser projects can visit these states without changing the shared D1 user.
async function visit(page: Page, now: Item[], focus?: Item) {
  const unexpected: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (
      url.pathname.startsWith("/api/") &&
      (req.method() !== "GET" || url.pathname.includes("/review/"))
    ) {
      unexpected.push(`${req.method()} ${url.pathname}`);
    }
  });
  const me: Me = {
    email,
    name: "Member",
    role: "member",
    now_cap: 3,
    now_count: now.length,
    prefs: { focus_item: focus?.id ?? null },
  };
  await page.route("**/api/v1/me", (route) => route.fulfill({ json: me }));
  await page.route("**/api/v1/items?view=now*", (route) => route.fulfill({ json: { items: now } }));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Now settings" })).toBeVisible();
  await expect(page.locator(".screen-header")).not.toContainText(/\d+\s*(\/|of)\s*\d+/);
  await expect(page.locator('a[href^="/review"]')).toHaveCount(1);
  return unexpected;
}

const due = new Date(Date.now() + 3 * DAY).toISOString();

test("an empty Now says Nothing picked and offers no review entries or prompts", async ({
  page,
}) => {
  const requests = await visit(page, []);
  await expect(page.getByText("Nothing picked.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "I chose to work on" })).toHaveCount(0);
  await expect(page.getByText(/clear|free|fill|empty slot/i)).toHaveCount(0);

  await page.getByRole("link", { name: "Backlog" }).click();
  await expect(page.getByRole("heading", { name: "Backlog" })).toBeVisible();
  expect(requests).toEqual([]);
});

test("a stale half-day pick shows the deadline on Now and check-in status in detail", async ({
  page,
}) => {
  const task = pick("Replace shelf", { size: "half_day", due_at: due });
  const requests = await visit(page, [task]);
  await expect(page.getByRole("heading", { name: "I chose to work on", level: 2 })).toBeVisible();
  const card = page.locator(".item-card");
  await expect(card.locator(".item-size")).toHaveText("Half day");
  await expect(card.locator(".badge-due")).toHaveText(/^Due \S+/);
  await expect(card.getByRole("button", { name: "Work on this" })).toBeVisible();
  await expectNoAgeOrStale(card);

  await page.route(`**/api/v1/items/${task.id}`, (route) =>
    route.fulfill({
      json: { ...task, stale: undefined, touched_at: undefined, started_at: undefined, events: [] },
    }),
  );
  await card.getByRole("link", { name: task.title }).click();
  await expect(page.getByText("Ready for a check-in", { exact: true })).toBeVisible();
  await expect(page.locator(".detail-summary")).toContainText("Last activity");
  expect(requests).toEqual([]);
});

test("a stale Look keeps its 15-minute rule and Start button, without check-in text", async ({
  page,
}) => {
  const requests = await visit(page, [pick("Compare samples", { is_look: true, size: "15m" })]);
  const card = page.locator(".item-card");
  await expect(card.locator(".badge-look")).toHaveText("Look");
  await expect(card.getByText("15 minutes, then write down what you found.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Start 15 minutes" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Work on this" })).toHaveCount(0);
  await expectNoAgeOrStale(card);
  expect(requests).toEqual([]);
});

test("an active Look stays first with a live countdown and collapses the rest", async ({
  page,
}) => {
  const started = ago(5 * 60_000);
  const look = pick("Inspect finish", {
    is_look: true,
    size: "15m",
    started_at: started,
    touched_at: started,
    stale: false,
  });
  const other = pick("Other pick", { size: "half_day", due_at: due });
  const requests = await visit(page, [other, look], look);
  await expect(page.getByRole("heading", { name: "Doing", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "I chose to work on" })).toHaveCount(0);
  const doing = page.locator(".item-list").first();
  await expect(doing.locator(".item-card", { hasText: look.title })).toBeVisible();
  const countdown = doing.locator(".look-timer-countdown");
  await expect(countdown).toHaveText(/^\d+:\d{2} left$/);
  // Five of fifteen minutes have passed: the clock was not reset by visiting.
  const [minutes] = (await countdown.innerText()).split(":").map(Number);
  expect(minutes).toBeLessThanOrEqual(10);
  await expect(doing.getByRole("button", { name: "Leave focus" })).toBeVisible();

  const others = page.getByRole("button", { name: /Show other Now items/ });
  await expect(others).toContainText("1");
  await expect(page.locator("#other-now-items")).toBeHidden();
  await others.click();
  const otherCard = page.locator("#other-now-items .item-card", { hasText: other.title });
  await expect(otherCard.locator(".badge-due")).toHaveText(/^Due \S+/);
  await expectNoAgeOrStale(otherCard);
  expect(requests).toEqual([]);
});

test("a full Now hides capacity at home and shows it in the swap dialog", async ({ page }) => {
  const full = [1, 2, 3].map((n) => pick(`Pick ${n}`));
  const candidate = pick("Backlog candidate", {
    state: "backlog",
    due_at: due,
    created_at: ago(30 * DAY),
    promoted_at: null,
  });
  await page.route("**/api/v1/items?view=backlog*", (route) =>
    route.fulfill({ json: { items: [candidate] } }),
  );
  await page.route("**/api/v1/items/*/promote", (route) =>
    route.fulfill({
      status: 409,
      json: { error: "now_full", message: "Now is full (3/3).", now: full },
    }),
  );
  const requests = await visit(page, full);
  await expect(page.getByRole("heading", { name: "I chose to work on" })).toBeVisible();
  await expect(page.locator(".item-card")).toHaveCount(3);
  await expect(page.locator("body")).not.toContainText(/\b3\s*(\/|of)\s*3\b/);
  await expect(page.getByText(/Now is full/i)).toHaveCount(0);

  // Backlog cards carry no age either, but keep due date and size.
  await page.getByRole("link", { name: "Backlog", exact: true }).click();
  const card = page.locator(".item-card", { hasText: candidate.title });
  await expect(card.locator(".badge-due")).toHaveText(/^Due \S+/);
  await expect(card.locator(".item-size")).toHaveText("1 hour");
  await expectNoAgeOrStale(card);
  expect(requests).toEqual([]);

  await card.getByRole("button", { name: "Add to Now", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Now is full" })).toBeVisible();
  await expect(dialog).toContainText(/\b3\s*(\/|of)\s*3\b/);
  await Promise.all(full.map((pick) => expect(dialog).toContainText(pick.title)));

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect(requests).toEqual([`POST /api/v1/items/${candidate.id}/promote`]);
});

test("the Review tab keeps age and activity in Check-ins", async ({ page }) => {
  const stale = pick("Check fixture");
  await page.route("**/api/v1/review/next?**", (route) =>
    route.fulfill({ json: { mode: "aging", item: stale, remaining: 1 } }),
  );
  const requests = await visit(page, [stale]);
  await expect(page.getByRole("link", { name: stale.title })).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByRole("link", { name: "Check-ins" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Deliberate review is where age and last activity belong.
  await expect(page.getByRole("heading", { name: stale.title, level: 2 })).toBeVisible();
  await expect(page.locator(".review-meta")).toContainText("In Now for");
  await expect(page.locator(".review-meta")).toContainText("Last activity");
  await expect(page.getByRole("link", { name: "Recent captures" })).toBeVisible();
});

test("a failed load cannot look like an empty Now", async ({ page }) => {
  let failed = false;
  await page.route("**/api/v1/items?view=now", (route) => {
    if (failed) return route.fulfill({ json: { items: [] } });
    failed = true;
    return route.abort();
  });
  await page.route("**/api/v1/me", (route) =>
    route.fulfill({
      json: {
        email,
        name: "Member",
        role: "member",
        now_cap: 3,
        now_count: 0,
        prefs: {},
      } satisfies Me,
    }),
  );
  await page.goto("/");
  await expect(page.getByText("Could not load Now.")).toBeVisible();
  await expect(page.getByText("Nothing picked.")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Nothing picked.")).toBeVisible();
});
