// Select the default period for admin views and the jury fallback.
// Preference order:
//   1. Most recent Published/Live (is_locked AND NOT closed)
//   2. Most recent Closed
//   3. First Draft
//   4. First in list
// Tiebreaker for open or closed periods: activated_at DESC, then created_at DESC.
export function pickDefaultPeriod(periods = []) {
  if (!Array.isArray(periods) || periods.length === 0) return null;
  const byRecency = (arr) =>
    [...arr].sort((a, b) => {
      const aActivated = Date.parse(a?.activated_at || 0) || 0;
      const bActivated = Date.parse(b?.activated_at || 0) || 0;
      if (aActivated !== bActivated) return bActivated - aActivated;
      const aCreated = Date.parse(a?.created_at || 0) || 0;
      const bCreated = Date.parse(b?.created_at || 0) || 0;
      return bCreated - aCreated;
    });
  const active = byRecency(periods.filter((p) => p?.is_locked && !p?.closed_at));
  const closed = byRecency(periods.filter((p) => !!p?.closed_at));
  const draft  = periods.filter((p) => !p?.is_locked && !p?.closed_at);
  return active[0] || closed[0] || draft[0] || periods[0] || null;
}
