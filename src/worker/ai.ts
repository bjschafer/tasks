import {
  SIZES,
  type DraftedItem,
  type DraftItemsBody,
  type DraftItemsResponse,
  type DraftPurpose,
  type Size,
} from "../shared/api";
import { type AppContext, parseJsonBody } from "./db";
import { ApiError, badRequest } from "./errors";
import type { SituationInput } from "./situation";

/** Drafts follow-ups and splits. */
export const AI_MODEL = "@cf/openai/gpt-oss-120b";
/** Compared on real items, this gave the most sensible first steps, and none
 * for things that need none. */
const SUGGESTION_MODEL = "@cf/thinkingmachines/inkling-2-small";
/** Matching a situation only needs decisions, not text. */
const SITUATION_MODEL = "@cf/cloudflare/clef-2";

const PURPOSES: readonly DraftPurpose[] = ["look_followups", "split"];

const SIZE_LINE = `a size: "15m" (about 15 minutes), "1h" (about an hour), "half_day", or "multi_day"`;

const STYLE_LINE = `Titles are plain and specific. Use ASCII hyphens only, never em dashes or special hyphens. Only propose a size when the text supports a confident guess, otherwise use null. Never invent work the text does not imply.`;

const LOOK_FOLLOWUPS_PROMPT = `You help run a personal task list. Items have a short imperative title (at most 80 characters), an optional note, and ${SIZE_LINE}.

The user just spent a look (about 15 minutes) checking into something. Given what they found, propose the concrete next actions. A look usually yields zero to three follow-ups; if nothing needs doing, return an empty list. Propose only the next step for each problem found, not contingency tasks for what to do if that step fails, and do not split one job into planning and doing. ${STYLE_LINE}`;

const SPLIT_PROMPT = `You help run a personal task list. Items have a short imperative title (at most 80 characters), an optional note, and ${SIZE_LINE}.

Here is an existing task that will remain active. Identify separate, additional work that should be split off into its own actionable tasks. Do not repeat or restate the original task. Keep each new task self-contained, drop chatter, and keep any URLs in the note of the task they belong to. ${STYLE_LINE}`;

const DRAFTED_ITEM_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    title: { type: "string" },
    note: { type: "string" },
    size: { type: ["string", "null"], enum: [...SIZES, null] },
  },
  required: ["title", "note", "size"],
  additionalProperties: false,
};

const DRAFT_ITEMS_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    items: { type: "array", items: DRAFTED_ITEM_SCHEMA },
  },
  required: ["items"],
  additionalProperties: false,
};

interface ModelInput {
  instructions: string;
  input: string;
  reasoning: { effort: "low" };
  max_output_tokens: number;
  text: {
    format: {
      type: "json_schema";
      name: string;
      schema: Record<string, unknown>;
      strict: boolean;
    };
  };
}

export type SuggestionInput = {
  messages: { role: "system" | "user"; content: string }[];
  reasoning_effort: "low";
  max_completion_tokens: number;
  response_format: {
    type: "json_schema";
    json_schema: { name: string; strict: boolean; schema: Record<string, unknown> };
  };
};

type AnyInput = ModelInput | SituationInput | SuggestionInput;

/** Indirection so tests can stub the model in-isolate (see test/helpers.ts's
 * fetch mock for the same trick): tests import setModelRunner from here. */
export type ModelRunner = (env: Env, input: AnyInput) => Promise<unknown>;

const defaultRunner: ModelRunner = (env, input) => {
  if ("questions" in input) return env.AI.run(SITUATION_MODEL, input);
  if ("messages" in input) return env.AI.run(SUGGESTION_MODEL, input);
  return env.AI.run(AI_MODEL, input);
};

let runner: ModelRunner = defaultRunner;

export function setModelRunner(fn: ModelRunner | null): void {
  runner = fn ?? defaultRunner;
}

export async function runModel(env: Env, input: AnyInput): Promise<unknown> {
  try {
    return await runner(env, input);
  } catch {
    // Provider errors can include the submitted text.
    throw new ApiError(502, "ai_failed", "model call failed");
  }
}

export function validateAvoid(avoid: unknown) {
  if (
    avoid !== undefined &&
    (!Array.isArray(avoid) ||
      avoid.length > 20 ||
      avoid.some((text) => typeof text !== "string" || text.length > 300))
  )
    throw badRequest("avoid must be a list of earlier suggestions");
}

/** The caller validates the fields; a strict schema can still yield a truncated answer. */
export async function suggest(
  env: Env,
  options: {
    name: string;
    prompt: string;
    data: object;
    properties: Record<string, unknown>;
    tokens?: number;
  },
): Promise<Record<string, unknown>> {
  const { name, prompt, data, properties } = options;
  const raw = await runModel(env, {
    messages: [
      { role: "system", content: prompt },
      { role: "user", content: JSON.stringify(data) },
    ],
    reasoning_effort: "low",
    // The model's reasoning also counts toward the limit.
    max_completion_tokens: options.tokens ?? 1500,
    response_format: {
      type: "json_schema",
      json_schema: {
        name,
        strict: true,
        schema: {
          type: "object",
          properties,
          required: Object.keys(properties),
          additionalProperties: false,
        },
      },
    },
  });
  const content = (raw as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]
    ?.message?.content;
  if (typeof content === "string") {
    try {
      const answer = JSON.parse(content);
      if (answer && typeof answer === "object" && !Array.isArray(answer)) return answer;
    } catch {
      // Don't expose submitted text in the error.
    }
  }
  throw new ApiError(502, "ai_failed", "model returned no usable answer");
}

function extractText(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.output_text === "string") return obj.output_text;

  if (Array.isArray(obj.output)) {
    for (const entry of obj.output) {
      if (!entry || typeof entry !== "object") continue;
      if ((entry as Record<string, unknown>).type !== "message") continue;
      const content = (entry as Record<string, unknown>).content;
      if (!Array.isArray(content)) continue;
      for (const part of content) {
        if (
          part &&
          typeof part === "object" &&
          (part as Record<string, unknown>).type === "output_text" &&
          typeof (part as Record<string, unknown>).text === "string"
        ) {
          return (part as Record<string, unknown>).text as string;
        }
      }
    }
  }

  return null;
}

// The model likes typographic dashes; house style is ASCII only.
export function plainDashes(s: string): string {
  return s.replace(/[\u2010\u2011\u2012]/g, "-").replace(/\s*[\u2013\u2014]\s*/g, ", ");
}

function stripFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenced ? (fenced[1] ?? trimmed) : trimmed;
}

/** Pure: turns whatever the model handed back into validated DraftedItems.
 * Throws ai_failed if it cannot get a usable array out of `raw`. */
export function parseDraft(raw: unknown): DraftedItem[] {
  let parsed: unknown;

  if (raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).items)) {
    // Already the parsed { items: [...] } shape (e.g. a test stub).
    parsed = raw;
  } else {
    const text = extractText(raw);
    if (!text) {
      console.error("ai draft-items: no text in model output", raw);
      throw new ApiError(502, "ai_failed", "model returned no usable output");
    }
    try {
      parsed = JSON.parse(stripFence(text));
    } catch (err) {
      console.error("ai draft-items: model output was not valid JSON", err);
      throw new ApiError(502, "ai_failed", "model returned malformed JSON");
    }
  }

  const items =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).items : undefined;
  if (!Array.isArray(items)) {
    console.error("ai draft-items: parsed output has no items array", parsed);
    throw new ApiError(502, "ai_failed", "model output had no items array");
  }

  const seen = new Set<string>();
  const out: DraftedItem[] = [];
  for (const entryRaw of items) {
    if (out.length >= 20) break;
    if (!entryRaw || typeof entryRaw !== "object") continue;
    const entry = entryRaw as Record<string, unknown>;

    const title =
      typeof entry.title === "string" ? plainDashes(entry.title).trim().slice(0, 120) : "";
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const note = typeof entry.note === "string" ? plainDashes(entry.note).slice(0, 2000) : "";
    const size =
      typeof entry.size === "string" && (SIZES as readonly string[]).includes(entry.size)
        ? (entry.size as Size)
        : null;

    out.push({ title, note, size });
  }

  return out;
}

export async function draftItems(c: AppContext): Promise<Response> {
  const env = c.env;
  const body = await parseJsonBody<DraftItemsBody>(c);

  if (!PURPOSES.includes(body.purpose)) throw badRequest("invalid purpose");
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 4000) throw badRequest("text must be 1-4000 characters");

  const contextLines: string[] = [];
  if (body.context?.title) contextLines.push(`Title: ${body.context.title}`);
  if (body.context?.note) contextLines.push(`Note: ${body.context.note}`);
  const input = contextLines.length ? `${contextLines.join("\n")}\n\n${text}` : text;

  const instructions = body.purpose === "look_followups" ? LOOK_FOLLOWUPS_PROMPT : SPLIT_PROMPT;

  const raw = await runModel(env, {
    instructions,
    input,
    reasoning: { effort: "low" },
    max_output_tokens: 1536,
    text: {
      format: {
        type: "json_schema",
        name: "drafted_items",
        schema: DRAFT_ITEMS_SCHEMA,
        strict: true,
      },
    },
  });

  const items = parseDraft(raw);
  const response: DraftItemsResponse = { items, model: AI_MODEL };
  return c.json(response);
}
