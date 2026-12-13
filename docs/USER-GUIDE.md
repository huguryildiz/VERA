# VERA User Guide

VERA is a jury evaluation platform for capstone projects. Admins set up an evaluation period with a rubric, projects and jurors. Jurors score the projects from any device on jury day. VERA then produces rankings, outcome-attainment analytics for accreditation (MÜDEK, ABET or a custom framework) and a tamper-evident audit log.

This guide walks through the admin screens first and the juror flow second. The screenshots come from the demo environment and are captured by Playwright. Run `npm run screenshots` to regenerate them.

For how the system works underneath, see [DESIGN.md](DESIGN.md).

---

## Part 1: Admin

### 1. Overview

![Live overview dashboard during an active evaluation day](tutorials/_images/admin/01-overview.png)

The Overview is the dashboard for a live jury day. It shows how many jurors are scoring, how many projects are fully evaluated and which jurors have submitted. It refreshes on its own through Supabase Realtime, so no page reload is needed. Background tabs defer updates until you return. The jury screen also rechecks editing permissions when it becomes visible.

### 2. Setup wizard

![Setup wizard shown after an organization is created](tutorials/_images/admin/02-setup-wizard.png)

A new admin is guided through a step-by-step setup wizard. It covers the organization profile, the first evaluation period, rubric criteria, outcome mapping and projects. A stepper at the top shows the current step.

### 3. Periods

![Periods list page](tutorials/_images/admin/03-periods.png)

An evaluation period is one jury cycle, for example one term. Each period has its own rubric, outcomes, projects and jurors, so data from different terms never mixes.

Each row shows the period state:

| State | Meaning |
| --- | --- |
| Draft | Being set up. Shown as ready or incomplete, depending on whether setup is complete. |
| Published | The rubric is frozen and jurors can enter. No scores yet. |
| Live | Published, and scores have started to arrive. |
| Closed | Scoring is over. |

Publishing freezes the rubric, so every juror scores against the same criteria. See [Period lifecycle](DESIGN.md#5-period-lifecycle) for the exact rules.

### 4. Period actions

![Period row actions menu](tutorials/_images/admin/04-period-actions.png)

Each period row has an actions menu. From it the admin edits, publishes, closes, exports or duplicates a period. Every state change is written to the audit log (screen 13).

### 5. Criteria

![Criteria editor](tutorials/_images/admin/05-criteria.png)

The Criteria page builds the scoring rubric. Each criterion has a name, a maximum score and a set of rubric bands, which are score ranges with labels that guide the juror. The maximum scores of all criteria must add up to 100. A bar shows the current total, and the rubric cannot be saved until the total is exactly 100. Band coverage is checked for gaps and overlaps.

### 6. Outcomes

![Outcomes mapping page](tutorials/_images/admin/06-outcomes.png)

The Outcomes page maps each criterion to one or more accreditation outcomes. Each mapping is direct or indirect. VERA uses these mappings to compute outcome attainment (screen 12). Criteria without a mapping are flagged.

### 7. Projects

![Projects list page](tutorials/_images/admin/07-projects.png)

The Projects page lists the projects of the current period with title, team members and advisor. Jurors see the same data on their scoring screen. Projects can be added one by one or imported from a CSV file.

### 8. Jurors

![Jurors roster page](tutorials/_images/admin/08-jurors.png)

The Jurors page lists the evaluators of the current period with name, affiliation and progress (not started, in progress or submitted). Jurors can also be imported from CSV. A juror needs no account or institutional e-mail: they enter with an entry token and a PIN (see Part 2).

### 9. Entry control

![Entry control page with token generation panel](tutorials/_images/admin/09-entry-control.png)

An entry token is a link, also shown as a QR code, that lets jurors into the period. A period has one active token at a time. The admin generates it here and can revoke it at any time. Generating a new token revokes the previous one, so the new link must go to every juror. A token expires after a set time. A super-admin sets that time in the security policy. A revoked token denies entry at once, and the juror sees a clear message. Token creation and revocation go to the audit log.

### 10. Heatmap

![Live scoring heatmap during evaluation day](tutorials/_images/admin/10-heatmap.png)

The Heatmap shows every (juror, project) pair as a cell colored by score. Empty cells show who has not yet scored which project. Outliers stand out before scores are final. The heatmap is read-only.

### 11. Rankings

![Rankings table](tutorials/_images/admin/11-rankings.png)

The Rankings page lists each project with its average score and rank. Its Export button opens the export panel (screen 14) for the current view.

### 12. Analytics: outcome attainment

![Outcome attainment analytics chart](tutorials/_images/admin/12-analytics.png)

The Analytics page turns scores into outcome-attainment rates for the accreditation report. For each outcome it shows the share of evaluations that reached the attainment threshold. One evaluation is one juror's scores for one project. The threshold is set per framework on the Outcomes page. The trend charts across periods use a fixed threshold instead, so their numbers can differ from the current-period view. The outcome set follows the framework attached to the period. See [Framework outcomes and scoring](DESIGN.md#6-framework-outcomes-and-scoring).

### 13. Audit log

![Audit log page with KPI strip and event table](tutorials/_images/admin/13-audit-log.png)

The audit log records every significant action: rubric changes, period state changes, token creation and revocation, score submissions and settings edits. Each row has a time, an actor, an action and the details of the change. The rows are hash-chained. The hash covers key fields of each row. Changing those fields, or deleting a row from the middle of the log, breaks the chain and shows up when the chain is verified. Changes to other fields, or loss of the newest rows, show up only against an external copy of the log. See [Audit system](DESIGN.md#9-audit-system).

### 14. Export

![Export panel open over the rankings table](tutorials/_images/admin/14-export.png)

The export panel writes the current view to a file (Excel, CSV or PDF). The export respects the active filters and covers only the selected period. Excel cells hold numbers, not text, so formulas and pivot tables work. Turkish characters are kept.

---

## Part 2: Juror

A juror needs no account, no institutional e-mail and no app. They only need the entry link or QR code from the admin. Steps 6 and 7 show both desktop and phone layouts.

### 1. Arrival

![QR lock-in animation confirming access](tutorials/_images/jury/01-arrival.png)

When a juror opens the entry link, VERA shows a short animation that confirms the token is valid. It moves on by itself after a moment; a tap skips it.

### 2. Identity

![Identity form where the juror enters name and affiliation](tutorials/_images/jury/02-identity.png)

The juror enters their name and affiliation, which are required, and can add an e-mail address. The name and affiliation label the juror's scores in the admin views and exports. A returning juror is matched to their existing record only when both the name and the affiliation match what they entered before. A different spelling of either creates a new juror record.

### 3. PIN entry

![PIN entry screen for a returning juror](tutorials/_images/jury/03-pin.png)

A returning juror is asked for their PIN. The correct PIN restores the session where they left off. Too many wrong attempts lock the juror out for a cool-down period. The attempt limit and the cool-down are security-policy settings. The lockout is written to the audit log.

If a juror is sure the PIN is right but it is still rejected, they should stop and ask the admin instead of trying again. Before resetting a PIN, the admin checks that the period, the organization and the juror record all belong to that person.

### 4. PIN reveal

![PIN reveal screen where a new juror sees their PIN](tutorials/_images/jury/04-pin-reveal.png)

A first-time juror is shown their PIN after the identity step. The PIN is created on the server. The juror should note it down, because it is their credential for the rest of the period.

### 5. Progress

![Project list with evaluation status](tutorials/_images/jury/05-progress.png)

The progress screen is the juror's home page. It lists every project with its status (not started, in progress or done) and shows how far the juror has come. From here the juror opens each project's scoring form.

### 6. Evaluate

Desktop:

![Scoring form for one project, desktop](tutorials/_images/jury/06-evaluate.png)

Phone, portrait:

![Scoring form for one project, phone portrait](tutorials/_images/jury/06-evaluate-mobile.png)

The scoring form shows one project at a time, one row per criterion, in the order the admin set. The juror enters a score for each criterion; the rubric bands guide the choice. A running total updates as they go. The form saves automatically, so partial work is not lost. On a phone the criteria stack vertically with large touch targets.

### 7. Complete

Desktop:

![Evaluation complete, all criteria scored](tutorials/_images/jury/07-complete.png)

Phone, portrait:

![Evaluation complete, phone portrait](tutorials/_images/jury/07-complete-mobile.png)

Final submission becomes available only when every criterion of every project has a score. After submission the scores are locked on the server. A juror can change them again only if an admin opens an edit window for them. The juror then sees a completion screen.
