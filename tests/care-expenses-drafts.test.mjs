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
const { emptyExpenseDraft, expensePayloads, summarizeExpenses, validateExpenseDrafts } =
  module.exports;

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

const expense = (overrides) => ({
  id: Math.random().toString(36),
  groupId: null,
  photoId: null,
  date: "2026-11-10",
  time: null,
  amount: 100,
  currency: "PLN",
  name: "",
  description: "",
  payer: null,
  wardIds: [],
  kind: "expense",
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
});

test("the month summary splits shared expenses and keeps alimony apart", () => {
  const summary = summarizeExpenses(
    [
      expense({ amount: 90, wardIds: ["ward-a", "ward-b"], payer: "self:1" }),
      // Dated by its event.
      expense({ date: null, groupId: "g1", amount: 10, wardIds: ["ward-a"] }),
      expense({ kind: "alimony", amount: 800, photoId: "p1" }),
      expense({ kind: "alimony", amount: 200 }),
      expense({ date: "2026-12-01", amount: 999 }),
    ],
    new Map([["g1", "2026-11-03"]]),
    "2026-11",
  );
  assert.deepEqual(summary.monthTotals, { PLN: 100 });
  assert.deepEqual(summary.byBeneficiary, { "ward-a": { PLN: 55 }, "ward-b": { PLN: 45 } });
  assert.deepEqual(summary.byPayer, { "self:1": { PLN: 90 }, "": { PLN: 10 } });
  assert.deepEqual(summary.alimony, { confirmed: { PLN: 800 }, declared: { PLN: 200 } });
  assert.equal(summary.entries.length, 4);
});

test("the average counts months from the first one with data", () => {
  const summary = summarizeExpenses(
    [
      expense({ date: "2026-09-15", amount: 300 }),
      expense({ date: "2026-11-02", amount: 60 }),
      expense({ date: "2025-01-01", amount: 5000 }),
    ],
    new Map(),
    "2026-11",
  );
  assert.equal(summary.averageMonths, 3);
  assert.deepEqual(summary.averageTotals, { PLN: 120 });
});
test("recurring entries are planned before their day and flagged after it", () => {
  const { expenseStatus } = module.exports;
  const entry = { photoId: null, kind: "expense", seriesId: "s1", date: "2026-12-10", day: "2026-12-10" };
  assert.equal(expenseStatus(entry, "2026-12-01"), "planned");
  assert.equal(expenseStatus(entry, "2026-12-10"), "planned");
  assert.equal(expenseStatus(entry, "2026-12-11"), "unconfirmed");
  assert.equal(expenseStatus({ ...entry, photoId: "p1" }, "2026-12-20"), "confirmed");
  // A one-off expense needs no proof.
  assert.equal(expenseStatus({ ...entry, seriesId: null }, "2026-12-20"), null);
  assert.equal(expenseStatus({ ...entry, seriesId: null, kind: "alimony" }, "2026-12-20"), "unconfirmed");
});

test("confirmed alimony is purple, overdue red, planned grey", () => {
  const { expenseColor } = module.exports;
  const alimony = { photoId: "p1", kind: "alimony", seriesId: "s1", date: "2026-11-18", day: "2026-11-18" };
  assert.equal(expenseColor(alimony, "2026-12-01"), "#6a4c93");
  assert.equal(expenseColor({ ...alimony, photoId: null }, "2026-12-01"), "#c62828");
  assert.equal(expenseColor({ ...alimony, photoId: null }, "2026-11-01"), "#78909c");
  assert.equal(expenseColor({ ...alimony, kind: "expense", seriesId: null, photoId: null }, "2026-12-01"), null);
});

test("incoming money gets a plus, outgoing a minus, a declaration confirms", () => {
  const { formatSignedAmount, expenseStatus } = module.exports;
  const base = { amount: 1000, currency: "PLN", kind: "alimony" };
  assert.match(formatSignedAmount({ ...base, payer: "other:m", recipient: "self:me" }, "self:me", "pl"), /^\+1/);
  assert.match(formatSignedAmount({ ...base, payer: "self:me", recipient: "other:m" }, "self:me", "pl"), /^−1/);
  assert.match(formatSignedAmount({ ...base, kind: "expense", payer: null, recipient: null }, "self:me", "pl"), /^−1/);
  assert.match(formatSignedAmount({ ...base, payer: "other:m", recipient: "text:Fundusz" }, "self:me", "pl"), /^1/);
  const incoming = { photoId: null, kind: "alimony", seriesId: "s", date: "2026-11-10", day: "2026-11-10" };
  assert.equal(expenseStatus({ ...incoming, confirmedAt: "2026-12-01T02:00:00Z" }, "2026-12-01"), "confirmed");
});

test("an entry can be confirmed from one month before its day; past confirmed alimony is locked", () => {
  const { confirmableFrom, isLockedExpense } = module.exports;
  assert.equal(confirmableFrom("2027-01-18"), "2026-12-18");
  assert.equal(confirmableFrom("2027-03-31"), "2027-02-28");
  const alimony = { kind: "alimony", photoId: "p", confirmedAt: null, date: "2026-10-18", day: "2026-10-18" };
  assert.equal(isLockedExpense(alimony, "2026-12-01"), true);
  assert.equal(isLockedExpense({ ...alimony, photoId: null }, "2026-12-01"), false);
  assert.equal(isLockedExpense({ ...alimony, kind: "expense" }, "2026-12-01"), false);
});

test("a series keeps its day and clamps it to short months", () => {
  const { draftToSeries, seriesEntryDate, seriesCount } = module.exports;
  const series = draftToSeries(draft({ date: "2026-11-30", name: "Ubezpieczenie", amount: "285" }), 9);
  assert.equal(series.dayOfMonth, 30);
  assert.equal(series.startMonth, "2026-11");
  assert.equal(series.endMonth, "2027-07");
  assert.equal(seriesCount(series), 9);
  assert.equal(seriesEntryDate("2027-02", 30), "2027-02-28");
  assert.equal(draftToSeries(draft({ date: "2026-11-05" }), null).endMonth, null);
});

test("alimony needs a child", () => {
  assert.match(validateExpenseDrafts([draft({ kind: "alimony", wardIds: [] })], false), /dziecko/);
  assert.match(
    validateExpenseDrafts([draft({ kind: "alimony", wardIds: ["self:me"] })], false),
    /dziecko/,
  );
  assert.equal(validateExpenseDrafts([draft({ kind: "alimony", wardIds: ["ward-1"] })], false), null);
});

test("the statement groups by month and day, newest first, alimony apart", () => {
  const { groupExpensesByMonth } = module.exports;
  const base = { currency: "PLN", time: null, groupId: null };
  const months = groupExpensesByMonth([
    { ...base, id: "a", date: "2026-11-02", amount: 30, kind: "expense" },
    { ...base, id: "b", date: "2026-11-20", amount: 60, kind: "expense" },
    { ...base, id: "c", date: "2026-11-20", amount: 500, kind: "alimony", recipient: "other:x" },
    { ...base, id: "f", date: "2026-11-10", amount: 700, kind: "alimony", recipient: "self:me" },
    { ...base, id: "d", date: null, day: "2026-10-05", amount: 10, kind: "expense" },
    { ...base, id: "e", date: null, day: null, amount: 99, kind: "expense" },
  ], "self:me");
  assert.deepEqual(months.map((month) => month.month), ["2026-11", "2026-10"]);
  assert.deepEqual(months[0].totals, { PLN: 90 });
  assert.deepEqual(months[0].alimonyPaid, { PLN: 500 });
  assert.deepEqual(months[0].alimonyReceived, { PLN: 700 });
  assert.deepEqual(months[0].dailyAverage, { PLN: 3 });
  assert.deepEqual(months[0].days.map((day) => day.day), ["2026-11-20", "2026-11-10", "2026-11-02"]);
});

test("the balance splits shared costs per ward, keeps general costs apart and adds income", () => {
  const { balanceByWard } = module.exports;
  const rows = balanceByWard(
    [
      expense({ amount: 90, wardIds: ["ward-a", "ward-b"] }),
      // Own share of a shared cost goes to the general row.
      expense({ amount: 30, wardIds: ["ward-a", "self:me"] }),
      expense({ amount: 1200, name: "Czynsz" }),
      expense({ kind: "alimony", amount: 1000, payer: "self:me", recipient: "other:m", wardIds: ["ward-a"] }),
      expense({ kind: "alimony", amount: 1000, payer: "other:m", recipient: "self:me", wardIds: ["ward-b"] }),
      expense({ date: "2026-12-05", amount: 999, wardIds: ["ward-a"] }),
    ],
    { selfId: "self:me", wardIds: ["ward-a", "ward-b"], from: "2026-11-01", to: "2026-11-30" },
  );
  const [total, wardA, wardB, general] = rows;
  assert.deepEqual(total.expenses, { PLN: 1320 });
  assert.deepEqual(total.balance, { PLN: -1320 });
  assert.deepEqual(wardA.balance, { PLN: -1060 });
  assert.deepEqual(wardB.alimonyReceived, { PLN: 1000 });
  assert.deepEqual(wardB.balance, { PLN: 955 });
  assert.deepEqual(general.expenses, { PLN: 1215 });
});

test("the monthly trend averages outlay over 3 and 12 months from the first data month", () => {
  const { monthlyTrend, shiftMonth } = module.exports;
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2025-12", 2), "2026-02");
  const points = monthlyTrend(
    [
      expense({ date: "2026-09-05", amount: 300 }),
      expense({ date: "2026-10-05", amount: 600 }),
      expense({ date: "2026-11-05", kind: "alimony", amount: 900, payer: "self:me", recipient: "other:m" }),
      expense({ date: "2026-11-06", kind: "alimony", amount: 500, payer: "other:m", recipient: "self:me" }),
      expense({ date: "2026-11-07", amount: 10, currency: "EUR" }),
    ],
    { selfId: "self:me", endMonth: "2026-11", months: 4, currency: "PLN" },
  );
  assert.deepEqual(points.map((point) => point.month), ["2026-08", "2026-09", "2026-10", "2026-11"]);
  const [august, september, , november] = points;
  assert.equal(august.rolling3, 0);
  assert.equal(september.rolling3, 300);
  assert.equal(november.outlay, 900);
  assert.equal(november.alimonyReceived, 500);
  assert.equal(november.rolling3, 600);
  assert.equal(november.rolling12, 600);
});

test("the breakdown sums expenses by category, payer and beneficiary", () => {
  const { expenseBreakdown } = module.exports;
  const entries = [
    expense({ amount: 90, category: "groceries", payer: "self:me", wardIds: ["a", "b"] }),
    expense({ amount: 10, category: "", wardIds: ["a"] }),
    expense({ kind: "alimony", amount: 1000 }),
  ];
  const range = { from: "2026-11-01", to: "2026-11-30", currency: "PLN" };
  assert.deepEqual(expenseBreakdown(entries, { ...range, by: "category" }), [
    { key: "groceries", amount: 90 },
    { key: "other", amount: 10 },
  ]);
  assert.deepEqual(expenseBreakdown(entries, { ...range, by: "payer" }), [
    { key: "self:me", amount: 90 },
    { key: "", amount: 10 },
  ]);
  assert.deepEqual(expenseBreakdown(entries, { ...range, by: "beneficiary" }), [
    { key: "a", amount: 55 },
    { key: "b", amount: 45 },
  ]);
});

test("a plan cancelled from today keeps the entries already due", () => {
  const { seriesEndFromToday, isSeriesActive } = module.exports;
  const plan = { startMonth: "2026-02", endMonth: "2030-07", dayOfMonth: 18 };
  assert.equal(seriesEndFromToday(plan, "2026-12-01"), "2026-11");
  assert.equal(seriesEndFromToday(plan, "2026-12-18"), "2026-12");
  assert.equal(seriesEndFromToday({ ...plan, startMonth: "2027-01" }, "2026-12-01"), null);
  assert.equal(seriesEndFromToday({ ...plan, endMonth: "2026-06" }, "2026-12-20"), "2026-06");
  assert.equal(isSeriesActive({ endMonth: "2026-11" }, "2026-12-01"), false);
  assert.equal(isSeriesActive({ endMonth: null }, "2026-12-01"), true);
});

test("search ignores case and diacritics and needs every word", () => {
  const { matchesSearch } = module.exports;
  const text = "Czynsz Wólczyńska 69b/88 · Czynsz · Pola, Zosia · −1085,88 zł · 5 listopada 2026";
  assert.equal(matchesSearch(text, "wolczynska"), true);
  assert.equal(matchesSearch(text, "CZYNSZ zosia 1085"), true);
  assert.equal(matchesSearch(text, "zl listopad"), true);
  assert.equal(matchesSearch(text, "czynsz grudzien"), false);
  assert.equal(matchesSearch(text, "  "), true);
});
