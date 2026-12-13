import { ACCESS_EVENTS } from "./auditAccessEvents";

// ── Event metadata ─────────────────────────────────────────────
// Single source of truth per audit event.
//   label     — human-readable label for UI lists and exports
//   narrative — (log) => { verb, resource } for sentence rendering
//
// Prefix-matched groups (export.*, notification.*) are handled by
// formatSentence's fallback matchers; no narrative entry needed here.

// Trigger-generated events store entity data in log.diff, RPC-generated events in log.details.
// This helper checks both so narratives work regardless of event origin.
const dv = (log, field, side = "after") =>
  (log.details || {})[field] ??
  (log.details || {})[side]?.[field] ??
  log.diff?.[side]?.[field] ??
  null;

export const EVENT_META = {
  ...ACCESS_EVENTS,
  // ── Period management (RPC-instrumented + trigger-based) ────
  // period.create and period.update have no emitter — createPeriod/updatePeriod
  // use direct table inserts; trigger fires periods.insert/update instead.
  "period.lock": {
    label: "Evaluation locked",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "locked evaluation period", resource: d.periodName || null };
    },
  },
  "period.unlock": {
    label: "Evaluation unlocked",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "unlocked evaluation period", resource: d.periodName || null };
    },
  },
  "period.reopen_for_scoring": {
    label: "Period reopened for scoring",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "reopened period for scoring", resource: d.periodName || null };
    },
  },
  "period.publish": {
    label: "Period published",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "published period", resource: d.periodName || d.period_name || null };
    },
  },
  "period.close": {
    label: "Period closed",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "closed period", resource: d.periodName || d.period_name || null };
    },
  },
  "period.set_current": {
    label: "Active period changed",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "set active period to", resource: d.periodName || null };
    },
  },
  "periods.insert": {
    label: "Period created",
    narrative: (log) => ({ verb: "created period", resource: dv(log, "periodName") || dv(log, "name") }),
  },
  "periods.update": {
    label: "Period updated",
    narrative: (log) => ({ verb: "updated period", resource: dv(log, "periodName") || dv(log, "name") }),
  },
  "periods.delete": {
    label: "Period deleted",
    narrative: (log) => ({ verb: "deleted period", resource: dv(log, "periodName") || dv(log, "name", "before") }),
  },
  "period.duplicated": {
    label: "Period duplicated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "duplicated period", resource: d.source_name ? `from ${d.source_name}` : (dv(log, "periodName") || dv(log, "name")) };
    },
  },

  // ── Criteria, outcomes & framework ───────────────────────────
  "criteria.save": {
    label: "Criteria & outcomes saved",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "saved criteria configuration for", resource: d.periodName || null };
    },
  },
  "criteria.update": {
    label: "Criteria updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated criteria for", resource: d.periodName || null };
    },
  },
  "outcome.create": {
    label: "Outcome created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created outcome", resource: d.outcomeCode || d.outcome_code || d.outcomeName || null };
    },
  },
  "outcome.update": {
    label: "Outcome updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "outcome.delete": {
    label: "Outcome deleted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "deleted outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "outcome.created": {
    label: "Outcome created", // legacy alias
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "outcome.updated": {
    label: "Outcome updated", // legacy alias
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "outcome.deleted": {
    label: "Outcome deleted", // legacy alias
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "deleted outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "config.outcome.created": {
    label: "Outcome created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "config.outcome.updated": {
    label: "Outcome updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "config.outcome.deleted": {
    label: "Outcome deleted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "deleted outcome", resource: d.outcome_code || d.outcome_label || null };
    },
  },
  "frameworks.insert": {
    label: "Outcome created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created outcome set", resource: d.after?.name || null };
    },
  },
  "frameworks.update": {
    label: "Outcome updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated outcome set", resource: d.after?.name || null };
    },
  },
  "frameworks.delete": {
    label: "Outcome deleted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "deleted outcome set", resource: d.before?.name || null };
    },
  },
  "config.framework.unassigned": {
    label: "Framework unassigned from period",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "unassigned framework from", resource: d.periodName || null };
    },
  },

  // ── Project management (manual instrumented + trigger-based) ─
  "project.import": {
    label: "Projects imported",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "imported projects", resource: d.count != null ? `${d.count} projects` : null };
    },
  },
  "project.create": {
    label: "Project created",
    narrative: (log) => ({ verb: "created project", resource: dv(log, "title") || dv(log, "projectTitle") }),
  },
  "project.update": {
    label: "Project updated",
    narrative: (log) => ({ verb: "updated project", resource: dv(log, "title") || dv(log, "projectTitle") }),
  },
  "project.delete": {
    label: "Project deleted",
    narrative: (log) => ({ verb: "deleted project", resource: dv(log, "title", "before") || dv(log, "projectTitle", "before") }),
  },
  "projects.insert": {
    label: "Project created",
    narrative: (log) => ({ verb: "created project", resource: dv(log, "title") || dv(log, "projectTitle") }),
  },
  "projects.update": {
    label: "Project updated",
    narrative: (log) => ({ verb: "updated project", resource: dv(log, "title") || dv(log, "projectTitle") }),
  },
  "projects.delete": {
    label: "Project deleted",
    narrative: (log) => ({ verb: "deleted project", resource: dv(log, "title", "before") || dv(log, "projectTitle", "before") }),
  },

  // ── Juror management (trigger-based) ─────────────────────────
  "jurors.insert": {
    label: "Juror created",
    narrative: (log) => ({ verb: "created juror", resource: dv(log, "juror_name") }),
  },
  "jurors.update": {
    label: "Juror updated",
    narrative: (log) => ({ verb: "updated juror", resource: dv(log, "juror_name") || dv(log, "juror_name", "before") }),
  },
  "jurors.delete": {
    label: "Juror deleted",
    narrative: (log) => ({ verb: "deleted juror", resource: dv(log, "juror_name", "before") }),
  },

  // ── Juror period auth (trigger-based) ────────────────────────
  "juror_period_auth.insert": {
    label: "Juror received PIN",
    narrative: (log) => {
      const d = log.details || {};
      const juror = d.juror_name ?? "Juror";
      const period = d.period_name ?? null;
      const resource = period ? `${juror} for ${period}` : juror;
      return { verb: "received PIN", resource };
    },
  },

  // ── Membership (trigger-based) ────────────────────────────────
  "memberships.insert": {
    label: "Membership created",
    narrative: (log) => {
      const d = log.details || {};
      const who = d.member_email ?? null;
      const role = d.role ?? null;
      const resource = [who, role].filter(Boolean).join(" as ") || null;
      return { verb: "added member", resource };
    },
  },
  "memberships.update": {
    label: "Membership updated",
    narrative: () => ({ verb: "updated membership", resource: null }),
  },
  "memberships.delete": {
    label: "Membership deleted",
    narrative: (log) => {
      const email = (log.details || {}).member_email ?? null;
      return { verb: "removed member", resource: email };
    },
  },

  // ── Organizations (trigger-based + status change) ─────────────
  "organizations.insert": {
    label: "Organization created",
    narrative: (log) => ({ verb: "created organization", resource: dv(log, "name") }),
  },
  "organizations.update": {
    label: "Organization updated",
    narrative: (log) => ({ verb: "updated organization", resource: dv(log, "name") || dv(log, "name", "before") }),
  },
  "organization.status_changed": {
    label: "Organization status changed",
    narrative: (log) => {
      const d = log.details || {};
      const transition = d.previousStatus && d.newStatus ? `${d.previousStatus} → ${d.newStatus}` : null;
      const target = [d.organizationCode || d.orgCode, transition].filter(Boolean).join(" · ");
      return { verb: "changed organization status", resource: target || null };
    },
  },

  // ── Org applications (trigger-based) ─────────────────────────
  "org_applications.insert": {
    label: "Application submitted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "submitted application", resource: d.after?.contact_email || null };
    },
  },
  "org_applications.update": {
    label: "Application status changed",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated application status", resource: d.after?.contact_email || null };
    },
  },
  "org_applications.delete": {
    label: "Application deleted",
    narrative: () => ({ verb: "deleted application", resource: null }),
  },

  // ── Admin invites (trigger-based) ─────────────────────────────
  "admin_invites.insert": {
    label: "Admin invite created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created admin invite", resource: d.after?.email || null };
    },
  },
  "admin_invites.update": {
    label: "Admin invite updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated admin invite", resource: d.after?.email || null };
    },
  },
  "admin_invites.delete": {
    label: "Admin invite deleted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "deleted admin invite", resource: d.before?.email || null };
    },
  },

  // ── Entry tokens (trigger-based) ──────────────────────────────
  "entry_tokens.insert": {
    label: "QR access code created",
    narrative: () => ({ verb: "created QR access code", resource: null }),
  },
  "entry_tokens.update": {
    label: "QR access code updated",
    narrative: () => ({ verb: "updated QR access code", resource: null }),
  },
  "entry_tokens.delete": {
    label: "QR access code deleted",
    narrative: () => ({ verb: "deleted QR access code", resource: null }),
  },

  // ── Profiles (trigger-based) ──────────────────────────────────
  "profiles.insert": {
    label: "Profile created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created profile", resource: d.after?.display_name || null };
    },
  },
  "profiles.update": {
    label: "Profile updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated profile", resource: d.after?.display_name || null };
    },
  },

  // ── Security policy (trigger-based) ──────────────────────────
  "security_policy.insert": {
    label: "Security policy created",
    narrative: () => ({ verb: "created security policy", resource: null }),
  },
  "security_policy.update": {
    label: "Security policy updated",
    narrative: () => ({ verb: "updated security policy", resource: null }),
  },
  "security_policy.delete": {
    label: "Security policy deleted",
    narrative: () => ({ verb: "deleted security policy", resource: null }),
  },
  "config.platform_settings.updated": {
    label: "Platform settings updated",
    narrative: () => ({ verb: "updated platform settings", resource: null }),
  },
  "config.backup_schedule.updated": {
    label: "Backup schedule updated",
    narrative: (log) => {
      const d = log.details || {};
      return {
        verb: "updated backup schedule",
        resource: d.new_cron_expr || d.cron_expr || null,
      };
    },
  },
  "access.admin.session.revoked": {
    label: "Admin session revoked",
    narrative: (log) => {
      const d = log.details || {};
      return {
        verb: "revoked admin session",
        resource: d.device_id || d.browser || null,
      };
    },
  },
  "access.admin.accepted": {
    label: "Admin invitation accepted",
    narrative: (log) => {
      const d = log.details || {};
      return {
        verb: "accepted admin invitation",
        resource: d.role || null,
      };
    },
  },
  "maintenance.set": {
    label: "Maintenance scheduled",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "set maintenance mode", resource: d.mode || null };
    },
  },
  "maintenance.cancelled": {
    label: "Maintenance cancelled",
    narrative: () => ({ verb: "cancelled maintenance mode", resource: null }),
  },

  // ── Score management ──────────────────────────────────────────
  "score.update": {
    label: "Score updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated scores for", resource: d.projectTitle || d.title || null };
    },
  },
  "score_sheets.insert": {
    label: "Score sheet created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created score sheet for", resource: d.after?.project_id ? "project" : null };
    },
  },
  "score_sheets.update": {
    label: "Score sheet updated",
    narrative: () => ({ verb: "updated score sheet for", resource: null }),
  },
  "score_sheets.delete": {
    label: "Score sheet deleted",
    narrative: () => ({ verb: "deleted score sheet", resource: null }),
  },

  // ── Backups ───────────────────────────────────────────────────
  "backup.created": {
    label: "Backup created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created a backup", resource: d.fileName || null };
    },
  },
  "backup.deleted": {
    label: "Backup deleted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "deleted backup", resource: d.fileName || null };
    },
  },
  "backup.downloaded": {
    label: "Backup downloaded",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "downloaded backup", resource: d.fileName || null };
    },
  },

  // ── Exports (label only — narrative handled by prefix matcher) ─
  "export.scores":    { label: "Scores exported" },
  "export.rankings":  { label: "Rankings exported" },
  "export.heatmap":   { label: "Heatmap exported" },
  "export.analytics": { label: "Analytics exported" },
  "export.audit":     { label: "Audit log exported" },
  "export.projects":  { label: "Projects exported" },
  "export.jurors":    { label: "Jurors exported" },
  "export.backup":    { label: "Backup exported" },

  // ── Notifications (label only — narrative handled by prefix matcher) ─
  "notification.application":    { label: "Application notification sent" },
  "notification.admin_invite":   { label: "Admin invite email sent" },
  "notification.entry_token":    { label: "QR access link emailed" },
  "notification.juror_pin":      { label: "Juror PIN emailed" },
  "notification.export_report":  { label: "Report shared via email" },
  "notification.password_reset": { label: "Password reset email sent" },
  "notification.maintenance":    { label: "Maintenance notice sent" },
  "notification.juror_reminder": { label: "Juror reminder sent" },
  "notification.unlock_request": { label: "Unlock request notification sent" },
  "notification.email_verification": { label: "Email verification link sent" },
  "unlock_request.create": {
    label: "Unlock request submitted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "submitted an unlock request", resource: d.period_name || null };
    },
  },
  "unlock_request.resolve": {
    label: "Unlock request resolved",
    narrative: (log) => {
      const d = log.details || {};
      const decision = d.decision === "approved" ? "approved" : d.decision === "rejected" ? "rejected" : "resolved";
      return { verb: `${decision} unlock request for`, resource: d.period_name || null };
    },
  },

  // ── Juror-initiated security / data requests ─────────────────
  "security.pin_reset.requested": {
    label: "PIN reset requested",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "requested PIN reset", resource: null };
    },
  },
  "data.score.edit_requested": {
    label: "Score edit requested",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "requested score edit for juror", resource: d.jurorName || null };
    },
  },

  "system.migration_applied": {
    label: "Database migration applied",
    narrative: (log) => {
      const d = log.details || {};
      return {
        verb: "applied database migration",
        resource: d.label || null,
      };
    },
  },
  "security.chain.root.signed": {
    label: "Audit chain root signed",
    narrative: (log) => {
      const d = log.details || {};
      return {
        verb: "signed audit chain root",
        resource: d.chain_seq != null ? `seq=${d.chain_seq}` : null,
      };
    },
  },

  // ── System-generated security anomalies ──────────────────────
  "security.anomaly.detected": {
    label: "Anomaly Detected",
    narrative: (log) => ({
      verb: "flagged",
      resource: log.details?.anomaly_type || "anomaly",
    }),
  },

  "security.chain.broken": {
    label: "Hash Chain Broken",
    narrative: (log) => ({
      verb: "detected tampering in",
      resource: `audit chain (${log.details?.broken_count ?? "?"} break${log.details?.broken_count === 1 ? "" : "s"})`,
    }),
  },
};

// Derived from EVENT_META — stable export shape for consumers
export const ACTION_LABELS = Object.fromEntries(
  Object.entries(EVENT_META).map(([k, v]) => [k, v.label])
);
