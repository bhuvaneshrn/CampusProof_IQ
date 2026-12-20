/** Today (or today plus N days) as YYYY-MM-DD in the viewer's local time. Used for form defaults so nothing is pre-filled with a stale date. */
export function todayISO(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Academic year (June to May) containing the date, in the backend's format, e.g. "2026-27". */
export function academicYearOf(now = new Date()): string {
  const start = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

/** The current and the previous academic year, newest first. */
export function academicYearOptions(now = new Date()): string[] {
  const start = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return [start, start - 1].map((y) => `${y}-${String(y + 1).slice(-2)}`);
}
