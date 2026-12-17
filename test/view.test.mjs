import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeAttribute, escapeHtml, formatMoney } from "../js/view.js";

test("escapeHtml escapes markup and quotes", () => {
  assert.equal(
    escapeHtml(`<script data-x="one">'two' & three</script>`),
    "&lt;script data-x=&quot;one&quot;&gt;&#39;two&#39; &amp; three&lt;/script&gt;",
  );
});

test("escapeHtml safely converts nullish and non-string values", () => {
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
  assert.equal(escapeHtml(42), "42");
});

test("escapeAttribute escapes values used in form fields", () => {
  assert.equal(escapeAttribute(`"><img src=x onerror=alert(1)>`), "&quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
});

test("formatMoney formats finite amounts and blanks invalid values", () => {
  assert.equal(formatMoney(12.5), "$12.50");
  assert.equal(formatMoney(-4), "-$4.00");
  assert.equal(formatMoney(Number.NaN), "");
  assert.equal(formatMoney(null), "");
});
