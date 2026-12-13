export const ACCESS_EVENTS = {
  // ── Auth ──────────────────────────────────────────────────────
  "admin.login": {
    // Legacy action — kept so historical rows still render with the right label.
    label: "Admin login",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: d.method ? `signed in via ${d.method.charAt(0).toUpperCase() + d.method.slice(1)}` : "signed in", resource: null };
    },
  },
  "auth.admin.login.success": {
    label: "Admin signed in",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: d.method ? `signed in via ${d.method.charAt(0).toUpperCase() + d.method.slice(1)}` : "signed in", resource: null };
    },
  },
  "auth.admin.login.failure": {
    label: "Failed sign-in attempt",
    narrative: (log) => {
      const d = log.details || {};
      return {
        verb: "failed sign-in attempt",
        resource: d.email ? `for ${d.email}` : null,
      };
    },
  },
  "admin.logout": {
    label: "Admin signed out",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: d.scope === "global" ? "signed out globally" : "signed out", resource: null };
    },
  },
  "auth.admin.password.changed": {
    label: "Admin changed password",
    narrative: () => ({ verb: "changed their password", resource: null }),
  },
  "auth.admin.email_verified": {
    label: "Admin email verified",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "verified email address", resource: d.email || null };
    },
  },
  "auth.admin.email.changed": {
    label: "Admin email address changed",
    narrative: (log) => {
      const d = log.details || {};
      const from = d.old_email || null;
      const to = d.new_email || null;
      if (from && to) return { verb: `changed email from ${from} to`, resource: to };
      return { verb: "changed email address", resource: to || from };
    },
  },
  "auth.admin.password.reset.requested": {
    label: "Password reset requested",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "requested password reset", resource: d.email || null };
    },
  },
  "data.juror.edit_mode.force_closed": {
    label: "Juror edit mode force-closed",
    narrative: (log) => {
      const d = log.details || {};
      return {
        verb: "forced edit mode closure for",
        resource: d.juror_name || d.jurorName || null,
      };
    },
  },
  "admin.create": {
    label: "Admin created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "created admin", resource: d.adminName || d.adminEmail || null };
    },
  },
  "admin.updated": {
    label: "Admin updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated admin", resource: d.adminName || d.adminEmail || null };
    },
  },
  "admin.role_granted": {
    label: "Admin role granted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "granted admin role to", resource: d.adminName || d.adminEmail || null };
    },
  },
  "admin.role_revoked": {
    label: "Admin role revoked",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "revoked admin role from", resource: d.adminName || d.adminEmail || null };
    },
  },
  "org.ownership.transfer": {
    label: "Organization ownership transferred",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "transferred organization ownership", resource: d.to_email || d.to_user_id || null };
    },
  },

  // ── Evaluation flow (juror-initiated) ─────────────────────────
  "data.juror.auth.created": {
    label: "Juror authentication started",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "started evaluation authentication for", resource: d.affiliation || null };
    },
  },
  "evaluation.complete": {
    label: "Evaluation completed",
    narrative: (log) => {
      const d = log.details || {};
      const period = d.periodName || null;
      return { verb: period ? "completed all evaluations for" : "completed all evaluations", resource: period };
    },
  },
  "data.score.submitted": {
    label: "Score sheet submitted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "submitted scores for", resource: d.project_title || d.projectTitle || null };
    },
  },
  "juror.pin_locked": {
    label: "Juror locked (too many PIN attempts)",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "was locked out (failed PIN attempts) on", resource: d.periodName || null };
    },
  },
  "juror.edit_mode_closed_on_resubmit": {
    label: "Edit mode closed (resubmit)",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "edit window closed on resubmit for", resource: d.periodName || null };
    },
  },

  // ── Juror admin actions ───────────────────────────────────────
  "pin.reset": {
    label: "Juror PIN reset by admin",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "reset PIN for", resource: d.juror_name || null };
    },
  },
  "juror.pin_unlocked": {
    label: "Juror unlocked by admin",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "unlocked", resource: d.juror_name || null };
    },
  },
  "juror.pin_unlocked_and_reset": {
    label: "Juror unlocked and PIN reset by admin",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "unlocked and reset PIN for", resource: d.juror_name || null };
    },
  },
  "data.juror.pin.locked": {
    label: "Juror locked (too many PIN attempts)", // legacy alias
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "was locked out (failed PIN attempts) on", resource: d.periodName || d.period_name || null };
    },
  },
  "data.juror.pin.unlocked": {
    label: "Juror unlocked by admin", // legacy alias
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "unlocked", resource: d.juror_name || null };
    },
  },
  "data.juror.pin.reset": {
    label: "Juror PIN reset by admin", // legacy alias
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "reset PIN for", resource: d.juror_name || null };
    },
  },
  "juror.edit_mode_enabled": {
    label: "Edit mode granted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "granted edit mode to", resource: d.juror_name || null };
    },
  },
  "juror.edit_mode_disabled": {
    label: "Edit mode closed (admin)",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "closed edit mode for", resource: d.juror_name || null };
    },
  },
  "juror.edit_enabled": {
    label: "Edit mode granted", // legacy alias for juror.edit_mode_enabled
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "granted edit mode to", resource: d.juror_name || null };
    },
  },
  "juror.blocked": {
    label: "Juror blocked",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "blocked juror", resource: d.juror_name || null };
    },
  },
  "juror.import": {
    label: "Jurors imported",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "imported jurors", resource: d.count != null ? `${d.count} jurors` : null };
    },
  },
  "juror.create": {
    label: "Juror created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "added juror", resource: d.juror_name || null };
    },
  },
  "data.juror.created": {
    label: "Juror created",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "added juror", resource: d.juror_name || d.name || null };
    },
  },
  "data.juror.updated": {
    label: "Juror updated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "updated juror", resource: d.juror_name || d.name || null };
    },
  },
  "data.juror.deleted": {
    label: "Juror removed",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "removed juror", resource: d.juror_name || d.name || null };
    },
  },

  // ── Tokens & snapshots ────────────────────────────────────────
  "token.generate": {
    label: "QR access code generated",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "generated QR access code", resource: d.periodName || d.period_name || null };
    },
  },
  "token.revoke": {
    label: "QR access code revoked",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "revoked QR access code for", resource: d.periodName || null };
    },
  },
  "security.entry_token.revoked": {
    label: "Entry token revoked",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "revoked entry token for", resource: d.period_name || d.period_id || null };
    },
  },
  "snapshot.freeze": {
    label: "Snapshot frozen",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "froze framework snapshot for", resource: d.periodName || null };
    },
  },

  // ── Application workflow ──────────────────────────────────────
  "application.submitted": {
    label: "Application submitted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "submitted an application", resource: d.applicant_email || d.applicantEmail || null };
    },
  },
  "application.approved": {
    label: "Application approved",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "approved application from", resource: d.applicant_email || d.applicantEmail || null };
    },
  },
  "application.rejected": {
    label: "Application rejected",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "rejected application from", resource: d.applicant_email || d.applicantEmail || null };
    },
  },

  // ── Join request management ─────────────────────────────────
  "membership.join_requested": {
    label: "Join request submitted",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "requested to join", resource: d.org_name || null };
    },
  },
  "membership.join_approved": {
    label: "Join request approved",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "approved join request from", resource: d.approved_user_email || null };
    },
  },
  "membership.join_rejected": {
    label: "Join request rejected",
    narrative: (log) => {
      const d = log.details || {};
      return { verb: "rejected join request from", resource: d.rejected_user_email || null };
    },
  },
};
