// Jury token and demo period selection.

export function buildTokenPeriod(tokenResult) {
  if (!tokenResult?.period_id) return null;
  return {
    id: tokenResult.period_id,
    name: tokenResult.period_name || "",
    is_locked: tokenResult.is_locked ?? false,
    closed_at: tokenResult.closed_at ?? null,
  };
}

// A period is evaluable when it is Published or Live:
// structural content is locked AND it hasn't been closed yet.
export function isEvaluablePeriod(period) {
  return !!period?.is_locked && !period?.closed_at;
}

export function listEvaluablePeriods(periods = []) {
  return (periods || []).filter(isEvaluablePeriod);
}

export function pickDemoPeriod(periods = [], tokenPeriod = null) {
  const all = periods || [];
  if (tokenPeriod?.id) {
    const fromList = all.find((p) => p.id === tokenPeriod.id);
    return fromList ? { ...tokenPeriod, ...fromList } : tokenPeriod;
  }
  return listEvaluablePeriods(all)[0] || all[0] || null;
}
