import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALLOWED_CATEGORIES,
  MAX_AMOUNT,
  MAX_DESTINATION_LENGTH,
  MAX_LABEL_LENGTH,
  balanceSummary,
  cloneState,
  currentUser,
  exportTransactionsCsv,
  exportTransactionsJson,
  filterTransactions,
  findTransactionById,
  groupTransactionsByMonth,
  groupTransactionsByWeek,
  importTransactionsFromCsv,
  listTransfers,
  listUsedCategories,
  loadState,
  login,
  logout,
  MAX_PAGE_SIZE,
  normalizeCategory,
  paginateTransactions,
  parseImportCsv,
  postTransaction,
  recentTransactions,
  reconcileLedgerBalance,
  resetDemoState,
  reverseTransaction,
  roundMoney,
  runningBalances,
  sortTransactions,
  summarizeTransactions,
  tallyByCategory,
  transfer,
} from "../js/store.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function freshState() {
  globalThis.localStorage = memoryStorage();
  return loadState();
}

test("loadState returns defaults and recovers from corrupt JSON", () => {
  globalThis.localStorage = memoryStorage();
  const a = loadState();
  assert.equal(a.session, null);
  assert.ok(a.users.demo);

  localStorage.setItem("ops-ledger-v1", "{not-json");
  const b = loadState();
  assert.equal(b.users.demo.name, "Demo Operator");
});

test("loadState validates and normalizes persisted state", () => {
  globalThis.localStorage = memoryStorage();
  localStorage.setItem(
    "ops-ledger-v1",
    JSON.stringify({
      session: { username: "operator", name: "<stale>" },
      users: {
        operator: {
          password: "secret",
          name: "Operator",
          balance: 12.345,
          transactions: [
            {
              id: "valid",
              date: "2026-09-10",
              label: "Credit",
              amount: 1.236,
              type: "debit",
              destination: "  AP-22  ",
            },
            { id: "zero", date: "2026-09-10", label: "Dust", amount: 0.001 },
            { id: "bad-date", date: "2026-02-30", label: "Invalid", amount: 10 },
          ],
        },
        broken: { password: "x" },
      },
    }),
  );

  const state = loadState();
  assert.deepEqual(state.session, { username: "operator", name: "Operator" });
  assert.equal(state.users.operator.balance, 12.35);
  assert.equal(state.users.operator.transactions.length, 1);
  assert.equal(state.users.operator.transactions[0].amount, 1.24);
  assert.equal(state.users.operator.transactions[0].type, "credit");
  assert.equal(state.users.operator.transactions[0].destination, "AP-22");
  assert.equal(state.users.broken, undefined);
});

test("loadState falls back when persisted shape has no valid users", () => {
  globalThis.localStorage = memoryStorage();
  localStorage.setItem("ops-ledger-v1", JSON.stringify({ session: {}, users: [] }));
  assert.equal(loadState().users.demo.name, "Demo Operator");
});

test("loadState drops oversized labels amounts and destinations", () => {
  globalThis.localStorage = memoryStorage();
  localStorage.setItem(
    "ops-ledger-v1",
    JSON.stringify({
      session: null,
      users: {
        operator: {
          password: "secret",
          name: "Operator",
          balance: 100,
          transactions: [
            {
              id: "ok",
              date: "2026-09-10",
              label: "Within limits",
              amount: 12.5,
            },
            {
              id: "long-label",
              date: "2026-09-10",
              label: "x".repeat(MAX_LABEL_LENGTH + 1),
              amount: 5,
            },
            {
              id: "huge-amount",
              date: "2026-09-10",
              label: "Too large",
              amount: MAX_AMOUNT + 1,
            },
            {
              id: "long-dest",
              date: "2026-09-10",
              label: "Transfer",
              amount: -5,
              destination: "D".repeat(MAX_DESTINATION_LENGTH + 1),
            },
          ],
        },
      },
    }),
  );

  const state = loadState();
  assert.equal(state.users.operator.transactions.length, 1);
  assert.equal(state.users.operator.transactions[0].id, "ok");
});

test("resetDemoState restores opening demo data and clears session", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  postTransaction(state, { amount: 15, label: "Temp credit" });
  assert.notEqual(currentUser(state).balance, 12500.5);

  const reset = resetDemoState();
  assert.equal(reset.session, null);
  assert.equal(reset.users.demo.balance, 12500.5);
  assert.equal(reset.users.demo.transactions.length, 3);
  assert.equal(loadState().users.demo.transactions[0].label, "Opening balance");
});

test("login logout and currentUser", () => {
  const state = freshState();
  assert.equal(login(state, "demo", "wrong").ok, false);
  assert.equal(login(state, "demo", "ledger123").ok, true);
  assert.equal(currentUser(state).name, "Demo Operator");
  logout(state);
  assert.equal(currentUser(state), null);
});

test("login trims username before lookup", () => {
  const state = freshState();
  assert.equal(login(state, "  demo  ", "ledger123").ok, true);
  assert.equal(state.session.username, "demo");
});

test("cloneState returns an isolated deep copy of ledger state", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const snapshot = cloneState(state);
  assert.notEqual(snapshot, state);
  assert.notEqual(snapshot.users.demo, state.users.demo);
  assert.deepEqual(snapshot, state);

  snapshot.users.demo.balance = 1;
  snapshot.users.demo.transactions[0].label = "changed";
  snapshot.session.username = "other";
  assert.equal(state.users.demo.balance, 12500.5);
  assert.equal(state.users.demo.transactions[0].label, "Opening balance");
  assert.equal(state.session.username, "demo");

  assert.deepEqual(cloneState(null), { session: null, users: {} });
});

test("postTransaction credits and debits with balance updates", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const before = currentUser(state).balance;

  const credit = postTransaction(state, { amount: 100, label: "Bonus" });
  assert.equal(credit.ok, true);
  assert.equal(credit.transaction.type, "credit");
  assert.equal(currentUser(state).balance, Number((before + 100).toFixed(2)));

  const debit = postTransaction(state, { amount: -40, label: "Fee" });
  assert.equal(debit.ok, true);
  assert.equal(debit.transaction.type, "debit");
  assert.equal(currentUser(state).transactions[0].label, "Fee");
});

test("postTransaction records dated credit and debit adjustments", () => {
  const state = freshState();
  login(state, "demo", "ledger123");

  const credit = postTransaction(state, {
    amount: 25.5,
    label: "Inventory correction",
    date: "2026-09-12",
  });
  const debit = postTransaction(state, {
    amount: -7.25,
    label: "Bank fee correction",
    date: "2026-09-13",
  });

  assert.equal(credit.transaction.type, "credit");
  assert.equal(credit.transaction.date, "2026-09-12");
  assert.equal(debit.transaction.type, "debit");
  assert.equal(debit.transaction.date, "2026-09-13");
});

test("postTransaction rejects invalid entries", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const count = currentUser(state).transactions.length;
  assert.equal(postTransaction(state, { amount: 0, label: "x" }).ok, false);
  assert.equal(postTransaction(state, { amount: 0.004, label: "dust" }).ok, false);
  assert.equal(postTransaction(state, { amount: 10, label: "  " }).ok, false);
  assert.equal(postTransaction(state, { amount: 10, label: "x", date: "2026-02-30" }).ok, false);
  assert.equal(postTransaction(state, { amount: 10, label: "x", date: "09/10/2026" }).ok, false);
  assert.equal(currentUser(state).transactions.length, count);
});

test("postTransaction rejects oversized labels and amounts", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const count = currentUser(state).transactions.length;

  const longLabel = postTransaction(state, {
    amount: 10,
    label: "L".repeat(MAX_LABEL_LENGTH + 1),
  });
  assert.equal(longLabel.ok, false);
  assert.match(longLabel.error, /at most 120/);

  const hugeAmount = postTransaction(state, {
    amount: MAX_AMOUNT + 0.01,
    label: "Cap",
  });
  assert.equal(hugeAmount.ok, false);
  assert.match(hugeAmount.error, /at most/);

  assert.equal(currentUser(state).transactions.length, count);
});

test("transfer requires destination and sufficient funds", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  assert.equal(transfer(state, { to: "", amount: 10 }).ok, false);
  assert.equal(transfer(state, { to: "AP-1", amount: 999999 }).ok, false);
  const ok = transfer(state, { to: "AP-1", amount: 10, note: "Pay vendor" });
  assert.equal(ok.ok, true);
  assert.equal(currentUser(state).transactions[0].type, "debit");
  assert.equal(currentUser(state).transactions[0].destination, "AP-1");
  assert.equal(transfer(state, { to: "AP-1", amount: 0.004 }).ok, false);
});

test("transfer rejects oversized destination and note", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const longDest = transfer(state, {
    to: "D".repeat(MAX_DESTINATION_LENGTH + 1),
    amount: 10,
  });
  assert.equal(longDest.ok, false);
  assert.match(longDest.error, /Destination must be at most/);

  const longNote = transfer(state, {
    to: "AP-1",
    amount: 10,
    note: "N".repeat(MAX_LABEL_LENGTH + 1),
  });
  assert.equal(longNote.ok, false);
  assert.match(longNote.error, /Note must be at most/);
});

test("transfer accepts an explicit date and tags category transfer", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const result = transfer(state, {
    to: "AP-77",
    amount: 12.5,
    note: "Scheduled pay",
    date: "2026-09-20",
  });
  assert.equal(result.ok, true);
  assert.equal(result.transaction.date, "2026-09-20");
  assert.equal(result.transaction.category, "transfer");
  assert.equal(result.transaction.destination, "AP-77");

  const badDate = transfer(state, {
    to: "AP-77",
    amount: 1,
    date: "2026-02-30",
  });
  assert.equal(badDate.ok, false);
  assert.match(badDate.error, /valid date/);
});

test("filterTransactions supports text type and date range", () => {
  const txs = [
    { date: "2026-08-01", label: "Opening balance", type: "credit", amount: 1 },
    { date: "2026-08-03", label: "Vendor payment", type: "debit", amount: -1 },
    { date: "2026-08-05", label: "Client remittance", type: "credit", amount: 2 },
  ];
  assert.equal(filterTransactions(txs, { query: "vendor" }).length, 1);
  assert.equal(filterTransactions(txs, { type: "credit" }).length, 2);
  assert.equal(filterTransactions(txs, { from: "2026-08-03", to: "2026-08-04" }).length, 1);
  assert.equal(filterTransactions(txs, { query: "client", type: "credit" }).length, 1);
});

test("filterTransactions search matches destination and category", () => {
  const txs = [
    { date: "2026-08-01", label: "Pay vendor", type: "debit", amount: -1, destination: "AP-8841" },
    { date: "2026-08-02", label: "Bonus", type: "credit", amount: 2, category: "payroll" },
    { date: "2026-08-03", label: "Opening", type: "credit", amount: 3 },
  ];
  assert.equal(filterTransactions(txs, { query: "ap-88" }).length, 1);
  assert.equal(filterTransactions(txs, { query: "PAYROLL" }).length, 1);
  assert.equal(filterTransactions(txs, { query: "opening" }).length, 1);
  assert.equal(filterTransactions(txs, { query: "missing" }).length, 0);
});

test("filterTransactions matches absolute amount bounds and swaps inverted ranges", () => {
  const txs = [
    { date: "2026-08-01", label: "Small", type: "debit", amount: -12.5 },
    { date: "2026-08-02", label: "Mid", type: "credit", amount: 50 },
    { date: "2026-08-03", label: "Large", type: "credit", amount: 200 },
  ];
  assert.deepEqual(
    filterTransactions(txs, { amountMin: 20, amountMax: 100 }).map((tx) => tx.label),
    ["Mid"],
  );
  assert.deepEqual(
    filterTransactions(txs, { amountMin: 100, amountMax: 10 }).map((tx) => tx.label),
    ["Small", "Mid"],
  );
  assert.equal(filterTransactions(txs, { amountMin: "nope", amountMax: -5 }).length, 3);
  assert.equal(filterTransactions(txs, { amountMin: 12.5 }).length, 3);
});

test("filterTransactions ignores invalid date bounds", () => {
  const txs = [
    { date: "2026-08-01", label: "Opening balance", type: "credit", amount: 1 },
    { date: "2026-08-03", label: "Vendor payment", type: "debit", amount: -1 },
  ];
  assert.equal(filterTransactions(txs, { from: "08/01/2026", to: "not-a-date" }).length, 2);
  assert.equal(filterTransactions(txs, { from: "2026-02-30" }).length, 2);
});

test("filterTransactions swaps inverted from/to date ranges", () => {
  const txs = [
    { date: "2026-08-01", label: "A", type: "credit", amount: 1 },
    { date: "2026-08-03", label: "B", type: "debit", amount: -1 },
    { date: "2026-08-05", label: "C", type: "credit", amount: 2 },
  ];
  const rows = filterTransactions(txs, { from: "2026-08-05", to: "2026-08-03" });
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((tx) => tx.label),
    ["B", "C"],
  );
});

test("recentTransactions returns newest rows and clamps the limit", () => {
  const txs = [
    { date: "2026-08-01", label: "A", amount: 1 },
    { date: "2026-08-04", label: "D", amount: 4 },
    { date: "2026-08-03", label: "C", amount: 3 },
    { date: "2026-08-02", label: "B", amount: 2 },
  ];
  assert.deepEqual(
    recentTransactions(txs, 2).map((tx) => tx.label),
    ["D", "C"],
  );
  assert.equal(recentTransactions(txs, 0).length, 4);
  assert.equal(recentTransactions(txs, Number.NaN).length, 4);
  assert.equal(txs[0].label, "A");

  const many = Array.from({ length: MAX_PAGE_SIZE + 5 }, (_, i) => ({
    date: "2026-08-01",
    amount: i + 1,
  }));
  assert.equal(recentTransactions(many, MAX_PAGE_SIZE + 50).length, MAX_PAGE_SIZE);
});

test("paginateTransactions pages items and clamps invalid inputs", () => {
  const txs = Array.from({ length: 45 }, (_, i) => ({ id: `t${i}`, amount: i }));
  const page2 = paginateTransactions(txs, { page: 2, pageSize: 20 });
  assert.equal(page2.page, 2);
  assert.equal(page2.pageSize, 20);
  assert.equal(page2.total, 45);
  assert.equal(page2.totalPages, 3);
  assert.equal(page2.items.length, 20);
  assert.equal(page2.items[0].id, "t20");

  const clamped = paginateTransactions(txs, { page: 99, pageSize: 0 });
  assert.equal(clamped.page, 3);
  assert.equal(clamped.pageSize, 20);
  assert.equal(clamped.items.length, 5);

  const capped = paginateTransactions(txs, { page: 1, pageSize: MAX_PAGE_SIZE + 50 });
  assert.equal(capped.pageSize, MAX_PAGE_SIZE);
});

test("filterTransactions matches allowlisted category and ignores invalid ones", () => {
  const txs = [
    { date: "2026-08-01", label: "Vendor payment", type: "debit", amount: -1, category: "vendor" },
    { date: "2026-08-02", label: "Client remittance", type: "credit", amount: 2, category: "client" },
    { date: "2026-08-03", label: "Uncategorized", type: "credit", amount: 3 },
  ];
  assert.equal(filterTransactions(txs, { category: "vendor" }).length, 1);
  assert.equal(filterTransactions(txs, { category: "VENDOR" }).length, 1);
  assert.equal(filterTransactions(txs, { category: "not-real" }).length, 3);
  assert.equal(filterTransactions(txs, { category: "client", type: "credit" }).length, 1);
});

test("sortTransactions orders by date and amount without mutating input", () => {
  const txs = [
    { date: "2026-08-03", label: "C", amount: 5 },
    { date: "2026-08-01", label: "A", amount: 20 },
    { date: "2026-08-02", label: "B", amount: -3 },
  ];
  const byDate = sortTransactions(txs, "date", "asc");
  assert.deepEqual(
    byDate.map((tx) => tx.label),
    ["A", "B", "C"],
  );
  const byAmount = sortTransactions(txs, "amount", "desc");
  assert.deepEqual(
    byAmount.map((tx) => tx.label),
    ["A", "C", "B"],
  );
  assert.equal(txs[0].label, "C");
});

test("groupTransactionsByMonth rolls up credits and debits", () => {
  const groups = groupTransactionsByMonth([
    { date: "2026-08-01", amount: 100, type: "credit" },
    { date: "2026-08-15", amount: -40, type: "debit" },
    { date: "2026-09-02", amount: 10, type: "credit" },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].month, "2026-08");
  assert.equal(groups[0].creditTotal, 100);
  assert.equal(groups[0].debitTotal, 40);
  assert.equal(groups[0].net, 60);
  assert.equal(groups[1].month, "2026-09");
  assert.equal(groups[1].count, 1);
});

test("groupTransactionsByWeek rolls up ISO weeks and skips invalid dates", () => {
  const groups = groupTransactionsByWeek([
    { date: "2026-08-01", amount: 10 },
    { date: "2026-08-03", amount: -4 },
    { date: "2026-08-10", amount: 5 },
    { date: "not-a-date", amount: 99 },
    { date: "2026-02-30", amount: 8 },
  ]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].week, "2026-W31");
  assert.equal(groups[0].net, 10);
  assert.equal(groups[1].week, "2026-W32");
  assert.equal(groups[1].debitTotal, 4);
  assert.equal(groups[2].week, "2026-W33");
  assert.equal(groups[2].count, 1);
  assert.deepEqual(groupTransactionsByWeek(null), []);
});

test("reconcileLedgerBalance detects matching and mismatched ledgers", () => {
  const txs = [
    { amount: 100 },
    { amount: -25 },
  ];
  const ok = reconcileLedgerBalance(txs, 175, 100);
  assert.equal(ok.ok, true);
  assert.equal(ok.net, 75);
  assert.equal(ok.delta, 0);

  const bad = reconcileLedgerBalance(txs, 180, 100);
  assert.equal(bad.ok, false);
  assert.equal(bad.delta, 5);
});

test("summarizeTransactions counts credits and debits", () => {
  const summary = summarizeTransactions([
    { type: "credit", amount: 10 },
    { type: "debit", amount: -4 },
    { type: "credit", amount: 2 },
  ]);
  assert.equal(summary.credits, 2);
  assert.equal(summary.debits, 1);
  assert.equal(summary.creditTotal, 12);
  assert.equal(summary.debitTotal, 4);
  assert.equal(summary.count, 3);
});

test("roundMoney rounds to cents and rejects non-finite values", () => {
  assert.equal(roundMoney(1.239), 1.24);
  assert.equal(roundMoney(1.231), 1.23);
  assert.equal(roundMoney(-2.554), -2.55);
  assert.equal(Number.isNaN(roundMoney(Number.NaN)), true);
  assert.equal(Number.isNaN(roundMoney(Infinity)), true);
});

test("findTransactionById looks up by id from list or signed-in state", () => {
  const txs = [
    { id: "a", label: "A", amount: 1 },
    { id: "b", label: "B", amount: 2 },
  ];
  assert.equal(findTransactionById(txs, "b").label, "B");
  assert.equal(findTransactionById(txs, "missing"), null);
  assert.equal(findTransactionById(txs, ""), null);

  const state = freshState();
  login(state, "demo", "ledger123");
  const firstId = currentUser(state).transactions[0].id;
  assert.equal(findTransactionById(state, firstId).id, firstId);
  assert.equal(findTransactionById(state, "nope"), null);
});

test("listTransfers keeps only rows with a destination", () => {
  const rows = listTransfers([
    { id: "a", label: "Pay", destination: "AP-1" },
    { id: "b", label: "Bonus" },
    { id: "c", label: "Fee", destination: "  " },
    { id: "d", label: "Wire", destination: "AP-2" },
  ]);
  assert.deepEqual(
    rows.map((tx) => tx.id),
    ["a", "d"],
  );
  assert.deepEqual(listTransfers(null), []);
});

test("reverseTransaction posts an opposing entry and blocks double reverse", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const posted = postTransaction(state, {
    amount: 40,
    label: "Bonus",
    category: "ops",
  });
  const before = currentUser(state).balance;
  const reversed = reverseTransaction(state, posted.transaction.id);
  assert.equal(reversed.ok, true);
  assert.equal(reversed.transaction.reverses, posted.transaction.id);
  assert.equal(posted.transaction.reversedBy, reversed.transaction.id);
  assert.equal(currentUser(state).balance, roundMoney(before - 40));

  const again = reverseTransaction(state, posted.transaction.id);
  assert.equal(again.ok, false);
  assert.match(again.error, /already reversed/);

  const reverseAgain = reverseTransaction(state, reversed.transaction.id);
  assert.equal(reverseAgain.ok, false);
  assert.match(reverseAgain.error, /Cannot reverse a reversal/);
});

test("runningBalances returns chronological balances without mutating input", () => {
  const txs = [
    { date: "2026-08-03", label: "C", amount: -5 },
    { date: "2026-08-01", label: "A", amount: 100 },
    { date: "2026-08-02", label: "B", amount: 20 },
  ];
  const rows = runningBalances(txs, 10);
  assert.deepEqual(
    rows.map((tx) => [tx.label, tx.runningBalance]),
    [
      ["A", 110],
      ["B", 130],
      ["C", 125],
    ],
  );
  assert.equal(txs[0].label, "C");
  assert.equal(txs[0].runningBalance, undefined);
});

test("normalizeCategory accepts allowlist values and rejects unknowns", () => {
  assert.equal(normalizeCategory(""), "");
  assert.equal(normalizeCategory("  Vendor "), "vendor");
  assert.equal(normalizeCategory("unknown-cat"), null);
  assert.ok(ALLOWED_CATEGORIES.includes("adjustment"));
});

test("tallyByCategory sums nets and groups uncategorized rows", () => {
  const tally = tallyByCategory([
    { category: "client", amount: 20 },
    { category: "vendor", amount: -8.5 },
    { category: "VENDOR", amount: -1.5 },
    { amount: 3 },
    { category: "nope", amount: 2 },
    { category: "ops", amount: Number.NaN },
  ]);
  assert.deepEqual(tally, [
    { category: "vendor", count: 2, net: -10 },
    { category: "client", count: 1, net: 20 },
    { category: "uncategorized", count: 2, net: 5 },
  ]);
  assert.deepEqual(tallyByCategory(null), []);
});

test("listUsedCategories returns allowlisted categories in stable order", () => {
  const cats = listUsedCategories([
    { category: "client" },
    { category: "vendor" },
    { category: "CLIENT" },
    { category: "nope" },
    { category: "" },
  ]);
  assert.deepEqual(cats, ["vendor", "client"]);
});

test("postTransaction stores valid categories and rejects invalid ones", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const count = currentUser(state).transactions.length;

  const ok = postTransaction(state, {
    amount: 12,
    label: "Ops fee",
    category: "ops",
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.transaction.category, "ops");

  const bad = postTransaction(state, {
    amount: 12,
    label: "Bad category",
    category: "not-real",
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /valid category/);
  assert.equal(currentUser(state).transactions.length, count + 1);
});

test("loadState keeps allowlisted categories and drops invalid ones", () => {
  globalThis.localStorage = memoryStorage();
  localStorage.setItem(
    "ops-ledger-v1",
    JSON.stringify({
      session: null,
      users: {
        operator: {
          password: "secret",
          name: "Operator",
          balance: 40,
          transactions: [
            {
              id: "kept",
              date: "2026-09-10",
              label: "Vendor bill",
              amount: -5,
              category: "vendor",
            },
            {
              id: "drop",
              date: "2026-09-10",
              label: "Mystery",
              amount: 5,
              category: "not-a-category",
            },
          ],
        },
      },
    }),
  );

  const state = loadState();
  assert.equal(state.users.operator.transactions.length, 1);
  assert.equal(state.users.operator.transactions[0].category, "vendor");
});

test("postTransaction is idempotent for the same clientRequestId", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const before = currentUser(state).balance;
  const count = currentUser(state).transactions.length;

  const first = postTransaction(state, {
    amount: 15,
    label: "Retryable credit",
    clientRequestId: "req-abc-1",
  });
  const second = postTransaction(state, {
    amount: 99,
    label: "Should not post again",
    clientRequestId: "req-abc-1",
  });

  assert.equal(first.ok, true);
  assert.equal(first.idempotent, undefined);
  assert.equal(second.ok, true);
  assert.equal(second.idempotent, true);
  assert.equal(second.transaction.id, first.transaction.id);
  assert.equal(currentUser(state).transactions.length, count + 1);
  assert.equal(currentUser(state).balance, Number((before + 15).toFixed(2)));
});

test("postTransaction rejects oversized clientRequestId", () => {
  const state = freshState();
  login(state, "demo", "ledger123");
  const result = postTransaction(state, {
    amount: 5,
    label: "x",
    clientRequestId: "R".repeat(MAX_DESTINATION_LENGTH + 1),
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /clientRequestId must be at most/);
});

test("loadState preserves clientRequestId and drops oversized ones", () => {
  globalThis.localStorage = memoryStorage();
  localStorage.setItem(
    "ops-ledger-v1",
    JSON.stringify({
      session: null,
      users: {
        operator: {
          password: "secret",
          name: "Operator",
          balance: 50,
          transactions: [
            {
              id: "kept",
              date: "2026-09-10",
              label: "Kept",
              amount: 5,
              clientRequestId: "req-keep",
            },
            {
              id: "drop",
              date: "2026-09-10",
              label: "Drop",
              amount: 5,
              clientRequestId: "R".repeat(MAX_DESTINATION_LENGTH + 1),
            },
          ],
        },
      },
    }),
  );

  const state = loadState();
  assert.equal(state.users.operator.transactions.length, 1);
  assert.equal(state.users.operator.transactions[0].clientRequestId, "req-keep");
});

test("balanceSummary reports net opening and current balance", () => {
  const txs = [
    { type: "credit", amount: 100 },
    { type: "debit", amount: -25.5 },
  ];
  const summary = balanceSummary(txs, 200);
  assert.equal(summary.net, 74.5);
  assert.equal(summary.opening, 125.5);
  assert.equal(summary.balance, 200);
  assert.equal(summary.credits, 1);
  assert.equal(summary.debits, 1);
});

test("exportTransactionsJson keeps known fields and drops invalid rows", () => {
  const json = exportTransactionsJson([
    {
      id: "tx-9",
      date: "2026-09-10",
      label: "Vendor bill",
      amount: -12.5,
      destination: "AP-9",
      category: "vendor",
      password: "secret",
    },
    { id: "bad", date: "2026-09-10", label: "Dust", amount: Number.NaN },
  ]);
  const rows = JSON.parse(json);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    id: "tx-9",
    date: "2026-09-10",
    label: "Vendor bill",
    amount: -12.5,
    type: "debit",
    destination: "AP-9",
    category: "vendor",
  });
  assert.equal(exportTransactionsJson(null), "[]");
});

test("exportTransactionsCsv serializes rows and escapes quotes", () => {
  const csv = exportTransactionsCsv([
    {
      date: "2026-09-10",
      label: 'Vendor "A"',
      amount: -12.5,
      type: "debit",
      destination: "AP-9",
    },
  ]);
  assert.match(csv, /^date,label,amount,type,destination\n/);
  assert.match(csv, /"Vendor ""A"""/);
  assert.match(csv, /-12\.50/);
  assert.match(csv, /AP-9/);
});

test("parseImportCsv skips invalid rows and keeps valid ones", () => {
  const csv = [
    "date,label,amount",
    "2026-09-10,Valid credit,25.50",
    "2026-02-30,Bad date,10",
    "2026-09-11,,15",
    "2026-09-12,Zero,0",
    "2026-09-13,Huge," + (MAX_AMOUNT + 1),
    '2026-09-14,"Quoted, label",-3.25',
  ].join("\n");

  const parsed = parseImportCsv(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].label, "Valid credit");
  assert.equal(parsed.rows[0].amount, 25.5);
  assert.equal(parsed.rows[1].label, "Quoted, label");
  assert.equal(parsed.rows[1].amount, -3.25);
  assert.equal(parsed.skipped.length, 4);
});

test("importTransactionsFromCsv posts valid rows for signed-in user", () => {
  const state = freshState();
  assert.equal(importTransactionsFromCsv(state, "date,label,amount\n2026-09-10,X,1").ok, false);

  login(state, "demo", "ledger123");
  const before = currentUser(state).balance;
  const result = importTransactionsFromCsv(
    state,
    [
      "date,label,amount",
      "2026-09-10,CSV credit,40",
      "not-a-date,Skip me,5",
      "2026-09-11,CSV debit,-10",
    ].join("\n"),
  );

  assert.equal(result.ok, true);
  assert.equal(result.imported.length, 2);
  assert.equal(result.skipped.length, 1);
  assert.equal(currentUser(state).balance, Number((before + 30).toFixed(2)));
});
