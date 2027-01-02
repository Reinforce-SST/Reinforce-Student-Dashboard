/**
 * Extract 1–2 uppercase avatar initials from a display name or email.
 */

export function getInitials(name?: string | null, fallback: string = "?"): string {
  const cleaned = (name || "").trim();
  if (!cleaned) return fallback;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase() || fallback;
}
