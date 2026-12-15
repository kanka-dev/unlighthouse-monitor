"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readRun, summarize } = require("../scripts/metrics");

function fixture(t, ci) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "metrics-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "ci-result.json"), JSON.stringify(ci));
  return dir;
}

function html(dir, folder, report) {
  const target = path.join(dir, "reports", folder);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "lighthouse.html"), typeof report === "string" ? report :
    "<script>window.__LIGHTHOUSE_JSON__ = " + JSON.stringify(report) + ";</script>");
}

const scores = { performance: 0.8, accessibility: 1, "best-practices": 0.99, seo: 0.89 };
const categories = Object.fromEntries(Object.entries(scores).map(([id, score]) => [id, { score }]));

test("legacy arrays and nested reports preserve zero and unrounded means", t => {
  const run = readRun(fixture(t, [
    { path: "/", ...scores, performance: 0 },
    { path: "/a", ...scores, seo: 0.9 },
    { path: "/b", ...scores, seo: 0.9 },
  ]));
  assert.equal(run.min.performance, 0);
  assert.equal(run.avg.seo, 269 / 3);
  assert.equal(run.pages[0].metrics.lcp, null);
  assert.deepEqual(run.profile, {});
  const nested = readRun(fixture(t, { reports: [{ requestedUrl: "https://example.org/", categories }] }));
  assert.equal(nested.avg["best-practices"], 99);
  assert.equal(nested.pages[0].path, "/");
});

test("jsonExpanded metrics retain raw units, query strings and nulls", t => {
  const metrics = { lcp: 1500.5, cls: 0, tbt: 25, fcp: 1250, ttfb: 98, bytes: -5 };
  const run = readRun(fixture(t, { summary: {}, metadata: {}, routes: [
    { url: "https://example.org/a?q=1", scores, metrics },
    { path: "/a?q=2", ...scores, accessibility: null },
  ] }));
  assert.equal(run.valid, 1);
  assert.equal(run.total, 2);
  assert.equal(run.pages[0].path, "/a?q=1");
  assert.deepEqual(run.pages[0].metrics, { ...metrics, si: null, bytes: null });
  assert.equal(run.pages[1].scores.accessibility, null);
  assert.equal(run.pages[1].error, "INCOMPLETE_SCORES");
});

test("HTML supplies the effective profile, lab data and failed SEO/A11y audits", t => {
  const dir = fixture(t, [{ path: "/über/", ...scores }, { path: "/", ...scores }]);
  const report = {
    requestedUrl: "https://example.org/%C3%BCber",
    lighthouseVersion: "13.8.0",
    environment: { hostUserAgent: "HeadlessChrome/158.0.8127.107 Safari" },
    configSettings: {
      formFactor: "mobile", throttlingMethod: "simulate",
      throttling: { cpuSlowdownMultiplier: 1.2, rttMs: 150, throughputKbps: 1638.4 },
      screenEmulation: { width: 412, height: 823 },
    },
    categories: {
      ...categories,
      seo: { score: 0.97, auditRefs: [{ id: "meta-description" }, { id: "ok" }] },
      accessibility: { score: 0.95, auditRefs: [
        { id: "color-contrast" }, { id: "manual" }, { id: "meta-description" }, { id: "skipped" },
      ] },
    },
    audits: {
      "largest-contentful-paint": { numericValue: 2398.72 },
      "cumulative-layout-shift": { numericValue: 0.0008 },
      "first-contentful-paint": { numericValue: 1234 },
      "total-blocking-time": { numericValue: 0 },
      "total-byte-weight": { numericValue: 833456 },
      "speed-index": { numericValue: 3210 },
      "server-response-time": { numericValue: 31.6 },
      "lcp-breakdown-insight": { details: { items: [
        { items: [{ subpart: "timeToFirstByte", duration: 72.4 }] },
      ] } },
      "meta-description": { score: 0, description: "quote \" }; and punctuation" },
      "color-contrast": { score: 0 },
      ignored: { score: 0 }, ok: { score: 1 },
      manual: { score: 0, scoreDisplayMode: "manual" },
      skipped: { score: null, scoreDisplayMode: "notApplicable" },
    },
  };
  html(dir, "encoded-name", report);
  html(dir, "", { categories, runtimeError: { code: "PROTOCOL_TIMEOUT" } });
  const run = readRun(dir);
  assert.deepEqual(run.profile, {
    lighthouseVersion: "13.8.0", chromeVersion: "158.0.8127.107", formFactor: "mobile",
    throttlingMethod: "simulate", width: 412, height: 823, rttMs: 150,
    throughputKbps: 1638.4, cpuSlowdownMultiplier: 1.2,
  });
  assert.equal(run.pages[1].error, "PROTOCOL_TIMEOUT");
  assert.equal(run.avg.seo, 97);
  assert.equal(run.valid, 1);
  assert.deepEqual(run.pages[0].failedAudits, ["meta-description", "color-contrast"]);
  assert.deepEqual(run.pages[0].metrics, {
    lcp: 2398.72, cls: 0.0008, tbt: 0, fcp: 1234, si: 3210, bytes: 833456, ttfb: 72.4,
  });
  const { profile, ...summary } = run;
  assert.deepEqual(summarize(JSON.parse(JSON.stringify(run.pages))), summary);
});

test("a server response time alone does not supply navigation TTFB", t => {
  const dir = fixture(t, [{ path: "/", ...scores }]);
  html(dir, "", { categories, audits: { "server-response-time": { numericValue: 50 } } });
  assert.equal(readRun(dir).pages[0].metrics.ttfb, null);
});

test("expanded point scores and malformed fractional scores stay distinct", t => {
  const run = readRun(fixture(t, { routes: [
    { path: "/", scores: { performance: 100, accessibility: 98, bestPractices: 90, seo: 0 } },
    { path: "/other", scores: { ...scores, seo: 1.2 } },
  ] }));
  assert.ok(run.pages[1].error);
  assert.equal(run.valid, 1);
  assert.deepEqual(run.avg, { performance: 100, accessibility: 98, "best-practices": 90, seo: 0 });
});

test("missing, malformed and executable HTML never contribute CI scores", t => {
  const dir = fixture(t, ["/", "/broken", "/missing"].map(path => ({ path, ...scores })));
  html(dir, "", "<script>window.__LIGHTHOUSE_JSON__ = (globalThis.metricsTestRan = true);</script>");
  html(dir, "broken", "<script>window.__LIGHTHOUSE_JSON__ = {");
  const run = readRun(dir);
  assert.equal(globalThis.metricsTestRan, undefined);
  assert.deepEqual(run.pages.map(p => p.error), ["INVALID_REPORT", "INVALID_REPORT", "MISSING_REPORT"]);
  assert.equal(run.total, 3);
  assert.equal(run.valid, 0);
  assert.equal(run.avg.accessibility, null);
  assert.equal(run.min.seo, null);
});

test("CI errors survive good HTML and conflicting profiles are marked", t => {
  const dir = fixture(t, [{ path: "/", ...scores, runtimeError: { code: "NO_FCP" } },
    { path: "/a", ...scores }, { path: "/b", ...scores }]);
  html(dir, "", { categories });
  html(dir, "a", { categories, configSettings: { formFactor: "desktop" } });
  html(dir, "b", { categories, configSettings: { formFactor: "mobile" } });
  const run = readRun(dir);
  assert.equal(run.pages[0].error, "NO_FCP");
  assert.equal(run.valid, 2);
  assert.equal(run.profile.mixed, true);
});

test("reject invalid inventories and broken JSON", t => {
  for (const ci of [null, {}, [], { routes: [] }, [null], [{}], [{ path: "/" }], [{ path: "/" }, { path: "/" }]]) {
    assert.throws(() => readRun(fixture(t, ci)));
  }
  const dir = fixture(t, []);
  fs.writeFileSync(path.join(dir, "ci-result.json"), "{");
  assert.throws(() => readRun(dir), SyntaxError);
});
