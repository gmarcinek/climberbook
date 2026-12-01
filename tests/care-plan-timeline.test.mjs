import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import fs from "node:fs";

const load = (path, stubs = {}) => {
  const output = ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", output)((name) => stubs[name], module, module.exports);
  return module.exports;
};

const careGroups = load("components/alternating-care/source/utils/careGroups.ts");
const { careLane, careTurns } = load("components/alternating-care/source/utils/carePlanTimeline.ts", {
  "./careGroups": careGroups,
});

const days = (subject, from, count, ward) =>
  Array.from({ length: count }, (_, index) => {
    const date = new Date(`${from}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: date.toISOString().slice(0, 10), groupId: `CARE:${subject}${ward ? `~${ward}` : ""}` };
  });

const options = { start: "2026-12-01", end: "2026-12-10", selfSubject: "self:me", fallbackSubject: "other:ex" };

test("a ward's individual care overrides the shared plan and gaps fall back to the other parent", () => {
  const events = [...days("self:me", "2026-12-01", 4), ...days("caregiver:gran", "2026-12-03", 2, "kid")];
  assert.deepEqual(
    careLane(events, { ...options, wardId: "kid" }).map(({ subject, from, to }) => [subject, from, to]),
    [
      ["self:me", "2026-12-01", "2026-12-02"],
      ["caregiver:gran", "2026-12-03", "2026-12-04"],
      ["other:ex", "2026-12-05", "2026-12-10"],
    ],
  );
  assert.deepEqual(
    careLane(events, { ...options, wardId: null }).map(({ subject, days }) => [subject, days]),
    [["self:me", 4], ["other:ex", 6]],
  );
});

test("turns skip unplanned gaps, which break the handover chain", () => {
  const events = [
    ...days("self:me", "2026-12-01", 3),
    ...days("caregiver:gran", "2026-12-04", 2, "b"),
    ...days("other:ex", "2026-12-06", 3),
  ];
  const lane = (wardId) => ({ wardId, segments: careLane(events, { ...options, wardId }) });
  assert.deepEqual(
    careTurns([lane("a"), lane("b")], "2026-12-04").map(({ subject, from, to, previous, next, wardIds }) => [
      subject,
      from,
      to,
      previous,
      next,
      wardIds,
    ]),
    [
      ["caregiver:gran", "2026-12-04", "2026-12-05", "self:me", "other:ex", ["b"]],
      ["other:ex", "2026-12-06", "2026-12-08", null, null, ["a"]],
      ["other:ex", "2026-12-06", "2026-12-08", "caregiver:gran", null, ["b"]],
    ],
  );
});
