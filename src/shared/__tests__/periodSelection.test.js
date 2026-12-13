import { expect } from "vitest";
import { qaTest } from "@/test/qaTest";
import { pickDefaultPeriod } from "@/shared/periodSelection";

const draft = { id: "draft", is_locked: false };
const open = { id: "open", is_locked: true, activated_at: "2026-01-01", created_at: "2025-12-01" };
const closed = { ...open, id: "closed", activated_at: "2026-02-01", closed_at: "2026-03-01" };

qaTest("shared.periodSelection.01", () => {
  expect(pickDefaultPeriod([])).toBeNull();
  expect(pickDefaultPeriod(null)).toBeNull();
  expect(pickDefaultPeriod([draft, closed, open])).toBe(open);
  expect(pickDefaultPeriod([draft, closed])).toBe(closed);
  expect(pickDefaultPeriod([draft, { id: "later", created_at: "2026-04-01" }])).toBe(draft);
});

qaTest("shared.periodSelection.02", () => {
  for (const period of [open, closed]) {
    const older = { ...period, id: "older", activated_at: "2025-12-15", created_at: "2025-12-12" };
    const recent = { ...period, id: "recent", created_at: "2025-12-02" };
    const tied = { ...recent, id: "tied" };
    expect(pickDefaultPeriod([older, period])).toBe(period);
    expect(pickDefaultPeriod([period, recent])).toBe(recent);
    expect(pickDefaultPeriod([recent, tied])).toBe(recent);
    expect(pickDefaultPeriod([tied, recent])).toBe(tied);
  }
});
