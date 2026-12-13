# Design Reference

UI prototypes for VERA. The folder holds a small canonical reference set.
Older one-off design explorations are not kept here; Git history has them.

## Structure

- **`reference/`** — canonical UI prototypes. When CLAUDE.md or a code comment
  says "match the prototype", it points here. Keep this folder small (3-5 files).

## Active reference files

| File | Purpose |
| --- | --- |
| [reference/vera-premium-prototype.html](reference/vera-premium-prototype.html) | Master UI prototype — 1:1 reference for all admin and jury pages. |
| [reference/admin-all-pages.html](reference/admin-all-pages.html) | Admin panel screens in a single HTML for layout comparison. |
| [reference/premium-light-all-screens.html](reference/premium-light-all-screens.html) | Light-mode variant reference. |

Source code that targets a prototype links it by relative path
(`docs/design/reference/vera-premium-prototype.html`), so renaming any of these
files breaks code comments — search before renaming.

## Adding a new mockup

1. **One-off feature exploration** → keep it outside the repo, or delete it
   once the feature ships. Git history keeps any version that was committed.
2. **Replaces or updates a canonical reference** → discuss before editing
   `reference/`. The prototype is the source of truth for many components.
