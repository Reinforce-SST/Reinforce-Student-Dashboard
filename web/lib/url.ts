/**
 * Shared URL sanitization helpers to prevent javascript:/data:/blob: URI
 * injection and React 19 fatal render crashes on user-supplied links.
 */

export function safeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Like safeUrl(), but also allows safe app-relative paths starting with a
 * single "/" (never "//protocol-relative").
 */
export function safeHref(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  return safeUrl(trimmed);
}
