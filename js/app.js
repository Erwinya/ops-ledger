import {
  ALLOWED_CATEGORIES,
  currentUser,
  filterTransactions,
  groupTransactionsByWeek,
  loadState,
  login,
  logout,
  paginateTransactions,
  postTransaction,
  recentTransactions,
  resetDemoState,
  sortTransactions,
  summarizeTransactions,
  tallyByCategory,
  transfer,
} from "./store.js";
import { escapeAttribute, escapeHtml, formatDate, formatMoney } from "./view.js";

const app = document.getElementById("app");
let state = loadState();
let txFilters = { query: "", type: "all", from: "", to: "", category: "", amountMin: "", amountMax: "" };
let txPage = 1;

function route() {
  const hash = location.hash.replace(/^#\/?/, "") || "dashboard";
  if (!state.session && hash !== "login") {
    location.hash = "#/login";
    return;
  }
  if (state.session && hash === "login") {
    location.hash = "#/dashboard";
    return;
  }
  const view = {
    login: renderLogin,
    dashboard: renderDashboard,
    transactions: renderTransactions,
    transfer: renderTransfer,
    adjustment: renderAdjustment,
  }[hash] || renderDashboard;
  app.innerHTML = view();
  bindCommon();
}

function shell(active, body) {
  const session = state.session;
  return `
    <div class="shell">
      <header class="nav">
        <div class="brand">Ops Ledger</div>
        <nav class="nav-links">
          ${
            session
              ? `
            <a href="#/dashboard" class="${active === "dashboard" ? "active" : ""}">Dashboard</a>
            <a href="#/transactions" class="${active === "transactions" ? "active" : ""}">Transactions</a>
            <a href="#/transfer" class="${active === "transfer" ? "active" : ""}">Transfer</a>
            <a href="#/adjustment" class="${active === "adjustment" ? "active" : ""}">Adjustment</a>
            <button type="button" class="btn subtle" id="logout">Sign out</button>
          `
              : `<span class="mono">demo / ledger123</span>`
          }
        </nav>
      </header>
      <main class="panel">${body}</main>
    </div>
  `;
}

function money(n) {
  return formatMoney(n);
}

function renderLogin() {
  return shell(
    "login",
    `
    <h1>Sign in</h1>
    <p class="lede">Local demo ledger with routing, forms, and persistent state.</p>
    <form class="form" id="login-form">
      <label>Username<input name="username" value="demo" autocomplete="username" required /></label>
      <label>Password<input name="password" type="password" value="ledger123" autocomplete="current-password" required /></label>
      <p class="error" id="login-error" role="alert" aria-live="polite"></p>
      <button class="btn" type="submit">Continue</button>
    </form>
  `,
  );
}

function displayDate(value) {
  return formatDate(value) || String(value ?? "");
}

function renderDashboard() {
  const user = currentUser(state);
  const summary = summarizeTransactions(user.transactions);
  const recent = recentTransactions(user.transactions, 5);
  const tally = tallyByCategory(user.transactions);
  const weeks = groupTransactionsByWeek(user.transactions);
  const recentRows = recent
    .map(
      (t) => `
      <tr>
        <td class="mono">${escapeHtml(displayDate(t.date))}</td>
        <td>${escapeHtml(t.label)}</td>
        <td class="${t.type === "credit" ? "credit" : "debit"}">${money(t.amount)}</td>
      </tr>`,
    )
    .join("");
  const tallyRows = tally
    .map(
      (row) => `
      <tr>
        <td>${escapeHtml(row.category)}</td>
        <td class="mono">${row.count}</td>
        <td class="${row.net >= 0 ? "credit" : "debit"}">${money(row.net)}</td>
      </tr>`,
    )
    .join("");
  const weekRows = weeks
    .map(
      (row) => `
      <tr>
        <td class="mono">${escapeHtml(row.week)}</td>
        <td class="mono">${row.count}</td>
        <td class="${row.net >= 0 ? "credit" : "debit"}">${money(row.net)}</td>
      </tr>`,
    )
    .join("");
  return shell(
    "dashboard",
    `
    <h1>Welcome, ${escapeHtml(user.name)}</h1>
    <p class="lede">Account overview for local operations tracking.</p>
    <div class="stats">
      <div class="stat"><div class="label">Balance</div><div class="value">${money(user.balance)}</div></div>
      <div class="stat"><div class="label">Credits</div><div class="value">${summary.credits}</div></div>
      <div class="stat"><div class="label">Debits</div><div class="value">${summary.debits}</div></div>
    </div>
    <div class="dashboard-grid">
      <section>
        <h2>Recent activity</h2>
        ${
          recent.length
            ? `<table>
          <thead><tr><th>Date</th><th>Description</th><th>Amount</th></tr></thead>
          <tbody>${recentRows}</tbody>
        </table>`
            : `<p class="empty" role="status">No transactions yet.</p>`
        }
      </section>
      <section>
        <h2>By category</h2>
        ${
          tally.length
            ? `<table>
          <thead><tr><th>Category</th><th>Count</th><th>Net</th></tr></thead>
          <tbody>${tallyRows}</tbody>
        </table>`
            : `<p class="empty" role="status">No categorized activity yet.</p>`
        }
      </section>
    </div>
    <section>
      <h2>By week</h2>
      ${
        weeks.length
          ? `<table>
        <thead><tr><th>Week</th><th>Count</th><th>Net</th></tr></thead>
        <tbody>${weekRows}</tbody>
      </table>`
          : `<p class="empty" role="status">No weekly activity yet.</p>`
      }
    </section>
    <div class="dashboard-actions">
      <a href="#/transactions">View all transactions →</a>
      <button class="btn subtle" type="button" id="reset-demo">Reset demo data</button>
    </div>
  `,
  );
}

function renderTransactions() {
  const user = currentUser(state);
  const filtered = sortTransactions(filterTransactions(user.transactions, txFilters), "date", "desc");
  const page = paginateTransactions(filtered, { page: txPage, pageSize: 5 });
  txPage = page.page;
  const rows = page.items
    .map(
      (t) => `
      <tr>
        <td class="mono">${escapeHtml(displayDate(t.date))}</td>
        <td>${escapeHtml(t.label)}</td>
        <td>${escapeHtml(t.category || "")}</td>
        <td class="${t.type === "credit" ? "credit" : "debit"}">${money(t.amount)}</td>
      </tr>`,
    )
    .join("");
  return shell(
    "transactions",
    `
    <h1>Transactions</h1>
    <p class="lede">Newest activity first. Filter by text, type, category, date, or amount.</p>
    <form class="filters" id="tx-filters">
      <label>Search<input name="query" value="${escapeAttribute(txFilters.query)}" placeholder="Description, destination, category…" /></label>
      <label>Type
        <select name="type">
          <option value="all"${txFilters.type === "all" ? " selected" : ""}>All</option>
          <option value="credit"${txFilters.type === "credit" ? " selected" : ""}>Credit</option>
          <option value="debit"${txFilters.type === "debit" ? " selected" : ""}>Debit</option>
        </select>
      </label>
      <label>Category
        <select name="category">
          <option value=""${txFilters.category === "" ? " selected" : ""}>All</option>
          ${ALLOWED_CATEGORIES.map(
            (category) =>
              `<option value="${escapeAttribute(category)}"${
                txFilters.category === category ? " selected" : ""
              }>${escapeHtml(category)}</option>`,
          ).join("")}
        </select>
      </label>
      <label>From<input name="from" type="date" value="${escapeAttribute(txFilters.from)}" /></label>
      <label>To<input name="to" type="date" value="${escapeAttribute(txFilters.to)}" /></label>
      <label>Min amount<input name="amountMin" type="number" min="0" step="0.01" value="${escapeAttribute(txFilters.amountMin)}" /></label>
      <label>Max amount<input name="amountMax" type="number" min="0" step="0.01" value="${escapeAttribute(txFilters.amountMax)}" /></label>
      <button class="btn subtle" type="submit">Apply</button>
    </form>
    ${
      filtered.length
        ? `<table>
      <thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Amount</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="pager">
      <button class="btn subtle" type="button" id="tx-prev"${page.page <= 1 ? " disabled" : ""}>Previous</button>
      <span class="mono">Page ${page.page} of ${page.totalPages}</span>
      <button class="btn subtle" type="button" id="tx-next"${page.page >= page.totalPages ? " disabled" : ""}>Next</button>
    </div>`
        : `<p class="empty" role="status">No transactions match these filters.</p>`
    }
  `,
  );
}

function renderTransfer() {
  return shell(
    "transfer",
    `
    <h1>Transfer</h1>
    <p class="lede">Record an outbound transfer against the demo balance.</p>
    <form class="form" id="transfer-form">
      <label>Destination<input name="to" placeholder="Ops-AP-8841" maxlength="64" required /></label>
      <label>Amount<input name="amount" type="number" min="0.01" max="1000000" step="0.01" required /></label>
      <label>Note<input name="note" placeholder="Optional memo" maxlength="120" /></label>
      <p class="error" id="transfer-error" role="alert" aria-live="polite"></p>
      <button class="btn" type="submit">Submit transfer</button>
    </form>
  `,
  );
}

function renderAdjustment() {
  return shell(
    "adjustment",
    `
    <h1>Adjustment</h1>
    <p class="lede">Post a manual credit or debit to the demo ledger.</p>
    <form class="form" id="adjustment-form">
      <fieldset class="adjustment-types">
        <legend>Type</legend>
        <label><input name="type" type="radio" value="credit" checked /> Credit</label>
        <label><input name="type" type="radio" value="debit" /> Debit</label>
      </fieldset>
      <label>Amount<input name="amount" type="number" min="0.01" max="1000000" step="0.01" required /></label>
      <label>Description<input name="label" maxlength="120" required /></label>
      <label>Date<input name="date" type="date" /></label>
      <p class="error" id="adjustment-error" role="alert" aria-live="polite"></p>
      <button class="btn" type="submit">Post adjustment</button>
    </form>
  `,
  );
}

function bindCommon() {
  document.getElementById("logout")?.addEventListener("click", () => {
    logout(state);
    location.hash = "#/login";
  });

  document.getElementById("reset-demo")?.addEventListener("click", () => {
    state = resetDemoState();
    txFilters = { query: "", type: "all", from: "", to: "", category: "", amountMin: "", amountMax: "" };
    txPage = 1;
    location.hash = "#/login";
  });

  document.getElementById("login-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = new FormData(e.target);
    const result = login(state, String(data.get("username")).trim(), String(data.get("password")));
    if (!result.ok) {
      document.getElementById("login-error").textContent = result.error;
      return;
    }
    state = loadState();
    location.hash = "#/dashboard";
  });

  document.getElementById("tx-filters")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = new FormData(e.target);
    txFilters = {
      query: String(data.get("query") || ""),
      type: String(data.get("type") || "all"),
      from: String(data.get("from") || ""),
      to: String(data.get("to") || ""),
      category: String(data.get("category") || ""),
      amountMin: String(data.get("amountMin") || ""),
      amountMax: String(data.get("amountMax") || ""),
    };
    txPage = 1;
    route();
  });

  document.getElementById("tx-prev")?.addEventListener("click", () => {
    txPage = Math.max(1, txPage - 1);
    route();
  });
  document.getElementById("tx-next")?.addEventListener("click", () => {
    txPage += 1;
    route();
  });

  document.getElementById("transfer-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = new FormData(e.target);
    const result = transfer(state, {
      to: String(data.get("to")),
      amount: Number(data.get("amount")),
      note: String(data.get("note") || ""),
    });
    if (!result.ok) {
      document.getElementById("transfer-error").textContent = result.error;
      return;
    }
    state = loadState();
    location.hash = "#/transactions";
  });

  document.getElementById("adjustment-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = new FormData(e.target);
    const amount = Number(data.get("amount"));
    const result = postTransaction(state, {
      amount: data.get("type") === "debit" ? -amount : amount,
      label: String(data.get("label") || ""),
      date: String(data.get("date") || "") || undefined,
    });
    if (!result.ok) {
      document.getElementById("adjustment-error").textContent = result.error;
      return;
    }
    state = loadState();
    location.hash = "#/transactions";
  });
}

window.addEventListener("hashchange", route);
route();
