import type { PatchMeBody } from "../shared/api";
import { type AppContext, getUserRow, parseJsonBody } from "./db";
import { badRequest, forbidden } from "./errors";

async function nowCount(env: Env, email: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM items WHERE state = 'now' AND assignee = ?",
  )
    .bind(email)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function getMe(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const count = await nowCount(env, user.email);
  return c.json({
    email: user.email,
    name: user.name,
    role: user.role,
    now_cap: user.now_cap,
    prefs: user.prefs,
    now_count: count,
  });
}

export async function patchMe(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await parseJsonBody<PatchMeBody>(c);

  const sets: string[] = [];
  const params: unknown[] = [];

  if (body.now_cap !== undefined) {
    if (user.role === "guest") throw forbidden();
    if (!Number.isInteger(body.now_cap) || body.now_cap < 1 || body.now_cap > 20) {
      throw badRequest("now_cap must be an integer between 1 and 20");
    }
    sets.push("now_cap = ?");
    params.push(body.now_cap);
  }

  if (body.prefs !== undefined) {
    if (typeof body.prefs !== "object" || body.prefs === null || Array.isArray(body.prefs)) {
      throw badRequest("prefs must be a JSON object");
    }
    sets.push("prefs = ?");
    params.push(JSON.stringify(body.prefs));
  }

  if (sets.length > 0) {
    params.push(user.email);
    await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE email = ?`)
      .bind(...params)
      .run();
  }

  const updated = await getUserRow(env, user.email);
  const count = await nowCount(env, user.email);
  return c.json({
    email: updated?.email ?? user.email,
    name: updated?.name ?? user.name,
    role: updated?.role ?? user.role,
    now_cap: updated?.now_cap ?? user.now_cap,
    prefs: updated?.prefs ?? user.prefs,
    now_count: count,
  });
}
