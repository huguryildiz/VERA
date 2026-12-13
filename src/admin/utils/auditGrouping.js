import { formatDate } from "../../shared/lib/dateUtils";

// ── groupByDay ────────────────────────────────────────────────
function formatDayHeader(d) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const label = formatDate(d);
  if (d.toDateString() === today.toDateString()) return `Today · ${label}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday · ${label}`;
  return label;
}

/**
 * Group a sorted-desc log array into day buckets.
 * @returns {{ key: string, label: string, logs: object[] }[]}
 */
export function groupByDay(logs) {
  const groups = [];
  let current = null;
  for (const log of logs) {
    const d = log.created_at ? new Date(log.created_at) : null;
    const key = d ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : "unknown";
    const label = d ? formatDayHeader(d) : "Unknown date";
    if (!current || current.key !== key) {
      current = { key, label, logs: [] };
      groups.push(current);
    }
    current.logs.push(log);
  }
  return groups;
}

// ── groupBulkEvents ───────────────────────────────────────────
const BULK_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const BULK_MIN_SIZE  = 3;

/**
 * Collapse runs of N+ events from same actor on same resource_type
 * within a 5-minute window into a single "bulk" item.
 *
 * @returns {{ type: "single", log: object } | { type: "bulk", logs: object[], count: number, representative: object }}[]
 */
export function groupBulkEvents(logs) {
  const result = [];
  let i = 0;
  while (i < logs.length) {
    const log = logs[i];
    const actorId = log.user_id;
    const resType = log.resource_type;
    if (!actorId) { result.push({ type: "single", log }); i++; continue; }
    const ts0 = log.created_at ? Date.parse(log.created_at) : 0;
    let j = i + 1;
    while (j < logs.length) {
      const next = logs[j];
      if (next.user_id !== actorId) break;
      if (next.resource_type !== resType) break;
      const tsJ = next.created_at ? Date.parse(next.created_at) : 0;
      if (Math.abs(ts0 - tsJ) > BULK_WINDOW_MS) break;
      j++;
    }
    const count = j - i;
    if (count >= BULK_MIN_SIZE) {
      result.push({ type: "bulk", logs: logs.slice(i, j), count, representative: log });
    } else {
      for (let k = i; k < j; k++) result.push({ type: "single", log: logs[k] });
    }
    i = j;
  }
  return result;
}

// ── addDaySeparators ──────────────────────────────────────────
/**
 * Insert `{ type: 'day', label, count }` sentinel items between groups
 * that belong to different calendar days. Uses local date parts for
 * comparison so the separator matches what the user sees.
 *
 * @param {Array} items     - Output of groupBulkEvents()
 * @param {Array} allLogs   - Full sorted log array (for per-day counts)
 * @returns {Array}         - items with day separators interleaved
 */
export function addDaySeparators(items, allLogs) {
  if (!items.length) return [];

  // Pre-compute per-day counts from the full dataset
  const dayCounts = {};
  for (const log of allLogs) {
    const key = _localDateKey(log.created_at);
    if (key) dayCounts[key] = (dayCounts[key] || 0) + 1;
  }

  const result = [];
  let lastKey = null;

  for (const item of items) {
    const ts = item.type === "bulk"
      ? item.representative?.created_at
      : item.log?.created_at;
    const key = _localDateKey(ts);

    if (key && key !== lastKey) {
      result.push({
        type: "day",
        label: _formatDayLabel(ts),
        count: dayCounts[key] || 0,
      });
      lastKey = key;
    }
    result.push(item);
  }
  return result;
}

function _localDateKey(isoString) {
  if (!isoString) return null;
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return null;
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function _formatDayLabel(isoString) {
  if (!isoString) return "";
  const d = new Date(isoString);
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

// ── detectAnomalies ───────────────────────────────────────────
function _timeAgo(ms) {
  const diff = Date.now() - ms;
  if (diff < 60_000)     return "just now";
  if (diff < 3_600_000)  return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

/**
 * Scan logs for anomalies worth surfacing to the admin.
 * Returns the highest-priority anomaly object, or null.
 *
 * Anomaly objects include:
 *   key          — stable rule identifier (e.g. "auth.login_failure.burst")
 *   action       — audit action to write ("security.anomaly.detected")
 *   title        — short banner headline (includes relative time)
 *   desc         — longer description
 *   filterAction — action to filter by when "View events" is clicked
 *   details      — extra context for the DB audit record
 *
 * @returns {{ key: string, action: string, title: string, desc: string, filterAction: string, details: object } | null}
 */
export function detectAnomalies(logs) {
  const oneHourMs = 60 * 60 * 1000;
  const oneDayMs  = 24 * oneHourMs;
  const now = Date.now();

  // Rule 1: Failed admin login burst (≥3 in 24h) — highest priority
  const recentFailures = logs.filter(
    (l) =>
      (l.action === "admin.login.failure" || l.action === "auth.admin.login.failure") &&
      l.created_at &&
      now - Date.parse(l.created_at) < oneDayMs
  );
  if (recentFailures.length >= 3) {
    const latest = recentFailures[0];
    const ip = latest.ip_address || null;
    const timeAgo = _timeAgo(Date.parse(latest.created_at));
    return {
      key: "auth.login_failure.burst",
      action: "security.anomaly.detected",
      title: `Failed login attempts detected · ${timeAgo}`,
      desc: `${recentFailures.length} failed sign-in${recentFailures.length > 1 ? "s" : ""} in the last 24 hours.${ip ? ` Source: ${ip}.` : ""}`,
      filterAction: latest.action,
      details: { anomaly_type: "login_failure_burst", count: recentFailures.length, ip },
    };
  }

  // Rule 2: Organization suspended (any in 24h)
  const recentSuspensions = logs.filter(
    (l) =>
      l.action === "organization.status_changed" &&
      l.details?.newStatus === "suspended" &&
      l.created_at &&
      now - Date.parse(l.created_at) < oneDayMs
  );
  if (recentSuspensions.length > 0) {
    const latest = recentSuspensions[0];
    const timeAgo = _timeAgo(Date.parse(latest.created_at));
    const orgCode = latest.details?.organizationCode || "";
    return {
      key: "org.status.suspended",
      action: "security.anomaly.detected",
      title: `Organization suspended · ${timeAgo}`,
      desc: `${orgCode ? `"${orgCode}" was` : "An organization was"} suspended.${recentSuspensions.length > 1 ? ` ${recentSuspensions.length} suspension events today.` : ""}`,
      filterAction: "organization.status_changed",
      details: { anomaly_type: "org_suspension", count: recentSuspensions.length, orgCode },
    };
  }

  // Rule 3: Entry token revocation burst (≥2 in 1h)
  const recentRevocations = logs.filter(
    (l) =>
      l.action === "security.entry_token.revoked" &&
      l.created_at &&
      now - Date.parse(l.created_at) < oneHourMs
  );
  if (recentRevocations.length >= 2) {
    const latest = recentRevocations[0];
    const timeAgo = _timeAgo(Date.parse(latest.created_at));
    return {
      key: "token.revoke.burst",
      action: "security.anomaly.detected",
      title: `Entry token revocations · ${timeAgo}`,
      desc: `${recentRevocations.length} access tokens revoked in the last hour.`,
      filterAction: "security.entry_token.revoked",
      details: { anomaly_type: "token_revocation_burst", count: recentRevocations.length },
    };
  }

  // Rule 4: PIN reset burst (≥3 in 1h)
  const recentPinResets = logs.filter(
    (l) =>
      (l.action === "pin.reset" || l.action === "data.juror.pin.reset") &&
      l.created_at &&
      now - Date.parse(l.created_at) < oneHourMs
  );
  if (recentPinResets.length >= 3) {
    const latest = recentPinResets[0];
    const timeAgo = _timeAgo(Date.parse(latest.created_at));
    return {
      key: "pin.reset.burst",
      action: "security.anomaly.detected",
      title: `PIN resets detected · ${timeAgo}`,
      desc: `${recentPinResets.length} juror PINs reset in the last hour.`,
      filterAction: "pin.reset",
      details: { anomaly_type: "pin_reset_burst", count: recentPinResets.length },
    };
  }

  // Rule 5: Export burst (≥5 in 1h)
  const recentExports = logs.filter(
    (l) =>
      l.action?.startsWith("export.") &&
      l.created_at &&
      now - Date.parse(l.created_at) < oneHourMs
  );
  if (recentExports.length >= 5) {
    const latest = recentExports[0];
    const timeAgo = _timeAgo(Date.parse(latest.created_at));
    return {
      key: "export.burst",
      action: "security.anomaly.detected",
      title: `Unusual export activity · ${timeAgo}`,
      desc: `${recentExports.length} export events in the last hour.`,
      filterAction: "export.audit",
      details: { anomaly_type: "export_burst", count: recentExports.length },
    };
  }

  // Rule 6: Juror PIN lockout (≥1 in 24h)
  const recentLocks = logs.filter(
    (l) =>
      (l.action === "juror.pin_locked" || l.action === "data.juror.pin.locked")
      && l.created_at
      && (now - Date.parse(l.created_at)) < oneDayMs
  );
  if (recentLocks.length === 0) return null;
  const latest = recentLocks[0];
  const name = latest.actor_name || latest.details?.actor_name || "A juror";
  const timeAgo = _timeAgo(Date.parse(latest.created_at));
  return {
    key: "juror.pin_locked",
    action: "security.anomaly.detected",
    title: `Unusual activity detected · ${timeAgo}`,
    desc: `${name} triggered too many failed PIN attempts and was locked.${recentLocks.length > 1 ? ` ${recentLocks.length} lock events today.` : ""}`,
    filterAction: "juror.pin_locked",
    details: { anomaly_type: "pin_lockout", count: recentLocks.length },
  };
}
