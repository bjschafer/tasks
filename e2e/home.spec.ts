import type { Locator, Page, Route } from "@playwright/test";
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
    if (url.pathname.startsWith("/api/") && req.method() !== "GET") {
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
  await expect(page.getByRole("navigation").getByRole("link")).toHaveCount(5);
  return unexpected;
}

const due = new Date(Date.now() + 3 * DAY).toISOString();

test("an empty Now says Nothing picked and prompts for nothing", async ({ page }) => {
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
    pick(`Option ${i}`, { state: "backlog", note: `Note ${i}` }),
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
  const matches = ["Read a story", "Email Sam", "Play chess", "Buy tickets"].map((title) =>
    pick(title, { state: "backlog" }),
  );
  const items = [...matches, pick("Mow the lawn", { state: "backlog" })];
  await page.route("**/api/v1/items?view=backlog*", (route) => route.fulfill({ json: { items } }));
  const sent: string[] = [];
  await page.route("**/api/v1/ai/match-situation", (route) => {
    sent.push(route.request().postDataJSON().situation);
    return route.fulfill({ json: { ids: matches.map((item) => item.id) } });
  });
  const requests = await visit(page, []);
  const open = page.getByRole("link", { name: "Pick", exact: true });
  await open.click();
  const field = page.getByRole("textbox", { name: "What’s your situation?" });
  await expect(field).toHaveValue("");
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Cat on my lap" }).click();
  await expect(page.getByText("Things that fit “Cat on my lap”.")).toBeVisible();
  await expect(field).toHaveValue("Cat on my lap");
  await expect(page.getByRole("img", { name: "Salem and Arya" })).toBeVisible();
  await field.fill("Cat on my lap, phone only");
  await field.press("Enter");
  await expect(page.getByText("Things that fit “Cat on my lap, phone only”.")).toBeVisible();
  expect(sent).toEqual(["Cat on my lap", "Cat on my lap, phone only"]);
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
  await expect(field).toHaveValue("");
  await expect(page.getByText(/Things that fit/)).toHaveCount(0);
  expect(requests).toEqual(Array(2).fill("POST /api/v1/ai/match-situation"));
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
  await field.fill("Salem is asleep on me");
  await expect(page.getByRole("img", { name: "Salem and Arya" })).toBeVisible();
  await expect(page.getByText(/Arya is asleep/)).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(field).toHaveValue("");
  await expect(page.getByText(item.title)).toBeVisible();
  await expect(page.getByRole("img", { name: "Salem and Arya" })).toHaveCount(0);
});

// Pick against a stubbed model: every request body lands in `sent`.
async function matcher(
  page: Page,
  titles: string[],
  answer: (route: Route, ids: string[]) => Promise<unknown> = (route, ids) =>
    route.fulfill({ json: { ids } }),
) {
  const items = titles.map((title) => pick(title, { state: "backlog" }));
  await page.route("**/api/v1/items?view=backlog*", (route) => route.fulfill({ json: { items } }));
  const sent: unknown[] = [];
  await page.route("**/api/v1/ai/match-situation", (route) => {
    sent.push(route.request().postDataJSON());
    return answer(
      route,
      items.map((item) => item.id),
    );
  });
  const requests = await visit(page, []);
  await page.getByRole("link", { name: "Pick", exact: true }).click();
  await expect(page.locator(".pick-title").first()).toBeVisible();
  return { sent, requests };
}

const options = (count: number) => Array.from({ length: count }, (_, i) => `Option ${i}`);

test("a taste combines with a situation and each can be taken back", async ({ page }) => {
  const { sent } = await matcher(page, options(5));
  const chip = (name: string) => page.getByRole("button", { name, exact: true });
  const field = page.getByRole("textbox", { name: "What’s your situation?" });
  expect(sent).toEqual([]);

  await chip("Tinker").click();
  await expect(page.getByText("Going for: Tinker.")).toBeVisible();
  await expect(chip("Tinker")).toHaveAttribute("aria-pressed", "true");
  await chip("Cat on my lap").click();
  await expect(page.getByText("Things that fit “Cat on my lap”. Going for: Tinker.")).toBeVisible();
  await expect(page.getByRole("img", { name: "Salem and Arya" })).toBeVisible();
  await chip("A challenge").click();
  await expect(page.getByText("Going for: A challenge.")).toBeVisible();
  await expect(chip("Tinker")).toHaveAttribute("aria-pressed", "false");
  await chip("A challenge").click();
  await expect(page.getByText(/Going for/)).toHaveCount(0);
  await expect(page.getByText("Things that fit “Cat on my lap”.")).toBeVisible();
  await chip("Tinker").click();
  await expect(page.getByText(/Going for: Tinker/)).toBeVisible();
  await chip("Cat on my lap").click();
  await expect(page.getByText(/Things that fit/)).toHaveCount(0);
  await expect(field).toHaveValue("");
  await chip("Tinker").click();
  await expect(page.getByText(/Or just take a random draw/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Show me others" })).toBeVisible();

  await field.fill("Too tired to stand");
  await chip("Something easy").click();
  await expect(
    page.getByText("Things that fit “Too tired to stand”. Going for: Something easy."),
  ).toBeVisible();
  await chip("Clear").click();
  await expect(field).toHaveValue("");
  await expect(chip("Something easy")).toHaveAttribute("aria-pressed", "false");

  expect(sent).toEqual([
    { situation: "", taste: "tinker" },
    { situation: "Cat on my lap", taste: "tinker" },
    { situation: "Cat on my lap", taste: "challenge" },
    { situation: "Cat on my lap" },
    { situation: "Cat on my lap", taste: "tinker" },
    { situation: "", taste: "tinker" },
    { situation: "Too tired to stand", taste: "easy" },
  ]);
});

test("the latest tap wins over a slower check", async ({ page }) => {
  const held: (() => Promise<unknown>)[] = [];
  await matcher(page, options(4), (route, ids) => {
    if (held.length) return route.fulfill({ json: { ids } });
    // The page has given up on this one by the time it is answered.
    held.push(() => route.fulfill({ json: { ids: [] } }).catch(() => {}));
    return Promise.resolve();
  });
  await page.getByRole("button", { name: "Cat on my lap" }).click();
  await expect(page.getByRole("button", { name: "Checking…" })).toBeDisabled();
  await page.getByRole("button", { name: "Desk" }).click();
  const caption = page.getByText("Things that fit “At my desk with my computer”.");
  await expect(caption).toBeVisible();
  await held[0]!();
  await expect(caption).toBeVisible();
  await expect(page.locator(".pick-title")).toHaveCount(3);
});

test("steering keeps the situation and moves past the picks on screen", async ({ page }) => {
  let mode: "all" | "same" | "fail" = "all";
  let onScreen: string[] = [];
  const { sent, requests } = await matcher(page, options(6), (route, ids) => {
    if (mode === "fail") return route.fulfill({ status: 502 });
    return route.fulfill({
      json: { ids: mode === "same" ? onScreen.map((t) => t.replace(" ", "-")) : ids },
    });
  });
  const titles = page.locator(".pick-title");
  const steer = (name: string) => page.getByRole("button", { name, exact: true });
  const idsOf = (list: string[]) => list.map((t) => t.replace(" ", "-")).sort();
  const lastSent = () => sent.at(-1) as { from: string[] };

  const first = await titles.allTextContents();
  await steer("Totally different").click();
  await expect(page.getByText("Going for: Totally different.")).toBeVisible();
  await expect(titles).toHaveCount(3);
  const second = await titles.allTextContents();
  expect([...first, ...second].sort()).toEqual(options(6));
  expect(lastSent()).toMatchObject({ situation: "", steer: "different" });
  expect([...lastSent().from].sort()).toEqual(idsOf(first));

  await page.getByRole("button", { name: "15 minutes" }).click();
  await expect(page.getByText("Things that fit “I have about 15 minutes”.")).toBeVisible();
  await page.getByRole("button", { name: "Tinker" }).click();
  await expect(page.getByText(/Going for: Tinker/)).toBeVisible();
  const tinker = await titles.allTextContents();
  await steer("Less effort").click();
  const easier = page.getByText(
    "Things that fit “I have about 15 minutes”. Going for: Less effort.",
  );
  await expect(easier).toBeVisible();
  await expect(page.getByRole("button", { name: "Tinker" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect((await titles.allTextContents()).filter((title) => tinker.includes(title))).toEqual([]);
  expect(lastSent()).toEqual({
    situation: "I have about 15 minutes",
    steer: "easier",
    from: expect.any(Array),
  });
  expect([...lastSent().from].sort()).toEqual(idsOf(tinker));

  onScreen = await titles.allTextContents();
  mode = "same";
  await steer("More fun").click();
  await expect(page.getByText("Nothing else fits that. Keeping these picks.")).toBeVisible();
  await expect(titles).toHaveText(onScreen);
  await expect(easier).toBeVisible();

  mode = "fail";
  await steer("More fun").click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t find others");
  await expect(titles).toHaveText(onScreen);
  mode = "all";
  await steer("More fun").click();
  await expect(page.getByText(/Going for: More fun/)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.getByRole("button", { name: "Never mind" }).click();
  await page.getByRole("link", { name: "Pick", exact: true }).click();
  await expect(page.getByText(/Or just take a random draw/)).toBeVisible();
  expect(new Set(requests)).toEqual(new Set(["POST /api/v1/ai/match-situation"]));
});

test("a failed taste check can be retried as it was asked", async ({ page }) => {
  let attempts = 0;
  const { sent } = await matcher(page, options(2), (route, ids) =>
    ++attempts === 1 ? route.fulfill({ status: 502 }) : route.fulfill({ json: { ids } }),
  );
  await page.getByRole("button", { name: "Make something" }).click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t check");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Going for: Make something.")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(sent).toEqual(Array(2).fill({ situation: "", taste: "make" }));
});

test("Surprise me draws one unseen pick and commits to nothing", async ({ page }) => {
  const { sent, requests } = await matcher(page, options(5));
  const titles = page.locator(".pick-title");
  const surprise = page.getByRole("button", { name: "Surprise me" });
  const first = await titles.allTextContents();
  await surprise.click();
  await expect(titles).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Do this now" })).toBeVisible();
  const one = await titles.innerText();
  await surprise.click();
  await expect(titles).not.toHaveText([one]);
  const two = await titles.innerText();
  expect([...first, one, two].sort()).toEqual(options(5));
  await page.getByRole("button", { name: "Shuffle again" }).click();
  await expect(titles).toHaveCount(3);
  expect(sent).toEqual([]);
  expect(requests).toEqual([]);
});

test("Pick leaves out what is put away, and offers the rest whatever its size", async ({
  page,
}) => {
  const museum = pick("Visit the museum", { state: "backlog", size: null });
  const books = pick("Return books", { state: "backlog", due_at: due });
  const later = pick("Fix the hose pipe", {
    state: "backlog",
    resurface: { date: "2099-04-09", time_zone: "UTC", resurface_at: "2099-04-09T00:00:00.000Z" },
  });
  await page.route("**/api/v1/items?view=backlog*", (route) =>
    route.fulfill({ json: { items: [museum, books, later] } }),
  );
  const requests = await visit(page, []);
  await page.getByRole("link", { name: "Backlog" }).click();
  await expect(page.locator(".item-card", { hasText: later.title })).toContainText(/Back .*2099/);
  await page.getByRole("link", { name: "Help me pick something" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Return books/ })).toContainText("Due");
  await expect(page.getByText(/Show me others|Shuffle again/)).toHaveCount(0);
  await page.getByRole("button", { name: /Visit the museum/ }).click();
  await expect(page.getByRole("button", { name: "Do this now" })).toBeVisible();
  await page.getByRole("button", { name: "Never mind" }).click();
  expect(requests).toEqual([]);
});

test("a suggested first step comes along from Pick and can be swapped or hidden", async ({
  page,
}) => {
  const filament = pick("Organize filament", { state: "backlog" });
  const other = pick("Plan the shop");
  const now = [other];
  await page.route("**/api/v1/items?view=backlog*", (route) =>
    route.fulfill({ json: { items: [filament] } }),
  );
  const asked: unknown[] = [];
  const answers = [
    "fails",
    null,
    "fails",
    "Pick up one spool.",
    "Gather the spools.",
    "Count the spools.",
  ];
  await page.route("**/api/v1/ai/first-step", (route) => {
    const step = answers[asked.length];
    asked.push(route.request().postDataJSON());
    return step === "fails"
      ? route.fulfill({ status: 502, json: { error: "ai_failed", message: "nope" } })
      : route.fulfill({ json: { step } });
  });
  await page.route("**/api/v1/items/*/promote", (route) => {
    now.push({ ...filament, state: "now" });
    return route.fulfill({ json: { item: now[1] } });
  });
  await page.route("**/api/v1/items/*/start", (route) => route.fulfill({ json: now[1] }));
  await visit(page, now);
  const prefs: Record<string, unknown> = {};
  const steps: Record<string, string | null> = { [other.id]: "Sketch the room." };
  await page.route("**/api/v1/me", (route) => {
    if (route.request().method() === "PATCH") {
      const { first_steps, ...rest } = route.request().postDataJSON().prefs;
      Object.assign(prefs, rest);
      Object.assign(steps, first_steps);
    }
    const json: Me = {
      email,
      now_cap: 3,
      now_count: now.length,
      prefs: { ...prefs, first_steps: steps },
    };
    return route.fulfill({ json });
  });

  await page.getByRole("link", { name: "Pick", exact: true }).click();
  await page.getByRole("button", { name: /Organize filament/ }).click();
  await page.getByRole("button", { name: "Where would I start?" }).click();
  await expect(page.getByText("Couldn’t get a suggestion.")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Just begin.")).toBeVisible();
  await page.getByRole("button", { name: "Suggest something anyway" }).click();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Pick up one spool.")).toBeVisible();
  await page.getByRole("button", { name: "Try another" }).click();
  await expect(page.getByText("Gather the spools.")).toBeVisible();
  await expect(page.getByText("Pick up one spool.")).toHaveCount(0);
  await page.getByRole("button", { name: "Do this now" }).click();

  const doing = page.locator(".item-card.focus");
  await expect(doing).toContainText("Gather the spools.");
  await page.reload();
  await expect(doing).toContainText("Gather the spools.");
  await doing.getByRole("button", { name: "Try another" }).click();
  await expect(doing).toContainText("Count the spools.");
  await doing.getByRole("button", { name: "Hide" }).click();
  await expect(doing.getByRole("button", { name: "Where would I start?" })).toBeVisible();
  await page.getByRole("button", { name: /Show other Now items/ }).click();
  await expect(page.getByText("Sketch the room.")).toBeVisible();

  const item_id = filament.id;
  expect(asked).toEqual([
    { item_id },
    { item_id },
    { item_id, avoid: [] },
    { item_id, avoid: [] },
    { item_id, avoid: ["Pick up one spool."] },
    { item_id, avoid: ["Gather the spools."] },
  ]);
});

test("opening the app with a pin whose item is gone changes no settings", async ({ page }) => {
  const requests = await visit(page, [pick("Still here")], pick("Finished elsewhere"));
  await expect(page.getByRole("heading", { name: "I chose to work on" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Doing" })).toHaveCount(0);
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

test("an old half-day pick shows its size and deadline on Now, not its age", async ({ page }) => {
  const task = pick("Replace shelf", { size: "half_day", due_at: due });
  const requests = await visit(page, [task]);
  await expect(page.getByRole("heading", { name: "I chose to work on", level: 2 })).toBeVisible();
  const card = page.locator(".item-card");
  await expect(card.getByText("Half day", { exact: true })).toBeVisible();
  await expect(card.locator(".badge-due")).toHaveText(/^Due \S+/);
  await expect(card.getByRole("button", { name: "Work on this" })).toBeVisible();
  await expectNoAgeOrStale(card);
  expect(requests).toEqual([]);
});

test("an old Look keeps its 15-minute rule and Start button, without its age", async ({ page }) => {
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

const attention = "**/api/v1/attention?**";
const noDue = "Nothing due in the next 24 hours or overdue.";

function dates(overrides: Partial<AttentionResponse> = {}): AttentionResponse {
  return { as_of: new Date().toISOString(), due: [], returning: [], ...overrides };
}

test("dates preview two per group and expand without deciding anything", async ({ page }) => {
  const due = [1, 2, 3].map((n) => ({
    id: `due-${n}`,
    title: `Deadline ${n}`,
    due_at: ago((4 - n) * DAY),
  }));
  const returning = [1, 2, 3].map((n) =>
    pick(`Return ${n}`, { id: `return-${n}`, state: "backlog" }),
  );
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
  const work = pick("Current work", { started_at: ago(60_000) });
  await page.route(attention, (route) =>
    route.fulfill({
      json: dates({
        returning: [pick("Choose a sample", { state: "backlog" })],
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

test("a routine refresh leaves the dates alone until there is a new answer", async ({ page }) => {
  await page.clock.install();
  let elapsed = 0;
  const held: Route[] = [];
  await page.route(attention, (route) => void held.push(route));
  const answer = async () => {
    const as_of = new Date(Date.now() + elapsed).toISOString();
    await held.pop()?.fulfill({ json: dates({ as_of }) });
  };
  const pass = async (ms: number) => {
    elapsed += ms;
    await page.clock.fastForward(ms);
    await expect.poll(() => held.length).toBe(1);
  };
  await visit(page, []);
  await expect.poll(() => held.length).toBe(1);
  await answer();
  const panel = page.getByRole("region", { name: "Dates" });
  const checking = panel.getByText("Checking dates…");
  const failed = panel.getByText(/Couldn’t check dates/);
  await expect(panel.getByText(noDue)).toBeVisible();

  await pass(30_000);
  await expect(checking).toHaveCount(0);
  await expect(panel.getByText(noDue)).toBeVisible();
  await expect(panel.getByRole("button", { name: "About dates" })).toBeVisible();
  await held.pop()?.abort();
  await expect(failed).toBeVisible();

  await pass(30_000);
  await expect(checking).toHaveCount(0);
  await expect(failed).toBeVisible();
  await answer();
  await expect(panel.getByText(noDue)).toBeVisible();

  // Waking after a long sleep: the old all-clear no longer counts.
  await pass(10 * 60_000);
  await expect(checking).toBeVisible();
  await expect(panel.getByText(noDue)).toHaveCount(0);
  await answer();
  await expect(panel.getByText(noDue)).toBeVisible();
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
