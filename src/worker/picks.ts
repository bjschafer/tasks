import type { ItemRow } from "./db";
import { badRequest } from "./errors";
import { activeResurfacesForBacklog } from "./resurfacing";

export type Candidate = Pick<ItemRow, "id" | "title" | "note" | "size" | "is_look">;

export function requireHand(ids: unknown): asserts ids is string[] {
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 3 ||
    ids.some((id) => typeof id !== "string" || !id.trim()) ||
    new Set(ids).size !== ids.length
  )
    throw badRequest("expected one to three distinct pick ids");
}

/** Recheck eligibility on every request, even for a hand the client just drew. */
export async function availablePicks(env: Env, ids?: string[]): Promise<Candidate[]> {
  const filter = ids ? ` AND id IN (${ids.map(() => "?").join(",")})` : "";
  const query = env.DB.prepare(
    `SELECT id, substr(title, 1, 200) AS title, substr(note, 1, 500) AS note, size, is_look
     FROM items WHERE state = 'backlog'${filter}`,
  );
  const [{ results }, schedules] = await Promise.all([
    (ids ? query.bind(...ids) : query).all<Candidate>(),
    activeResurfacesForBacklog(env),
  ]);
  const now = Date.now();
  return results.filter((item) => {
    const schedule = schedules.get(item.id);
    return !schedule || Date.parse(schedule.resurface_at) <= now;
  });
}
