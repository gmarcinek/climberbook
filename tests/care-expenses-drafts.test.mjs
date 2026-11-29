import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import fs from "node:fs";

const source = fs.readFileSync(
  "components/alternating-care/source/utils/careExpenses.ts",
  "utf8",
);
const output = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const stubs = {
  react: { useMemo: (factory) => factory() },
  "@app/AppContext": { useAppContext: () => ({}) },
  "./useCaregiverColors": { useCaregivers: () => [] },
  "./useOtherParent": { otherParentSubjectId: () => "", useOtherParent: () => ({}) },
};
const module = { exports: {} };
new Function("require", "module", "exports", output)(
  (name) => stubs[name],
  module,
  module.exports,
);
const { emptyExpenseDraft, expensePayloads, validateExpenseDrafts } = module.exports;

const draft = (overrides) =>
  emptyExpenseDraft({ date: "2026-11-20", amount: "12,50", ...overrides });

test("an expense on the event has no own date", () => {
  const [payload] = expensePayloads([draft({ dateMode: "event" })], {
    groupId: "group-1",
    fallbackDate: "2026-11-01",
  });
  assert.equal(payload.groupId, "group-1");
  assert.equal(payload.date, null);
  assert.equal(payload.time, null);
  assert.equal(payload.amount, 12.5);
});

test("an event-dated expense without an event falls back to the given date", () => {
  const [payload] = expensePayloads([draft({ dateMode: "event", date: "" })], {
    groupId: null,
    fallbackDate: "2026-11-01",
  });
  assert.equal(payload.groupId, null);
  assert.equal(payload.date, "2026-11-01");
});

test("date and time modes keep the expense's own date and hour", () => {
  const [dated, timed] = expensePayloads(
    [draft({ dateMode: "date", time: "10:00" }), draft({ dateMode: "datetime", time: "09:45" })],
    { groupId: "group-1", fallbackDate: "2026-11-01" },
  );
  assert.deepEqual([dated.date, dated.time, dated.groupId], ["2026-11-20", null, "group-1"]);
  assert.deepEqual([timed.date, timed.time], ["2026-11-20", 585]);
});

test("blank rows are skipped and invalid ones are reported", () => {
  assert.equal(
    expensePayloads([draft({ amount: "", name: " " })], { groupId: null, fallbackDate: "2026-11-01" })
      .length,
    0,
  );
  assert.equal(validateExpenseDrafts([draft({ amount: "", name: "" })], false), null);
  assert.match(validateExpenseDrafts([draft({ amount: "abc", name: "Buty" })], false), /kwotę/);
  assert.match(
    validateExpenseDrafts([draft({ dateMode: "datetime", time: "" })], false),
    /godzinę/,
  );
});
