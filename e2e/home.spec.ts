import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { AttentionResponse, Item, Me } from "../src/shared/api";

test.use({ serviceWorkers: "block" });

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const email = "owner@example.test";
function pick(title: string, overrides: Partial<Item> = {}): Item {
  return {
    id: title.replaceAll(" ", "-"),
    title,
    note: "",
    state: "now",
    is_look: false,
    size: "1h",
    due_at: null,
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

async function expectNoAgeOrStale(area: Locator) {
  await expect(
    area.getByText(/Check in|Last activity|untouched|In Now for|Added \d|ago\b/i),
  ).toHaveCount(0);
}

// Both browser projects can visit these states without changing the single D1 user.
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

test("the picker shows unseen choices before repeating and leaves no trace", async ({ page }) => {
  await page.clock.install();
  const items = Array.from({ length: 7 }, (_, i) =>
    pick(`Option ${i}`, { state: "backlog", note: `Note ${i}`, intent: i < 4 ? "idea" : "task" }),
  );
  let reads = 0;
  await page.route("**/api/v1/items?view=backlog*", (route) => {
    reads++;
    return route.fulfill({ json: { items } });
  });
  const requests = await visit(page, []);
  const link = page.getByRole("link", { name: "Help me pick something" });
  await expect(link).toBeVisible();
  expect(reads).toBe(0);
  await link.click();
  const list = page.getByRole("list", { name: "Suggestions" });
  const choices = list.getByRole("listitem");
  const titles = list.getByText(/^Option \d$/);
  await expect(titles).toHaveCount(3);
  const original = await titles.allTextContents();
  for (const item of items) item.size = "half_day";
  await page.clock.fastForward(30_000);
  await expect(list.getByText("Half day")).toHaveCount(3);
  await expect(titles).toHaveText(original);
  const more = page.getByRole("button", { name: "Show me others" });
  await more.click();
  await expect(titles).toHaveCount(3);
  const second = await titles.allTextContents();
  await more.click();
  await expect(titles).toHaveCount(1);
  const last = await titles.innerText();
  expect([...original, ...second, last].sort()).toEqual(items.map((item) => item.title));
  await page.getByRole("button", { name: "Shuffle again" }).click();
  await expect(choices).toHaveCount(3);
  await expect(list).not.toContainText(last);
  await choices.first().getByRole("button").click();
  await expect(list.getByText(/^Note /)).toBeVisible();
  await page.getByRole("button", { name: "Never mind" }).click();
  await expect(page.getByText("Nothing picked.", { exact: true })).toBeVisible();
  expect(requests).toEqual([]);
});

test("a situation narrows every shuffle without rechecking or recording activity", async ({
  page,
}) => {
  await page.clock.install();
  const matches = ["Read a story", "Email Sam", "Play chess", "Buy tickets"].map((title, i) =>
    pick(title, { state: "backlog", intent: i % 2 ? "idea" : "task" }),
  );
  const items = [...matches, pick("Mow the lawn", { state: "backlog" })];
  await page.route("**/api/v1/items?view=backlog*", (route) => route.fulfill({ json: { items } }));
  await page.route("**/api/v1/ai/match-situation", (route) => {
    expect(route.request().postDataJSON()).toEqual({ situation: "Cat on my lap, phone only" });
    return route.fulfill({ json: { ids: matches.map((item) => item.id) } });
  });
  const requests = await visit(page, []);
  const open = page.getByRole("link", { name: "Help me pick something" });
  await open.click();
  const narrow = page.getByRole("button", { name: "Pick for my situation" });
  await narrow.click();
  const field = page.getByRole("textbox", { name: "What’s your situation?" });
  await page.getByRole("button", { name: "Cat on my lap" }).click();
  await expect(field).toHaveValue("Cat on my lap");
  await expect(page.getByRole("img", { name: "Salem and Arya" })).toBeVisible();
  await field.fill("Cat on my lap, phone only");
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Find matches" }).click();
  await expect(page.getByRole("button", { name: "Change" })).toBeVisible();
  const titles = page.locator(".pick-title");
  await expect(titles).toHaveCount(3);
  const first = await titles.allTextContents();
  await page.clock.fastForward(30_000);
  await expect(titles).toHaveText(first);
  await page.getByRole("button", { name: "Show me others" }).click();
  await expect(titles).toHaveCount(1);
  expect([...first, await titles.innerText()].sort()).toEqual(
    matches.map((item) => item.title).sort(),
  );
  await page.getByRole("button", { name: "Never mind" }).click();
  await open.click();
  await narrow.click();
  await expect(field).toHaveValue("");
  expect(requests).toEqual(["POST /api/v1/ai/match-situation"]);
});

test("a failed check can retry and an empty match never offers an unrelated pick", async ({
  page,
}) => {
  const item = pick("Fix the fence", { state: "backlog" });
  await page.route("**/api/v1/items?view=backlog*", (route) =>
    route.fulfill({ json: { items: [item] } }),
  );
  let attempts = 0;
  await page.route("**/api/v1/ai/match-situation", (route) =>
    ++attempts === 1 ? route.fulfill({ status: 502 }) : route.fulfill({ json: { ids: [] } }),
  );
  await page.goto("/pick");
  await page.getByRole("button", { name: "Pick for my situation" }).click();
  const field = page.getByRole("textbox");
  const submit = page.getByRole("button", { name: "Find matches" });
  await field.fill("   ");
  await expect(submit).toBeDisabled();
  await field.fill("Arya is asleep on me");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t check");
  await expect(field).toHaveValue("Arya is asleep on me");
  await submit.click();
  await expect(page.getByText(/Nothing seems to fit/)).toBeVisible();
  await expect(page.getByText(item.title)).toHaveCount(0);
  await page.getByRole("button", { name: "Change" }).click();
  await field.fill("Salem is asleep on me");
  await expect(page.getByRole("img", { name: "Salem and Arya" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText(/Arya is asleep/)).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText(item.title)).toBeVisible();
  await expect(page.getByRole("img", { name: "Salem and Arya" })).toHaveCount(0);
});

test("a filtered backlog still offers both kinds, and canceling size keeps the choices", async ({
  page,
}) => {
  const idea = pick("Visit the museum", { state: "backlog", intent: "idea", size: null });
  const task = pick("Return books", { state: "backlog", due_at: due });
  await page.route("**/api/v1/items?view=backlog*", (route) =>
    route.fulfill({ json: { items: [idea, task] } }),
  );
  const requests = await visit(page, []);
  await page.getByRole("link", { name: "Backlog" }).click();
  const tasks = page.getByRole("button", { name: "Tasks", exact: true });
  await tasks.click();
  await expect(page.getByRole("link", { name: task.title })).toBeVisible();
  await expect(page.getByRole("link", { name: idea.title })).toHaveCount(0);
  await page.getByRole("link", { name: "Help me pick something" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Return books/ })).toContainText("Due");
  await expect(page.getByText(/Show me others|Shuffle again/)).toHaveCount(0);
  await page.getByRole("button", { name: /Visit the museum/ }).click();
  await page.getByRole("button", { name: "Add to Now" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: /Visit the museum/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await page.getByRole("button", { name: "Never mind" }).click();
  await expect(tasks).toHaveAttribute("aria-pressed", "true");
  expect(requests).toEqual([]);
});

test("when Now is full the picker keeps the selection until a swap is confirmed", async ({
  page,
}) => {
  const candidate = pick("Take a walk", { state: "backlog" });
  const now = [pick("Do laundry"), pick("Make soup"), pick("Call home")];
  await page.route("**/api/v1/items?view=backlog*", (route) =>
    route.fulfill({ json: { items: [candidate] } }),
  );
  await page.route("**/api/v1/items/*/promote", (route) => {
    if (route.request().postDataJSON().swap_out === "Make-soup") {
      const promoted = { ...candidate, state: "now" as const };
      now.splice(1, 1, promoted);
      return route.fulfill({ json: { item: promoted } });
    }
    return route.fulfill({
      status: 409,
      json: { error: "now_full", message: "Now is full (3/3).", now },
    });
  });
  const requests = await visit(page, now);
  await page.getByRole("link", { name: "Backlog" }).click();
  await page.getByRole("link", { name: "Help me pick something" }).click();
  await page.getByRole("button", { name: /Take a walk/ }).click();
  await page.getByRole("button", { name: "Add to Now" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Now is full (3/3).")).toBeVisible();
  await dialog.getByRole("button", { name: /Make soup/ }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("link", { name: candidate.title })).toBeVisible();
  await expect(page.getByText("Make soup")).toHaveCount(0);
  expect(requests).toEqual(Array(2).fill(`POST /api/v1/items/${candidate.id}/promote`));
});

test("a failed picker load is not an empty backlog", async ({ page }) => {
  let failed = false;
  await page.route("**/api/v1/items?view=backlog*", (route) => {
    if (failed) return route.fulfill({ json: { items: [] } });
    failed = true;
    return route.fulfill({ status: 503 });
  });
  await page.goto("/pick");
  await expect(page.getByRole("alert")).toContainText("Couldn’t load");
  await expect(page.getByText(/nothing in your backlog/)).toHaveCount(0);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText(/nothing in your backlog/)).toBeVisible();
  await page.getByRole("button", { name: "Never mind" }).click();
  await expect(page).toHaveURL("/");
});

test("a stale half-day pick shows the deadline on Now and check-in status in detail", async ({
  page,
}) => {
  const task = pick("Replace shelf", { size: "half_day", due_at: due });
  const requests = await visit(page, [task]);
  await expect(page.getByRole("heading", { name: "I chose to work on", level: 2 })).toBeVisible();
  const card = page.locator(".item-card");
  await expect(card.getByText("Half day", { exact: true })).toBeVisible();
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
  await expect(card.getByText("1 hour", { exact: true })).toBeVisible();
  await expectNoAgeOrStale(card);
  expect(requests).toEqual([]);

  await card.getByRole("button", { name: `More actions for ${candidate.title}` }).click();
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

const attention = "**/api/v1/attention";
const noDue = "No Tasks due in the next 24 hours or overdue.";

function dates(overrides: Partial<AttentionResponse> = {}): AttentionResponse {
  return { as_of: new Date().toISOString(), due: [], returning: [], ...overrides };
}

test("dates preview two per group and expand without deciding anything", async ({ page }) => {
  const due = [1, 2, 3].map((n) => ({
    id: `due-${n}`,
    title: `Deadline ${n}`,
    due_at: ago((4 - n) * DAY),
  }));
  const returning = [1, 2, 3].map((n) => ({
    id: `return-${n}`,
    title: `Return ${n}`,
    resurface_at: ago((4 - n) * DAY),
  }));
  await page.route(attention, (route) => route.fulfill({ json: dates({ due, returning }) }));
  const requests = await visit(page, []);
  const panel = page.getByRole("region", { name: "Dates" });
  await expect(panel.getByText("Due in the next 24 hours or overdue")).toBeVisible();
  await expect(panel.getByText("You asked to see this again.")).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(4);
  await expect(panel.getByRole("link", { name: /Deadline 1/ })).toContainText("overdue");
  await expect(panel.getByRole("link", { name: "Return 2", exact: true })).toHaveAttribute(
    "href",
    "/items/return-2",
  );
  await expect(panel.getByText(/Deadline 3|Return 3/)).toHaveCount(0);
  await panel.getByRole("button", { name: "Show all" }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(6);
  await expect(panel).toContainText("Open items across Now and Backlog.");
  await panel.getByRole("button", { name: "Show less" }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(4);
  expect(requests).toEqual([]);
});

test("Focus keeps dates compact and still exposes requested returns when nothing is due", async ({
  page,
}) => {
  const work = pick("Current work", { started_at: ago(60_000), stale: false });
  await page.route(attention, (route) =>
    route.fulfill({
      json: dates({
        returning: [{ id: "back", title: "Choose a sample", resurface_at: ago(DAY) }],
      }),
    }),
  );
  const requests = await visit(page, [work], work);
  await expect(page.getByRole("heading", { name: "Doing" })).toBeVisible();
  await expect(page.getByText(noDue)).toBeVisible();
  await expect(page.getByText(/You asked to see this again/)).toBeVisible();
  const link = page.getByRole("link", { name: "Choose a sample", exact: true });
  await expect(link).toHaveCount(0);
  await page.getByRole("button", { name: "Show dates" }).click();
  await expect(link).toBeVisible();
  expect(requests).toEqual([]);
});

test("loading, failure and stale responses never promise an empty window", async ({ page }) => {
  let calls = 0;
  await page.route(attention, async (route) => {
    calls++;
    if (calls === 1) {
      await expect(page.getByText("Checking dates…")).toBeVisible();
      await expect(page.getByText(noDue)).toHaveCount(0);
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({ json: calls === 2 ? dates({ as_of: ago(DAY) }) : dates() });
  });
  await visit(page, []);
  const failed = page.getByText(/Couldn’t check dates/);
  await expect(failed).toBeVisible();
  const retry = failed.getByRole("button", { name: "Retry" });
  await retry.click();
  await expect.poll(() => calls).toBe(2);
  await expect(failed).toBeVisible();
  await expect(page.getByText(noDue)).toHaveCount(0);
  await retry.click();
  await expect(page.getByText(noDue)).toBeVisible();
});

test("a failed refresh or going offline withdraws a previous all-clear", async ({
  page,
  context,
}) => {
  await page.clock.install();
  let elapsed = 0;
  let fail = false;
  await page.route(attention, (route) =>
    fail
      ? route.abort()
      : route.fulfill({ json: dates({ as_of: new Date(Date.now() + elapsed).toISOString() }) }),
  );
  await visit(page, []);
  await expect(page.getByText(noDue)).toBeVisible();
  fail = true;
  elapsed = 30_000;
  await page.clock.fastForward(elapsed);
  await expect(page.getByText(/Couldn’t check dates/)).toBeVisible();
  await expect(page.getByText(noDue)).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText(noDue)).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText(/Couldn’t check dates/)).toBeVisible();
  await expect(page.getByText(noDue)).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.getByText(noDue)).toBeVisible();
});
