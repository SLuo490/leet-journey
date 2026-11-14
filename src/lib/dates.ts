/**
 * Pure ISO-date arithmetic. All "time" in the app is a calendar date
 * (YYYY-MM-DD); day-level granularity is all the review ladder needs.
 */

export function todayISO(now = new Date()): string {
  return toISODate(now);
}

export function toISODate(d: Date): string {
  // Local calendar date, not UTC — a review due "today" means the user's today.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Parse a YYYY-MM-DD string as a local-midnight Date. */
export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** `iso + n` days (n may be negative). */
export function addDays(iso: string, n: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const ms = parseISODate(to).getTime() - parseISODate(from).getTime();
  return Math.round(ms / 86_400_000);
}

/** "Nov 2026" — month + year for display. Returns the raw input if unparseable. */
export function formatMonthYear(iso: string): string {
  const date = parseISODate(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString("en", { month: "short", year: "numeric" });
}
