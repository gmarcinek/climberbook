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
const { careStats } = load("components/alternating-care/source/utils/careAnalytics.ts", {
  "./careGroups": careGroups,
});

const days = (subject, from, count, ward) =>
  Array.from({ length: count }, (_, index) => {
    const date = new Date(`${from}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: date.toISOString().slice(0, 10), groupId: `CARE:${subject}${ward ? `~${ward}` : ""}` };
  });

test("care days are counted per caregiver with handovers, streaks and months", () => {
  const events = [...days("self:me", "2026-10-29", 5), ...days("self:me", "2026-11-10", 2)];
  const stats = careStats(events, {
    wardId: null,
    selfId: "self:me",
    fallbackSubject: "other:m",
    from: "2026-01-01",
    to: "2026-12-31",
  });
  // 29.10–11.11: 5 own, 7 gap days of the other parent, 2 own.
  assert.equal(stats.days, 14);
  assert.deepEqual(stats.bySubject, { "self:me": 7, "other:m": 7 });
  assert.equal(stats.handovers, 2);
  assert.deepEqual(stats.longest, { "self:me": 5, "other:m": 7 });
  assert.deepEqual(stats.months, [
    { month: "2026-10", bySubject: { "self:me": 3 } },
    { month: "2026-11", bySubject: { "self:me": 4, "other:m": 7 } },
  ]);
});

test("a ward's own care overrides the shared plan only for that ward", () => {
  const events = [...days("self:me", "2026-11-01", 3), ...days("caregiver:g", "2026-11-02", 1, "pola")];
  const range = { selfId: "self:me", fallbackSubject: "other:m", from: "2026-11-01", to: "2026-11-30" };
  assert.deepEqual(careStats(events, { ...range, wardId: "pola" }).bySubject, {
    "self:me": 2,
    "caregiver:g": 1,
  });
  assert.deepEqual(careStats(events, { ...range, wardId: "zosia" }).bySubject, { "self:me": 3 });
  assert.deepEqual(careStats(events, { ...range, wardId: null }).bySubject, { "self:me": 3 });
});
