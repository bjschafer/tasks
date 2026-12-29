import { afterEach, expect, it } from "vitest";
import type { Item, SituationResponse } from "../src/shared/api";
import { setModelRunner } from "../src/worker/ai";
import { api, as, OWNER, serviceHeaders } from "./helpers";

const path = "/ai/match-situation";
const situation = "Cat on my lap, laptop, 45 minutes and not much energy";
const headers = await as(OWNER);
const match = () => api("POST", path, { situation }, headers);

async function create(title: string, fields: Partial<Item> = {}) {
  const res = await api("POST", "/items", { title, ...fields }, headers);
  return (await res.json()) as Item;
}

afterEach(() => setModelRunner(null));

it("rejects capture-only tokens", async () => {
  expect((await api("POST", path, { situation }, await serviceHeaders())).status).toBe(403);
});

it.each([null, 42, "  ", "x".repeat(501)])("rejects invalid situation %#", async (value) => {
  expect((await api("POST", path, { situation: value }, headers)).status).toBe(400);
});

it("skips inference on an empty backlog", async () => {
  setModelRunner(async () => {
    throw new Error("unexpected call");
  });
  expect(await (await match()).json()).toEqual({ ids: [] });
});

it("only offers matching available backlog items, leaving history untouched", async () => {
  const film = await create("Watch a short film", { note: "On the laptop" });
  const task = await create("Reply to email", { size: "15m" });
  await create("Move a cabinet");
  await create("Maybe go outside");
  const other = await create("Already picked", { size: "1h" });
  await api("POST", `/items/${other.id}/promote`, {}, headers);
  const later = await create("Put away until spring", { size: "15m" });
  const schedule = { date: "2099-04-09", time_zone: "America/Chicago" };
  await api("POST", `/items/${later.id}/resurface`, schedule, headers);
  const history = async () => (await api("GET", "/events", undefined, headers)).json();
  const before = await history();
  const evaluated: string[] = [];
  setModelRunner(async (_, input) => {
    if (!("questions" in input)) throw new Error("Expected decisions");
    const answers: Record<string, unknown> = { invented: { type: "noul", noul: 1 } };
    for (const [key, { instructions }] of Object.entries(input.questions)) {
      const { title, size, note } = instructions;
      evaluated.push(title);
      const fits = input.state.situation === situation && (size === "15m" || note === film.note);
      answers[key] = { type: "noul", noul: fits ? 0.9 : title.startsWith("Maybe") ? 0.5 : 0.01 };
    }
    return { answers };
  });
  const { ids } = (await (await match()).json()) as SituationResponse;
  expect(evaluated.sort()).toEqual(["Maybe go outside", "Move a cabinet", task.title, film.title]);
  expect(ids.sort()).toEqual([film.id, task.id].sort());
  expect(await history()).toEqual(before);
});

it("matches beyond a single batch without leaking decisions between batches", async () => {
  // Provision the owner before concurrent creates.
  await api("GET", "/me", undefined, headers);
  const books = await Promise.all(Array.from({ length: 66 }, (_, i) => create(`Book ${i}`)));
  const expected = books.filter((_, i) => i % 3 === 0).map((item) => item.id);
  setModelRunner(async (_, input) => {
    if (!("questions" in input) || Object.keys(input.questions).length > 64)
      throw new Error("invalid batch");
    const answers = Object.fromEntries(
      Object.entries(input.questions).map(([id, q]) => [
        id,
        {
          type: "noul",
          noul: Number(q.instructions.title.slice(5)) % 3 === 0 ? 1 : 0,
        },
      ]),
    );
    return { answers };
  });
  const { ids } = (await (await match()).json()) as SituationResponse;
  expect(ids.sort()).toEqual(expected.sort());
});

it("allows no matches", async () => {
  await create("Mow the lawn");
  setModelRunner(async () => ({ answers: { item0: { type: "noul", noul: 0 } } }));
  expect(await (await match()).json()).toEqual({ ids: [] });
});

it.each([undefined, "yes", 1.1, -1])("rejects a missing or invalid decision %#", async (noul) => {
  await create("Mow the lawn");
  setModelRunner(async () => ({
    answers: noul === undefined ? {} : { item0: { type: "noul", noul } },
  }));
  expect((await match()).status).toBe(502);
});

it("reports inference failures rather than an empty list", async () => {
  await create("Mow the lawn");
  setModelRunner(async () => {
    throw new Error("unavailable");
  });
  expect(await (await match()).json()).toMatchObject({ error: "ai_failed" });
});

it("intersects appeal with feasibility rather than letting one override the other", async () => {
  const both = await create("Write a song");
  await create("Build a bench");
  await create("Read a book");
  setModelRunner(async (_, input) => {
    if (!("questions" in input)) throw new Error("expected decisions");
    const unavailable = input.state.situation === situation ? "Build a bench" : "Read a book";
    return {
      answers: Object.fromEntries(
        Object.entries(input.questions).map(([key, q]) => [
          key,
          { type: "noul", noul: Number(q.instructions.title !== unavailable) },
        ]),
      ),
    };
  });
  const res = await api("POST", path, { situation, taste: "make" }, headers);
  expect(await res.json()).toEqual({ ids: [both.id] });
});

it("contrasts against the actual hand, never sending or returning a put-away reference", async () => {
  const passed = await create("Play bass");
  const other = await create("Mop");
  const later = await create("Out of season");
  await api(
    "POST",
    `/items/${later.id}/resurface`,
    { date: "2099-04-09", time_zone: "UTC" },
    headers,
  );
  let context = "";
  setModelRunner(async (_, input) => {
    if (!("questions" in input)) throw new Error("expected decisions");
    context = input.state.situation;
    return { answers: { item0: { type: "noul", noul: 1 } } };
  });
  const res = await api(
    "POST",
    path,
    { situation: "", steer: "different", from: [passed.id, later.id] },
    headers,
  );
  expect(await res.json()).toEqual({ ids: [other.id] });
  expect(context).toContain(passed.title);
  expect(context).not.toContain(later.title);
});

it.each([
  { taste: "constructor" },
  { steer: "different" },
  { steer: "easier", from: [] },
  { steer: "fun", taste: "make", from: ["a"] },
  { from: ["a"] },
  { steer: "bogus", from: ["a"] },
])("rejects malformed preference or steering %#", async (criteria) => {
  expect((await api("POST", path, { situation, ...criteria }, headers)).status).toBe(400);
});
