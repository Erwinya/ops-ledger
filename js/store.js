const STORAGE_KEY = "ops-ledger-v1";
export const MAX_LABEL_LENGTH = 120;
export const MAX_DESTINATION_LENGTH = 64;
export const MAX_AMOUNT = 1_000_000;
export const ALLOWED_CATEGORIES = Object.freeze([
  "ops",
  "payroll",
  "vendor",
  "client",
  "transfer",
  "adjustment",
  "other",
]);

/** Return an allowlisted category, empty string when omitted, or null when invalid. */
export function normalizeCategory(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  return ALLOWED_CATEGORIES.includes(raw) ? raw : null;
}

/** Return allowlisted categories present on the given transactions, in allowlist order. */
export function listUsedCategories(transactions) {
  const seen = new Set();
  for (const tx of transactions || []) {
    const category = normalizeCategory(tx?.category);
    if (category) seen.add(category);
  }
  return ALLOWED_CATEGORIES.filter((category) => seen.has(category));
}

/**
 * Tally transaction counts and net amounts per category.
 * Rows without an allowlisted category are counted under "uncategorized".
 */
export function tallyByCategory(transactions) {
  const buckets = new Map();
  for (const tx of transactions || []) {
    if (!tx || !Number.isFinite(tx.amount)) continue;
    const category = normalizeCategory(tx.category) || "uncategorized";
    if (!buckets.has(category)) {
      buckets.set(category, { category, count: 0, net: 0 });
    }
    const bucket = buckets.get(category);
    bucket.count += 1;
    bucket.net = roundMoney(bucket.net + tx.amount);
  }
  const ordered = ALLOWED_CATEGORIES.filter((category) => buckets.has(category)).map(
    (category) => buckets.get(category),
  );
  if (buckets.has("uncategorized")) ordered.push(buckets.get("uncategorized"));
  return ordered;
}

/** Round a numeric amount to two decimal places; non-finite input yields NaN. */
export function roundMoney(value) {
  if (!Number.isFinite(value)) return Number.NaN;
  return Number(Number(value).toFixed(2));
}

const defaultState = () => ({
  session: null,
  users: {
    demo: {
      password: "ledger123",
      name: "Demo Operator",
      balance: 12500.5,
      transactions: [
        { id: "tx-1", date: "2026-08-01", label: "Opening balance", amount: 10000, type: "credit" },
        { id: "tx-2", date: "2026-08-03", label: "Vendor payment", amount: -420.25, type: "debit" },
        { id: "tx-3", date: "2026-08-05", label: "Client remittance", amount: 2920.75, type: "credit" },
      ],
    },
  },
});

let txSeq = 0;

function nextTxId() {
  txSeq += 1;
  return `tx-${Date.now()}-${txSeq}`;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function normalizeState(value) {
  if (!isRecord(value) || !isRecord(value.users)) return defaultState();

  const users = {};
  for (const [username, candidate] of Object.entries(value.users)) {
    if (
      !username ||
      !isRecord(candidate) ||
      typeof candidate.password !== "string" ||
      typeof candidate.name !== "string" ||
      !Number.isFinite(candidate.balance) ||
      Math.abs(candidate.balance) > MAX_AMOUNT ||
      !Array.isArray(candidate.transactions)
    ) {
      continue;
    }

    const transactions = candidate.transactions.flatMap((tx) => {
      if (
        !isRecord(tx) ||
        typeof tx.id !== "string" ||
        typeof tx.label !== "string" ||
        tx.label.length === 0 ||
        tx.label.length > MAX_LABEL_LENGTH ||
        !Number.isFinite(tx.amount) ||
        !isIsoDate(tx.date)
      ) {
        return [];
      }
      const amount = roundMoney(tx.amount);
      if (amount === 0 || Math.abs(amount) > MAX_AMOUNT) return [];
      const normalized = {
        id: tx.id,
        date: tx.date,
        label: tx.label,
        amount,
        type: amount > 0 ? "credit" : "debit",
      };
      if (typeof tx.destination === "string" && tx.destination.trim()) {
        const destination = tx.destination.trim();
        if (destination.length > MAX_DESTINATION_LENGTH) return [];
        normalized.destination = destination;
      }
      if (typeof tx.clientRequestId === "string" && tx.clientRequestId.trim()) {
        const clientRequestId = tx.clientRequestId.trim();
        if (clientRequestId.length > MAX_DESTINATION_LENGTH) return [];
        normalized.clientRequestId = clientRequestId;
      }
      if (Object.prototype.hasOwnProperty.call(tx, "category")) {
        const category = normalizeCategory(tx.category);
        if (category === null) return [];
        if (category) normalized.category = category;
      }
      if (typeof tx.reverses === "string" && tx.reverses.trim()) {
        normalized.reverses = tx.reverses.trim();
      }
      if (typeof tx.reversedBy === "string" && tx.reversedBy.trim()) {
        normalized.reversedBy = tx.reversedBy.trim();
      }
      return [normalized];
    });

    users[username] = {
      password: candidate.password,
      name: candidate.name,
      balance: roundMoney(candidate.balance),
      transactions,
    };
  }

  if (Object.keys(users).length === 0) return defaultState();
  const username = isRecord(value.session) ? value.session.username : null;
  const session =
    typeof username === "string" && users[username]
      ? { username, name: users[username].name }
      : null;
  return { session, users };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/** Restore the built-in demo ledger and persist it. */
export function resetDemoState() {
  const state = defaultState();
  saveState(state);
  return state;
}

export function login(state, username, password) {
  const normalizedUsername = String(username ?? "").trim();
  const user = state.users[normalizedUsername];
  if (!user || user.password !== String(password ?? "")) {
    return { ok: false, error: "Invalid username or password." };
  }
  state.session = { username: normalizedUsername, name: user.name };
  saveState(state);
  return { ok: true };
}

export function logout(state) {
  state.session = null;
  saveState(state);
}

export function currentUser(state) {
  if (!state.session) return null;
  return state.users[state.session.username] || null;
}

/** Return a deep copy of ledger state that does not share object identity with the source. */
export function cloneState(state) {
  return JSON.parse(JSON.stringify(state ?? { session: null, users: {} }));
}

/** Look up a transaction by id for the signed-in user (or a provided list). */
export function findTransactionById(transactionsOrState, id) {
  const target = String(id ?? "");
  if (!target) return null;
  const list = Array.isArray(transactionsOrState)
    ? transactionsOrState
    : currentUser(transactionsOrState)?.transactions;
  if (!Array.isArray(list)) return null;
  return list.find((tx) => tx && tx.id === target) || null;
}

/** Return transactions that carry a transfer destination. */
export function listTransfers(transactions) {
  return (Array.isArray(transactions) ? transactions : []).filter(
    (tx) => tx && typeof tx.destination === "string" && tx.destination.trim(),
  );
}

/** Post an opposing entry that reverses an existing transaction. */
export function reverseTransaction(state, transactionId) {
  const user = currentUser(state);
  if (!user) return { ok: false, error: "Not signed in." };
  const original = findTransactionById(user.transactions, transactionId);
  if (!original) return { ok: false, error: "Transaction not found." };
  if (original.reversedBy) {
    return { ok: false, error: "Transaction already reversed." };
  }
  if (original.reverses) {
    return { ok: false, error: "Cannot reverse a reversal entry." };
  }
  const label = `Reversal of ${original.label}`.slice(0, MAX_LABEL_LENGTH);
  const result = postTransaction(state, {
    amount: -original.amount,
    label,
    category: original.category || "adjustment",
    clientRequestId: `rev-${original.id}`.slice(0, MAX_DESTINATION_LENGTH),
  });
  if (result.ok && !result.idempotent) {
    result.transaction.reverses = original.id;
    original.reversedBy = result.transaction.id;
    saveState(state);
  }
  return result;
}

/** Post a signed amount (positive = credit, negative = debit). */
export function postTransaction(
  state,
  { amount, label, date, clientRequestId, category } = {},
) {
  const user = currentUser(state);
  if (!user) return { ok: false, error: "Not signed in." };

  const requestId =
    typeof clientRequestId === "string" ? clientRequestId.trim() : "";
  if (requestId) {
    if (requestId.length > MAX_DESTINATION_LENGTH) {
      return {
        ok: false,
        error: `clientRequestId must be at most ${MAX_DESTINATION_LENGTH} characters.`,
      };
    }
    const existing = user.transactions.find((tx) => tx.clientRequestId === requestId);
    if (existing) {
      return { ok: true, transaction: existing, idempotent: true };
    }
  }

  if (!Number.isFinite(amount)) {
    return { ok: false, error: "Enter a non-zero amount." };
  }
  const signed = roundMoney(amount);
  if (signed === 0) return { ok: false, error: "Enter a non-zero amount." };
  if (Math.abs(signed) > MAX_AMOUNT) {
    return { ok: false, error: `Amount must be at most ${MAX_AMOUNT.toLocaleString("en-US")}.` };
  }
  const description = String(label ?? "").trim();
  if (!description) {
    return { ok: false, error: "Description is required." };
  }
  if (description.length > MAX_LABEL_LENGTH) {
    return { ok: false, error: `Description must be at most ${MAX_LABEL_LENGTH} characters.` };
  }
  const transactionDate = date || new Date().toISOString().slice(0, 10);
  if (!isIsoDate(transactionDate)) {
    return { ok: false, error: "Enter a valid date." };
  }
  const normalizedCategory = normalizeCategory(category);
  if (normalizedCategory === null) {
    return { ok: false, error: "Enter a valid category." };
  }
  const nextBalance = roundMoney(user.balance + signed);
  if (Math.abs(nextBalance) > MAX_AMOUNT) {
    return { ok: false, error: "Balance would exceed the allowed range." };
  }
  const tx = {
    id: nextTxId(),
    date: transactionDate,
    label: description,
    amount: signed,
    type: signed > 0 ? "credit" : "debit",
  };
  if (requestId) tx.clientRequestId = requestId;
  if (normalizedCategory) tx.category = normalizedCategory;
  user.transactions = [tx, ...user.transactions];
  user.balance = nextBalance;
  saveState(state);
  return { ok: true, transaction: tx };
}

export function transfer(state, { to, amount, note, date } = {}) {
  const destination = String(to ?? "").trim();
  if (!destination) {
    return { ok: false, error: "Destination is required." };
  }
  if (destination.length > MAX_DESTINATION_LENGTH) {
    return { ok: false, error: `Destination must be at most ${MAX_DESTINATION_LENGTH} characters.` };
  }
  if (!Number.isFinite(amount)) {
    return { ok: false, error: "Enter a valid amount." };
  }
  const roundedAmount = roundMoney(amount);
  if (roundedAmount <= 0) return { ok: false, error: "Enter a valid amount." };
  if (roundedAmount > MAX_AMOUNT) {
    return { ok: false, error: `Amount must be at most ${MAX_AMOUNT.toLocaleString("en-US")}.` };
  }
  const user = currentUser(state);
  if (!user) return { ok: false, error: "Not signed in." };
  if (roundedAmount > user.balance) {
    return { ok: false, error: "Insufficient balance." };
  }
  const noteText = String(note ?? "").trim();
  if (noteText.length > MAX_LABEL_LENGTH) {
    return { ok: false, error: `Note must be at most ${MAX_LABEL_LENGTH} characters.` };
  }
  const label = noteText || `Transfer to ${destination}`.slice(0, MAX_LABEL_LENGTH);
  const result = postTransaction(state, {
    amount: -roundedAmount,
    label,
    date,
    category: "transfer",
  });
  if (result.ok && !result.idempotent) {
    result.transaction.destination = destination;
    saveState(state);
  }
  return result;
}

function parseAmountBound(value) {
  if (value === "" || value === null || value === undefined) return null;
  const amount = roundMoney(Number(value));
  if (!Number.isFinite(amount) || amount < 0) return null;
  return amount;
}

export function filterTransactions(
  transactions,
  {
    query = "",
    type = "all",
    from = "",
    to = "",
    category = "",
    amountMin = "",
    amountMax = "",
  } = {},
) {
  const q = String(query).trim().toLowerCase();
  let fromDate = isIsoDate(from) ? from : "";
  let toDate = isIsoDate(to) ? to : "";
  if (fromDate && toDate && fromDate > toDate) {
    const swapped = fromDate;
    fromDate = toDate;
    toDate = swapped;
  }
  let minAmount = parseAmountBound(amountMin);
  let maxAmount = parseAmountBound(amountMax);
  if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
    const swapped = minAmount;
    minAmount = maxAmount;
    maxAmount = swapped;
  }
  const categoryFilter = normalizeCategory(category);
  const matchCategory = categoryFilter === null ? "" : categoryFilter;
  return (transactions || []).filter((tx) => {
    if (type === "credit" || type === "debit") {
      if (tx.type !== type) return false;
    }
    if (fromDate && tx.date < fromDate) return false;
    if (toDate && tx.date > toDate) return false;
    if (matchCategory && tx.category !== matchCategory) return false;
    const absAmount = Math.abs(Number(tx.amount));
    if (minAmount !== null && absAmount < minAmount) return false;
    if (maxAmount !== null && absAmount > maxAmount) return false;
    if (q) {
      const haystack = [tx.label, tx.destination, tx.category]
        .map((value) => String(value ?? "").toLowerCase())
        .join("\n");
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export const MAX_PAGE_SIZE = 200;

/**
 * Slice transactions into a page window.
 * Invalid page/pageSize values fall back to safe defaults.
 */
export function paginateTransactions(transactions, { page = 1, pageSize = 20 } = {}) {
  const rows = Array.isArray(transactions) ? transactions : [];
  const size =
    Number.isFinite(pageSize) && pageSize > 0
      ? Math.min(Math.floor(pageSize), MAX_PAGE_SIZE)
      : 20;
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / size) || 1);
  const current =
    Number.isFinite(page) && page > 0 ? Math.min(Math.floor(page), totalPages) : 1;
  const start = (current - 1) * size;
  return {
    page: current,
    pageSize: size,
    total,
    totalPages,
    items: rows.slice(start, start + size),
  };
}

/**
 * Sort a copy of transactions by date or amount.
 * @param {"date"|"amount"} field
 * @param {"asc"|"desc"} direction
 */
export function sortTransactions(transactions, field = "date", direction = "desc") {
  const key = field === "amount" ? "amount" : "date";
  const dir = direction === "asc" ? 1 : -1;
  return [...(transactions || [])].sort((a, b) => {
    if (a[key] === b[key]) return 0;
    return a[key] > b[key] ? dir : -dir;
  });
}

/**
 * Return the newest transactions by date.
 * Invalid limits fall back to 5 and are capped at MAX_PAGE_SIZE.
 */
export function recentTransactions(transactions, limit = 5) {
  const size =
    Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), MAX_PAGE_SIZE) : 5;
  return sortTransactions(transactions, "date", "desc").slice(0, size);
}

/**
 * Build chronological running balances from an opening amount.
 * Returns a new array; original rows are not mutated.
 */
export function runningBalances(transactions, openingBalance = 0) {
  let running = roundMoney(openingBalance);
  if (Number.isNaN(running)) running = 0;
  return sortTransactions(transactions, "date", "asc").map((tx) => {
    const amount = Number.isFinite(tx.amount) ? tx.amount : 0;
    running = roundMoney(running + amount);
    return { ...tx, runningBalance: running };
  });
}

export function summarizeTransactions(transactions) {
  let credits = 0;
  let debits = 0;
  let creditTotal = 0;
  let debitTotal = 0;
  for (const tx of transactions || []) {
    if (tx.type === "credit") {
      credits += 1;
      creditTotal += tx.amount;
    } else if (tx.type === "debit") {
      debits += 1;
      debitTotal += Math.abs(tx.amount);
    }
  }
  return { credits, debits, creditTotal, debitTotal, count: credits + debits };
}

/** Opening / net / current balance from a transaction list. */
export function balanceSummary(transactions, currentBalance) {
  const base = summarizeTransactions(transactions);
  let net = 0;
  for (const tx of transactions || []) {
    if (Number.isFinite(tx.amount)) net += tx.amount;
  }
  net = Number(net.toFixed(2));
  const balance = Number(Number(currentBalance ?? 0).toFixed(2));
  const opening = Number((balance - net).toFixed(2));
  return { ...base, net, opening, balance };
}

/** Group transactions into YYYY-MM buckets with credit/debit totals. */
export function groupTransactionsByMonth(transactions) {
  const buckets = new Map();
  for (const tx of transactions || []) {
    if (!tx || typeof tx.date !== "string" || tx.date.length < 7) continue;
    const month = tx.date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    if (!buckets.has(month)) {
      buckets.set(month, { month, credits: 0, debits: 0, creditTotal: 0, debitTotal: 0, count: 0, net: 0 });
    }
    const bucket = buckets.get(month);
    const amount = Number.isFinite(tx.amount) ? tx.amount : 0;
    bucket.count += 1;
    bucket.net = Number((bucket.net + amount).toFixed(2));
    if (amount >= 0) {
      bucket.credits += 1;
      bucket.creditTotal = Number((bucket.creditTotal + amount).toFixed(2));
    } else {
      bucket.debits += 1;
      bucket.debitTotal = Number((bucket.debitTotal + Math.abs(amount)).toFixed(2));
    }
  }
  return [...buckets.values()].sort((a, b) => (a.month < b.month ? -1 : 1));
}

function isoWeekId(isoDate) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Group transactions into ISO week buckets (YYYY-Www) with credit/debit totals. */
export function groupTransactionsByWeek(transactions) {
  const buckets = new Map();
  for (const tx of transactions || []) {
    if (!tx || typeof tx.date !== "string" || !isIsoDate(tx.date)) continue;
    const week = isoWeekId(tx.date);
    if (!buckets.has(week)) {
      buckets.set(week, {
        week,
        credits: 0,
        debits: 0,
        creditTotal: 0,
        debitTotal: 0,
        count: 0,
        net: 0,
      });
    }
    const bucket = buckets.get(week);
    const amount = Number.isFinite(tx.amount) ? tx.amount : 0;
    bucket.count += 1;
    bucket.net = roundMoney(bucket.net + amount);
    if (amount >= 0) {
      bucket.credits += 1;
      bucket.creditTotal = roundMoney(bucket.creditTotal + amount);
    } else {
      bucket.debits += 1;
      bucket.debitTotal = roundMoney(bucket.debitTotal + Math.abs(amount));
    }
  }
  return [...buckets.values()].sort((a, b) => (a.week < b.week ? -1 : 1));
}

/**
 * Compare posted transaction totals against the stated ledger balance.
 * Returns ok when opening + net equals the current balance.
 */
export function reconcileLedgerBalance(transactions, currentBalance, openingBalance) {
  let net = 0;
  for (const tx of transactions || []) {
    if (Number.isFinite(tx.amount)) net += tx.amount;
  }
  net = Number(net.toFixed(2));
  const balance = Number(Number(currentBalance ?? 0).toFixed(2));
  const opening =
    openingBalance === undefined || openingBalance === null
      ? Number((balance - net).toFixed(2))
      : Number(Number(openingBalance).toFixed(2));
  const expected = Number((opening + net).toFixed(2));
  const delta = Number((balance - expected).toFixed(2));
  return {
    ok: delta === 0,
    opening,
    net,
    expected,
    balance,
    delta,
  };
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function splitCsvLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/** Serialize known transaction fields to a JSON array string. */
export function exportTransactionsJson(transactions) {
  const rows = (Array.isArray(transactions) ? transactions : [])
    .filter((tx) => tx && Number.isFinite(tx.amount))
    .map((tx) => {
      const row = {
        id: String(tx.id ?? ""),
        date: String(tx.date ?? ""),
        label: String(tx.label ?? ""),
        amount: roundMoney(tx.amount),
        type: tx.amount > 0 ? "credit" : "debit",
      };
      if (tx.destination) row.destination = String(tx.destination);
      const category = normalizeCategory(tx.category);
      if (category) row.category = category;
      return row;
    });
  return JSON.stringify(rows, null, 2);
}

/** Serialize transactions to a CSV string (date,label,amount,type,destination). */
export function exportTransactionsCsv(transactions) {
  const header = "date,label,amount,type,destination";
  const lines = (transactions || []).map((tx) =>
    [
      csvEscape(tx.date),
      csvEscape(tx.label),
      csvEscape(Number(tx.amount).toFixed(2)),
      csvEscape(tx.type || (tx.amount > 0 ? "credit" : "debit")),
      csvEscape(tx.destination || ""),
    ].join(","),
  );
  return [header, ...lines].join("\n");
}

/**
 * Parse CSV import text. Invalid rows are skipped with reasons.
 * Expected columns: date,label,amount (header optional).
 */
export function parseImportCsv(text) {
  const raw = String(text ?? "")
    .replace(/^\uFEFF/, "")
    .trim();
  if (!raw) return { ok: true, rows: [], skipped: [] };

  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const first = splitCsvLine(lines[0]).map((field) => field.trim().toLowerCase());
  const hasHeader =
    first.includes("date") && first.includes("label") && first.includes("amount");

  let dateIdx = 0;
  let labelIdx = 1;
  let amountIdx = 2;
  let start = 0;
  if (hasHeader) {
    dateIdx = first.indexOf("date");
    labelIdx = first.indexOf("label");
    amountIdx = first.indexOf("amount");
    start = 1;
  }

  const rows = [];
  const skipped = [];
  for (let i = start; i < lines.length; i += 1) {
    const fields = splitCsvLine(lines[i]);
    const date = String(fields[dateIdx] ?? "").trim();
    const label = String(fields[labelIdx] ?? "").trim();
    const amount = Number(String(fields[amountIdx] ?? "").trim());
    const line = i + 1;

    if (!isIsoDate(date)) {
      skipped.push({ line, reason: "invalid date" });
      continue;
    }
    if (!label || label.length > MAX_LABEL_LENGTH) {
      skipped.push({ line, reason: "invalid label" });
      continue;
    }
    if (!Number.isFinite(amount)) {
      skipped.push({ line, reason: "invalid amount" });
      continue;
    }
    const signed = roundMoney(amount);
    if (signed === 0 || Math.abs(signed) > MAX_AMOUNT) {
      skipped.push({ line, reason: "amount out of range" });
      continue;
    }
    rows.push({ date, label, amount: signed });
  }

  return { ok: true, rows, skipped };
}

/** Import validated CSV rows into the signed-in user's ledger. */
export function importTransactionsFromCsv(state, text) {
  const user = currentUser(state);
  if (!user) return { ok: false, error: "Not signed in." };

  const parsed = parseImportCsv(text);
  const imported = [];
  const skipped = [...parsed.skipped];

  for (const row of parsed.rows) {
    const result = postTransaction(state, row);
    if (result.ok) {
      imported.push(result.transaction);
    } else {
      skipped.push({ line: null, reason: result.error, row });
    }
  }

  return { ok: true, imported, skipped };
}
