import { expect } from "vitest";
import { qaTest } from "@/test/qaTest";
import { parseProjectsCsv, parseJurorsCsv } from "../csvParser";

const csv = (text) => new File([text], "import.csv", { type: "text/csv" });

async function expectEmptyPreview(parse) {
  expect(await parse(csv(""))).toMatchObject({
    rows: [],
    stats: { valid: 0, duplicate: 0, error: 0, total: 0 },
    warningMessage: null,
  });
}

qaTest("admin.utils.01", async () => {
  const preview = await parseProjectsCsv(csv(
    'title,members,advisor\n"Signals, Systems","Ada, Ece",Deniz\n,Ali,Can'
  ));
  expect(preview.rows).toMatchObject([
    { rowNum: 2, title: "Signals, Systems", members: "Ada, Ece", advisor: "Deniz", status: "ok" },
    { rowNum: 3, members: "Ali", advisor: "Can", status: "err", statusLabel: "Missing title" },
  ]);
  expect(preview.stats).toEqual({ valid: 1, duplicate: 0, error: 1, total: 2 });
  await expectEmptyPreview(parseProjectsCsv);
});

qaTest("admin.utils.02", async () => {
  const preview = await parseJurorsCsv(csv(
    'name;affiliation;email\n"Doe, Jane";"EE; CS";jane@example.org\n;EE;other@example.org'
  ));
  expect(preview.rows).toMatchObject([
    { rowNum: 2, juror_name: "Doe, Jane", affiliation: "EE; CS", email: "jane@example.org", status: "ok" },
    { rowNum: 3, affiliation: "EE", email: "other@example.org", status: "err", statusLabel: "No name" },
  ]);
  expect(preview.stats).toEqual({ valid: 1, duplicate: 0, error: 1, total: 2 });
  await expectEmptyPreview(parseJurorsCsv);
});
