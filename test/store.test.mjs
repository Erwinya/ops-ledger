import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_AMOUNT,
  MAX_DESTINATION_LENGTH,
  MAX_LABEL_LENGTH,
  currentUser,
  filterTransactions,
  loadState,
  login,
  logout,
  postTransaction,
  summarizeTransactions,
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

test("filterTransactions ignores invalid date bounds", () => {
  const txs = [
    { date: "2026-08-01", label: "Opening balance", type: "credit", amount: 1 },
    { date: "2026-08-03", label: "Vendor payment", type: "debit", amount: -1 },
  ];
  assert.equal(filterTransactions(txs, { from: "08/01/2026", to: "not-a-date" }).length, 2);
  assert.equal(filterTransactions(txs, { from: "2026-02-30" }).length, 2);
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
