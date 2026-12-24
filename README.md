# Ops Ledger

A compact operations ledger web app inspired by multi-page banking demos:

- hash routing (`login`, `dashboard`, `transactions`, `transfer`, `adjustment`)
- form handling and validation messages
- persistent local state (`localStorage`)
- transaction filters and ledger summaries
- CSV export / hardened import helpers
- idempotent posting via `clientRequestId`
- allowlisted categories, sort/rollup helpers, and balance reconciliation
- reverse/find helpers, running balances, and category UI filters
- amount range filters, list pagination, and demo reset
- dashboard recent activity, category totals, and weekly rollups

Use the Adjustment page to post a dated manual credit or debit through the same ledger transaction API.

## Limits

Store helpers enforce the same caps as the forms:

- description / note: at most `120` characters (`MAX_LABEL_LENGTH`)
- transfer destination / `clientRequestId`: at most `64` characters (`MAX_DESTINATION_LENGTH`)
- absolute amount and resulting balance: at most `1,000,000` (`MAX_AMOUNT`)
- categories must be one of `ALLOWED_CATEGORIES` (`ops`, `payroll`, `vendor`, `client`, `transfer`, `adjustment`, `other`)

Persisted rows outside those bounds are dropped on load. Invalid filter dates are ignored instead of narrowing the list. Unknown categories are rejected on post and dropped on load.

## CSV and idempotency

- `exportTransactionsCsv(rows)` writes `date,label,amount,type,destination` with quote escaping.
- `parseImportCsv(text)` accepts an optional header and skips invalid dates, empty/overlong labels, and out-of-range amounts.
- `importTransactionsFromCsv(state, text)` posts valid rows for the signed-in user and reports skipped lines.
- `postTransaction(..., { clientRequestId })` returns the existing row when the same id is reused (no double post).
- `balanceSummary(rows, balance)` adds `net`, `opening`, and `balance` on top of credit/debit totals.

## Categories, sort, rollup, reconcile

- `normalizeCategory(value)` / `ALLOWED_CATEGORIES` validate optional category tags on posts.
- `listUsedCategories(rows)` returns allowlisted categories present on rows, in allowlist order.
- `filterTransactions(rows, { category })` keeps only matching allowlisted categories (invalid values are ignored).
- Inverted `from` / `to` date filters are swapped instead of returning an empty list.
- `filterTransactions(rows, { amountMin, amountMax })` keeps rows whose absolute amount is in range. Inverted bounds are swapped; invalid bounds are ignored.
- `sortTransactions(rows, field, direction)` sorts a copy by `date` or `amount`.
- `paginateTransactions(rows, { page, pageSize })` returns a clamped page window (`MAX_PAGE_SIZE` is 200).
- `runningBalances(rows, opening)` attaches chronological `runningBalance` values.
- `groupTransactionsByMonth(rows)` returns monthly credit/debit rollups.
- `groupTransactionsByWeek(rows)` returns ISO week (`YYYY-Www`) credit/debit rollups and skips invalid dates.
- `listTransfers(rows)` returns rows that carry a destination.
- `resetDemoState()` restores opening demo balances and transactions and clears the session.
- `reconcileLedgerBalance(rows, balance, opening?)` reports whether opening + net matches the stated balance.
- `findTransactionById(rows|state, id)` looks up a row by id.
- `reverseTransaction(state, id)` posts an opposing entry and links `reverses` / `reversedBy`.
- `roundMoney(value)` centralizes two-decimal rounding for amounts and balances.
- `formatMoney(value)` formats display currency in the UI layer.
- `transfer(..., { date })` can post on an explicit ISO date and tags `category: "transfer"`.

## Snapshots, search, and dashboard

- `cloneState(state)` returns an isolated deep copy of ledger state.
- `tallyByCategory(rows)` totals counts and net amounts per category, including `uncategorized`.
- `recentTransactions(rows, limit)` returns the newest rows by date.
- `exportTransactionsJson(rows)` serializes known transaction fields as JSON.
- `filterTransactions` search matches description, destination, and category.
- `formatDate(value)` renders ISO dates for display.
- The dashboard shows recent activity, category totals, and weekly rollups, plus a Reset demo data control.
- The transactions list is ordered newest first, includes a category column, filters by absolute amount, and pages five rows at a time.

## Status

Browser demo with store helpers, filters, CSV helpers, rollups, reverse/find tools, unit tests, and CI. No CLI or server.

Demo credentials: `demo` / `ledger123`

## Screenshot

![Ops Ledger dashboard](docs/dashboard.png)

## Run

```powershell
python -m http.server 5190
```

Then open http://localhost:5190

Demo state persists in `localStorage` under the key `ops-ledger-v1`. Use Reset demo data on the dashboard to restore the opening ledger.

## Test

```powershell
node --check js/store.js
node --check js/view.js
node --check js/app.js
node --test test/*.mjs
```

## Module

```js
import {
  ALLOWED_CATEGORIES,
  MAX_AMOUNT,
  MAX_LABEL_LENGTH,
  balanceSummary,
  cloneState,
  exportTransactionsCsv,
  exportTransactionsJson,
  groupTransactionsByMonth,
  groupTransactionsByWeek,
  importTransactionsFromCsv,
  listTransfers,
  loadState,
  login,
  postTransaction,
  resetDemoState,
  filterTransactions,
  recentTransactions,
  reconcileLedgerBalance,
  sortTransactions,
  summarizeTransactions,
  tallyByCategory,
  transfer,
  currentUser,
} from "./js/store.js";

const state = loadState();
login(state, "demo", "ledger123");
postTransaction(state, {
  amount: 50,
  label: "Adjustment",
  category: "adjustment",
  clientRequestId: "adj-001",
});
transfer(state, { to: "AP-1", amount: 10, date: "2026-09-20" });
const rows = filterTransactions(currentUser(state).transactions, {
  type: "credit",
  query: "adjust",
  category: "adjustment",
});
const summary = balanceSummary(rows, currentUser(state).balance);
const sorted = sortTransactions(rows, "date", "asc");
const months = groupTransactionsByMonth(currentUser(state).transactions);
const weeks = groupTransactionsByWeek(currentUser(state).transactions);
const transfers = listTransfers(currentUser(state).transactions);
const check = reconcileLedgerBalance(
  currentUser(state).transactions,
  currentUser(state).balance,
);
const csv = exportTransactionsCsv(rows);
const json = exportTransactionsJson(rows);
const snapshot = cloneState(state);
const recent = recentTransactions(currentUser(snapshot).transactions, 5);
const categories = tallyByCategory(currentUser(snapshot).transactions);
importTransactionsFromCsv(state, "date,label,amount\n2026-09-10,CSV credit,10");
console.log({ ALLOWED_CATEGORIES, MAX_AMOUNT, MAX_LABEL_LENGTH, summary, sorted, months, weeks, transfers, check, csv, json, recent, categories });
resetDemoState();
```

## License

MIT
