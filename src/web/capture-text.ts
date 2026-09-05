function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

/** First nonblank line is the title; later lines are the note. */
export function splitCaptureText(value: string): { title: string; note: string } | null {
  const lines = normalizeNewlines(value).split("\n");
  const titleIndex = lines.findIndex((line) => line.trim().length > 0);
  if (titleIndex === -1) return null;

  const noteLines = lines.slice(titleIndex + 1);
  while (noteLines[0]?.trim() === "") noteLines.shift();
  while (noteLines.at(-1)?.trim() === "") noteLines.pop();

  return { title: lines[titleIndex]!.trim(), note: noteLines.join("\n") };
}

/**
 * Browsers differ in which Web Share Target fields they populate. Keep every
 * distinct field in order, while avoiding the common text-as-title duplicate.
 */
export function captureTextFromShare(search: string): string | null {
  const params = new URLSearchParams(search);
  if (!params.has("title") && !params.has("text") && !params.has("url")) return null;

  const parts: string[] = [];
  for (const name of ["title", "text", "url"] as const) {
    let value = normalizeNewlines(params.get(name) ?? "").trim();
    if (!value) continue;
    const existingLines = new Set(
      parts.flatMap((part) => part.split("\n").map((line) => line.trim())),
    );
    if (
      existingLines.has(value) ||
      (name === "url" && parts.some((part) => part.includes(value)))
    ) {
      continue;
    }

    // Some share providers put the page title at the start of `text` too.
    // Drop only repeated leading lines, leaving the rest of the shared text.
    const lines = value.split("\n");
    while (lines.length > 0 && (!lines[0]!.trim() || existingLines.has(lines[0]!.trim()))) {
      lines.shift();
    }
    value = lines.join("\n").trim();
    if (value) parts.push(value);
  }
  return parts.length > 0 ? parts.join("\n\n") : null;
}

export function mergeCaptureNotes(first: string, second: string): string | undefined {
  const parts = [first.trim(), second.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}
