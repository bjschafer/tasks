import type { DraftItemsResponse } from "../src/shared/api";
import { AI_MODEL, parseDraft, setModelRunner } from "../src/worker/ai";
import { afterEach, describe, expect, it } from "vitest";
import { api, as, serviceHeaders } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";

afterEach(() => {
  setModelRunner(null);
});

describe("POST /ai/draft-items", () => {
  it("400 on missing text", async () => {
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "look_followups" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "bad_request" });
  });

  it("400 on a bad purpose", async () => {
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "guess", text: "something" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(400);
  });

  it("400 on text over 4000 characters", async () => {
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "split", text: "x".repeat(4001) },
      await as(BRAXTON),
    );
    expect(res.status).toBe(400);
  });

  it("200 with parsed items when the model returns the output_text shape", async () => {
    setModelRunner(async () => ({
      output_text: JSON.stringify({
        items: [
          { title: "buy filters", note: "the 16x20 kind", size: "15m" },
          { title: "call the plumber", note: "", size: "1h" },
        ],
      }),
    }));
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "look_followups", text: "found the furnace filter is clogged" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as DraftItemsResponse;
    expect(body.model).toBe(AI_MODEL);
    expect(body.items).toEqual([
      { title: "buy filters", note: "the 16x20 kind", size: "15m" },
      { title: "call the plumber", note: "", size: "1h" },
    ]);
  });

  it("200 with parsed items when the model returns the output[] walk shape", async () => {
    setModelRunner(async () => ({
      output: [
        { type: "reasoning", summary: [] },
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: JSON.stringify({ items: [{ title: "task" }] }) }],
        },
      ],
    }));
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "split", text: "a big blob of stuff to do" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as DraftItemsResponse;
    expect(body.items).toEqual([{ title: "task", note: "", size: null }]);
  });

  it("sanitises a bad size to null and drops entries with an empty title", async () => {
    setModelRunner(async () => ({
      output_text: JSON.stringify({
        items: [
          { title: "good one", size: "not_a_size" },
          { title: "   ", size: "15m" },
          { title: 42, size: "15m" },
        ],
      }),
    }));
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "split", text: "whatever" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as DraftItemsResponse;
    expect(body.items).toEqual([{ title: "good one", note: "", size: null }]);
  });

  it("502 ai_failed when the model call throws", async () => {
    setModelRunner(async () => {
      throw new Error("boom");
    });
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "split", text: "whatever" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "ai_failed" });
  });

  it("502 ai_failed when the model returns unusable garbage", async () => {
    setModelRunner(async () => ({ output_text: "not json at all" }));
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "split", text: "whatever" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "ai_failed" });
  });

  it("502 ai_failed when the model output has no text at all", async () => {
    setModelRunner(async () => ({}));
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "split", text: "whatever" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "ai_failed" });
  });

  it("service token gets 403 (restricted to POST /items)", async () => {
    const res = await api(
      "POST",
      "/ai/draft-items",
      { purpose: "split", text: "whatever" },
      await serviceHeaders(BRAXTON),
    );
    expect(res.status).toBe(403);
  });
});

describe("parseDraft", () => {
  it("tolerates a fenced ```json block", async () => {
    const raw = { output_text: '```json\n{"items":[{"title":"a task","size":"1h"}]}\n```' };
    expect(parseDraft(raw)).toEqual([{ title: "a task", note: "", size: "1h" }]);
  });

  it("normalises typographic dashes to house style", async () => {
    const raw = {
      items: [{ title: "Replace P\u2011trap washer", note: "stiff \u2014 lubricate", size: null }],
    };
    expect(parseDraft(raw)).toEqual([
      { title: "Replace P-trap washer", note: "stiff, lubricate", size: null },
    ]);
  });

  it("accepts an already-parsed object", async () => {
    const raw = { items: [{ title: "x", note: "y", size: "multi_day" }] };
    expect(parseDraft(raw)).toEqual([{ title: "x", note: "y", size: "multi_day" }]);
  });

  it("dedupes by lowercase title and caps at 20 items", async () => {
    const items = Array.from({ length: 25 }, (_, i) => ({ title: `task ${i % 22}`, size: "15m" }));
    const raw = { items };
    const out = parseDraft(raw);
    expect(out.length).toBeLessThanOrEqual(20);
    const titles = out.map((i) => i.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("throws ai_failed when it cannot get an array out", async () => {
    expect(() => parseDraft({ output_text: "{}" })).toThrow();
    expect(() => parseDraft(null)).toThrow();
  });
});
