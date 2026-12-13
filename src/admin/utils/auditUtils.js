// Format actors, actions and changes for the audit feed and exports.
import { formatDateTime } from "../../shared/lib/dateUtils";
import { jurorInitials, jurorAvatarBg, jurorAvatarFg } from "./jurorIdentity";
import { abbrCriterionLabel } from "./criterionAbbr";
import { ACTION_LABELS, EVENT_META } from "./auditEvents";

export const CATEGORY_META = {
  auth:     { label: "Auth",     cssClass: "cat-auth",     color: "#3b82f6" },
  access:   { label: "Access",   cssClass: "cat-access",   color: "#8b5cf6" },
  data:     { label: "Data",     cssClass: "cat-data",     color: "#22c55e" },
  config:   { label: "Config",   cssClass: "cat-config",   color: "#f59e0b" },
  security: { label: "Security", cssClass: "cat-security", color: "#ef4444" },
};

export const SEVERITY_META = {
  info:     { label: "Info",     cssClass: "sev-info"     },
  low:      { label: "Low",      cssClass: "sev-low"      },
  medium:   { label: "Medium",   cssClass: "sev-medium"   },
  high:     { label: "High",     cssClass: "sev-high"     },
  critical: { label: "Critical", cssClass: "sev-critical" },
};

// ── Actor resolution ──────────────────────────────────────────

// Legacy fallback: events where actor_name in details refers to the juror
// (used only when actor_type column is null on pre-migration rows).
const JUROR_ACTIONS = new Set([
  "evaluation.complete",
  "juror.pin_locked",
  "juror.pin_unlocked",
  "data.juror.pin.locked",
  "data.juror.pin.unlocked",
  "data.juror.pin.reset",
  "juror.edit_mode_closed_on_resubmit",
  "juror.edit_mode_enabled",
  "juror.edit_enabled",
  "pin.reset",
  "data.juror.created",
  "data.juror.updated",
  "data.juror.deleted",
]);

export function getInitials(name) {
  if (!name) return "?";
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

/**
 * Categorise an audit log row and extract human-readable actor info.
 *
 * @param {object} log - Raw audit_logs row (with optional profiles join)
 * @returns {{ type: 'admin'|'juror'|'system', name: string, role: string, initials: string|null }}
 */
export function getActorInfo(log) {
  // Prefer new DB columns populated by migration 043+
  if (log.actor_type) {
    const colName = log.actor_name || null;
    if (log.actor_type === "juror") {
      const name = colName || log.details?.actor_name || "Juror";
      return { type: "juror", name, role: "Juror", initials: jurorInitials(name), bg: jurorAvatarBg(name), fg: jurorAvatarFg(name) };
    }
    if (log.actor_type === "system") {
      return { type: "system", name: "System", role: "Automated", initials: null, bg: null, fg: null };
    }
    if (log.actor_type === "anonymous") {
      return { type: "system", name: "Anonymous", role: "Unauthenticated", initials: "?", bg: null, fg: null };
    }
    // admin
    const name = colName || log.profiles?.display_name || "Admin";
    const isSuperAdmin = log.profiles?.memberships?.some((m) => m.organization_id === null);
    return { type: "admin", name, role: isSuperAdmin ? "Super Admin" : "Organization Admin", initials: getInitials(name), bg: null, fg: null };
  }
  // Legacy fallback for rows without actor_type column
  if (log.user_id) {
    const name = log.profiles?.display_name || "Admin";
    const isSuperAdmin = log.profiles?.memberships?.some((m) => m.organization_id === null);
    return { type: "admin", name, role: isSuperAdmin ? "Super Admin" : "Organization Admin", initials: getInitials(name), bg: null, fg: null };
  }
  if (JUROR_ACTIONS.has(log.action) && log.details?.actor_name) {
    const name = log.details.actor_name;
    return { type: "juror", name, role: "Juror", initials: jurorInitials(name), bg: jurorAvatarBg(name), fg: jurorAvatarFg(name) };
  }
  return { type: "system", name: "System", role: "Automated", initials: null, bg: null, fg: null };
}

/**
 * Return a human-readable label for an audit action.
 * Falls back to a best-effort title-case transformation.
 */
export function formatActionLabel(action) {
  if (!action) return "—";
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  // Fallback: convert "some_table.insert" → "Some table inserted"
  const parts = action.split(".");
  if (parts.length >= 2) {
    const table = parts[0].replace(/_/g, " ");
    const op = { insert: "created", update: "updated", delete: "deleted" }[parts[1]] || parts[1];
    return `${table.charAt(0).toUpperCase() + table.slice(1)} ${op}`;
  }
  return action;
}

/**
 * Build a detail string for the action context (e.g. affected juror name).
 */
export function formatActionDetail(log) {
  if (!log.details) return "";
  const d = log.details;

  // Score submission — show total + per-criterion breakdown
  if (log.action === "data.score.submitted" && d.scores && typeof d.scores === "object") {
    const labels = d.criteria_labels || {};
    const entries = Object.entries(d.scores);
    const total = entries.reduce((sum, [, v]) => sum + (Number(v) || 0), 0);
    const parts = [`Total: ${total}`, ...entries.map(([k, v]) => `${labels[k] || k}: ${v}`)];
    return parts.join(" · ");
  }

  // Juror actions — show juror name
  if (d.juror_name) return d.juror_name;
  if (d.actor_name && !log.user_id) return d.actor_name;

  // Application actions — show applicant info
  if (d.applicant_name || d.applicant_email) {
    return [d.applicant_name, d.applicant_email].filter(Boolean).join(" · ");
  }

  // Period actions — show period name / org context
  if (d.period_name || d.periodName) {
    return [d.period_name || d.periodName, d.organizationCode].filter(Boolean).join(" · ");
  }

  // Organization status change
  if (d.previousStatus && d.newStatus) {
    const parts = [d.organizationCode, `${d.previousStatus} → ${d.newStatus}`];
    if (d.reason) parts.push(d.reason);
    return parts.filter(Boolean).join(" · ");
  }

  // Notification actions — show recipient
  if (d.recipientEmail) {
    return [d.recipientEmail, d.type].filter(Boolean).join(" · ");
  }
  if (d.recipients && Array.isArray(d.recipients)) {
    return d.recipients.join(", ");
  }

  // Export actions — show format
  if (d.format) {
    const parts = [d.format.toUpperCase()];
    const rowCount = d.row_count ?? d.rowCount;
    const jurorCount = d.juror_count ?? d.jurorCount;
    const projectCount = d.project_count ?? d.projectCount;
    if (rowCount != null) parts.push(`${rowCount} rows`);
    if (jurorCount != null) parts.push(`${jurorCount} jurors`);
    if (projectCount != null) parts.push(`${projectCount} projects`);
    if (d.periodCount != null) parts.push(`${d.periodCount} periods`);
    return parts.join(" · ");
  }

  // Admin management — show admin name/email
  if (d.adminName || d.adminEmail) {
    return [d.adminName, d.adminEmail].filter(Boolean).join(" · ");
  }
  if (d.email) return d.email;

  // Auth — show method
  if (d.method) return d.method;

  // Criteria save
  if (d.criteriaCount != null) {
    return `${d.criteriaCount} criteria · ${d.outcomeMappingCount || 0} mappings`;
  }

  // Backup actions
  if (d.fileName) {
    const parts = [d.fileName];
    if (d.fileSizeBytes != null) {
      const mb = (d.fileSizeBytes / (1024 * 1024)).toFixed(1);
      parts.push(`${mb} MB`);
    }
    return parts.join(" · ");
  }

  // Trigger-based CRUD fallback — show operation · table
  const op = d.operation || "";
  const table = d.table || "";
  if (op || table) return `${op} · ${table}`.replace(/^ · | · $/g, "");

  return "";
}

// ── formatSentence ────────────────────────────────────────────
/**
 * Return { verb, resource } for sentence-style event rendering.
 * verb: string, resource: string | null
 */
export function formatSentence(log) {
  const action = log.action || "";

  // Resolve via EVENT_META narrative first
  const meta = EVENT_META[action];
  if (meta?.narrative) return meta.narrative(log);

  // ── Prefix matchers for open-ended event families ─────────────
  const d = log.details || {};
  if (action.startsWith("export.")) {
    const type = action.replace("export.", "");
    return { verb: `exported ${type}`, resource: d.period_name || d.periodName || null };
  }
  if (action.startsWith("notification.")) {
    const type = action.replace("notification.", "");
    const resource =
      d.jurorName ||
      d.recipientEmail ||
      (Array.isArray(d.recipients) ? d.recipients.join(", ") : null);
    return { verb: `sent ${type.replace(/_/g, " ")}${resource ? " to" : ""}`, resource };
  }

  // ── Trigger-based CRUD fallback (table.insert/update/delete) ──
  const parts = action.split(".");
  if (parts.length >= 2) {
    const table = parts[0].replace(/_/g, " ");
    const op = { insert: "created", update: "updated", delete: "deleted" }[parts[1]] || parts[1];
    return { verb: `${op} a ${table}`, resource: null };
  }
  return { verb: formatActionLabel(action).toLowerCase(), resource: null };
}

// ── formatDiffChips ───────────────────────────────────────────
/**
 * Return diff entries for update events.
 * @returns {{ key: string, from: string|null, to: string|null }[]}
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function smartStringify(k, v) {
  if (v == null) return null;
  if (k && k.endsWith("_at")) return formatDateTime(v);
  if (Array.isArray(v)) {
    const items = v.map((item) => {
      if (item == null) return null;
      if (typeof item === "object") {
        return item.name ?? item.full_name ?? item.label ?? item.title ?? item.email ?? null;
      }
      return String(item);
    }).filter(Boolean);
    return items.length ? items.join("; ").slice(0, 80) : null;
  }
  if (typeof v === "object") {
    const s = v.name ?? v.full_name ?? v.label ?? v.title ?? v.email;
    if (s != null) return String(s).slice(0, 60);
    return null;
  }
  const s = String(v);
  if (UUID_RE.test(s.trim())) return null;
  return s.slice(0, 60);
}

export function formatDiffChips(log) {
  const d = log.details || {};
  const action = log.action || "";

  // Score submission — abbreviate each criterion to its short code (e.g.
  // "Technical Content" → "TC"), matching the Reviews pills. Show only the
  // changed criteria on a re-submit (before→after), or every score on the
  // first submit. Falls back to details.scores when no diff is attached.
  if (action === "data.score.submitted") {
    const labels = d.criteria_labels || {};
    const diff = log.diff && typeof log.diff === "object" ? log.diff : null;
    const before = diff?.before || {};
    const after = diff?.after || d.scores || {};
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.slice(0, 6).flatMap((k) => {
      const from = before[k] != null ? String(before[k]) : null;
      const to = after[k] != null ? String(after[k]) : null;
      if (from == null && to == null) return [];
      return [{ key: abbrCriterionLabel(labels[k]) || k, from, to }];
    });
  }

  // criteria.save with explicit weight changes
  if (action === "criteria.save" && d.changes && typeof d.changes === "object") {
    return Object.entries(d.changes)
      .slice(0, 4)
      .map(([key, val]) => ({
        key,
        from: val?.from != null ? smartStringify(key, val.from) : null,
        to:   val?.to   != null ? smartStringify(key, val.to)   : null,
      }));
  }

  // periods.update with changedFields
  if ((action === "period.update" || action === "periods.update") && Array.isArray(d.changedFields)) {
    return d.changedFields.slice(0, 3).map((field) => ({
      key:  field,
      from: d.oldValues?.[field] != null ? smartStringify(field, d.oldValues[field]) : null,
      to:   d.newValues?.[field] != null ? smartStringify(field, d.newValues[field]) : null,
    }));
  }

  // Trigger-generated diff from migration 045 — {before:{...}, after:{...}}
  if (log.diff && typeof log.diff === "object") {
    const before = log.diff.before || {};
    const after  = log.diff.after  || {};
    const SKIP_KEYS = new Set([
      "created_at", "updated_at", "id", "organization_id",
      "user_id", "period_id", "framework_id",
      "reviewed_by", "requester_id",
    ]);
    const formatVal = (k, v) => smartStringify(k, v);
    const allKeys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const changed = allKeys.filter(
      (k) => !SKIP_KEYS.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k])
    );
    if (changed.length > 0) {
      return changed.slice(0, 4).flatMap((k) => {
        const from = formatVal(k, before[k]);
        const to   = formatVal(k, after[k]);
        if (from == null && to == null) return [];
        return [{ key: k.replace(/_/g, " "), from, to }];
      });
    }
  }

  return [];
}

// ── formatEventMeta ───────────────────────────────────────────
/**
 * Build the monospace second line shown below the action sentence in the
 * audit table. Always starts with the raw action code, then appends
 * contextual metadata (IP, bulk count, export format, first diff chip).
 *
 * @param {object} log  - Raw audit_logs row
 * @param {{ bulkCount?: number, bulkSpanMs?: number, omitDiffChip?: boolean }} [opts]
 *   omitDiffChip: skip the trailing "key from→to" chip when the caller renders
 *   the full diff-chip list separately (desktop table parity with mobile card).
 * @returns {string}    - Never null; always at least the action code
 */
export function formatEventMeta(log, opts = {}) {
  const action = String(log?.action || "");
  const d = log?.details || {};
  const { bulkCount, bulkSpanMs, omitDiffChip } = opts;

  // Bulk group: "action × N · within M min"
  if (bulkCount && bulkCount > 1) {
    const base = `${action} × ${bulkCount}`;
    if (bulkSpanMs) {
      const mins = Math.round(bulkSpanMs / 60_000);
      if (mins > 0) return `${base} · within ${mins} min`;
    }
    return base;
  }

  // Auth failure with count in details
  if (action.includes("login.failure") && d.count && d.count > 1) {
    const base = `${action} × ${d.count}`;
    return d.ip ? `${base} · ${d.ip}` : base;
  }

  // Export events: "action · FORMAT · N rows"
  if (d.format) {
    const parts = [action, d.format.toUpperCase()];
    const rowCount = d.row_count ?? d.rowCount;
    if (rowCount != null) parts.push(`${rowCount} rows`);
    return parts.join(" · ");
  }

  // Array-style changes (config events with details.changes as array)
  if (Array.isArray(d.changes) && d.changes.length > 0) {
    const first = d.changes[0];
    if (first.key != null && (first.from != null || first.to != null)) {
      return `${action} · ${first.key} ${first.from}→${first.to}`;
    }
  }

  // Diff-bearing events via formatDiffChips: append first chip as "key from→to"
  const diffs = omitDiffChip ? [] : formatDiffChips(log);
  if (diffs.length > 0) {
    const first = diffs[0];
    const change = first.from != null && first.to != null
      ? `${first.key} ${first.from}→${first.to}`
      : first.key;
    return `${action} · ${change}`;
  }

  // Edit mode events: append juror name + duration
  if (d.duration_minutes != null) {
    const parts = [action];
    if (d.juror_name) parts.push(d.juror_name);
    parts.push(`${d.duration_minutes}min`);
    return parts.join(" · ");
  }

  // Auth / generic: append IP if present
  if (d.ip) return `${action} · ${d.ip}`;

  return action;
}
