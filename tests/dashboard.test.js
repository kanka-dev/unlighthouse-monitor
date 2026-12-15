"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { createView } = require("../scripts/dashboard-view");
const { ratings } = require("../scripts/score-rating");
const view = createView(ratings);

const attack = '</script><img src=x onerror="alert(1)">';
function page(path, value, lcp = null, failedAudits = [], error = null) {
  return { path, scores: { performance: value, accessibility: 98, "best-practices": 99, seo: 90 },
    metrics: { cls: 0, lcp, bytes: 123400 }, failedAudits, error };
}
function run(id, at, pages, device = "mobile") {
  return { id, at, device, href: "alpha/" + id + "/", pages, avg: pages[0].scores,
    total: pages.length, valid: pages.filter(p => !p.error).length, profile: {},
    agentic: [], crux: null };
}
function fixture() {
  const current = run("retry", "2026-12-14T06:00:00Z", [
    page("/", 79.99, 1500, ["color-contrast", "link-name", attack]),
    page("/new/", 0, 2900, ["link-name"]),
    page("/failed/", 1, 50000, ["excluded"], "PROTOCOL_TIMEOUT"),
    page("/?q=" + attack, 100),
  ]);
  current.profile = { lighthouseVersion: "13.8" };
  current.crux = { lcp: 1400, inp: 180, cls: 0 };
  current.agentic = [{ path: "/", passed: 1, total: 2, error: "INCOMPLETE_CHECKS",
    checks: ["passed", "failed", "notApplicable", "missing", "error"].map(status => ({ id: attack, status })) }];
  const previous = run("old", "2026-12-07T00:00:00Z",
    [page("/", 70, 1600, ["color-contrast"]), page("/gone/", 99)]);
  previous.profile = { lighthouseVersion: "13.6" };
  return { name: "Alpha", slug: "alpha", url: "alpha.example", thresholds: { seo: 0, performance: 80 },
    lastAttempt: { at: "2026-12-15T00:30:00Z", ok: false, error: "TIMEOUT" + attack },
    runs: [current, run("early", "2026-12-14T01:00:00Z", [page("/", 93)]),
      run("desk", "2026-12-09T00:00:00Z", [page("/desktop-only", 85)], "desktop"), previous] };
}

test("weekly pairs use only matching valid paths and devices, excluding same-week retries", () => {
  const site = fixture();
  const [current, retry, desktop, prior] = site.runs;
  assert.equal(view.previousWeek(site.runs, current), prior);
  assert.equal(view.previousWeek([current, retry, desktop], current), undefined);
  assert.equal(view.previousWeek([prior], { ...current, at: "2026-12-21" }), undefined);
  current.pages[0].scores.seo = 0;
  const stats = view.compare(site, current, prior);
  assert.equal(stats.common, 1);
  assert.equal(stats.scores.performance.count, 3);
  assert.equal(stats.scores.performance.below, 2);
  assert.equal(stats.scores.performance.worst.path, "/new/");
  assert.equal(stats.scores.seo.below, 0);
  assert.equal(stats.scores.performance.change, 79.99 - 70);
  assert.equal(stats.lab.lcp.value, 2900);
  assert.equal(stats.lab.lcp.change, -100);
  assert.equal(stats.lab.lcp.pairs, 1);
  assert.equal(stats.lab.cls.value, 0);
  assert.equal(stats.lab.fcp.value, null);
  assert.equal(stats.lab.fcp.change, null);
  const filtered = view.pageRows(site, current, stats, "lcp", "/", false);
  assert.ok(filtered.indexOf("/new/") < filtered.indexOf("1.500 ms"));
  assert.match(filtered.replaceAll("<wbr>", ""), /PROTOCOL_TIMEOUT/);
  assert.doesNotMatch(filtered, /<img/);
});

test("unsafe links are never emitted, absent and zero Agentic results stay distinct", () => {
  const site = fixture();
  const run = site.runs[1];
  for (const href of ["javascript:alert(1)", "//other.example/", "alpha/../beta/", "alpha/%2e%2e/", "alpha/x\x22/"]) {
    assert.equal(view.raw(site, { href }, "Text"), "Text");
  }
  assert.equal(view.external(site, "//other.example/", "Text"), "Text");
  assert.equal(view.external(site, "javascript:alert(1)", "Text"), "Text");
  const render = () => view.summary(site, run, null, view.compare(site, run), true, false);
  assert.match(render(), /keine Ergebnisse/);
  run.agentic = [{ path: "/", passed: 0, total: 0, checks: [] }];
  assert.match(render(), /Keine anwendbaren Prüfungen/);
  assert.doesNotMatch(render(), /0 von 0 bestanden/);
});

test("time windows exclude later attempts, other devices and the far boundary", () => {
  const runs = Array.from({ length: 370 }, (_, i) =>
    run(String(i), new Date(Date.UTC(2026, 11, 15 - i)).toISOString(), [page("/", 90)]));
  runs.splice(4, 0, run("desktop", runs[4].at, [page("/", 90)], "desktop"));
  for (const n of [30, 90, 365]) {
    const range = view.timeline(runs, runs[1], n);
    assert.equal(range.length, n);
    assert.equal(range.at(-1).id, String(n));
    assert.equal(range[0].id, "1");
  }
  assert.equal(view.timeline(runs, runs[1], 0).length, 12);
});

test("shared findings count each valid page once for each audit", () => {
  const site = fixture();
  const second = run("second", "2026-12-13", [page("/", 70, 123, ["link-name", "link-name"])]);
  const top = view.frequent([{ site, run: site.runs[0] }, { site: { slug: "second" }, run: second }]);
  assert.equal(top[0].id, "link-name");
  assert.equal(top[0].count, 3);
  assert.equal(top[0].sites.size, 2);
  assert.ok(!top.some(g => g.id === "excluded"));
});

function build(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of ["build-index", "dashboard-client", "dashboard-view", "score-rating"]) {
    fs.copyFileSync(path.join(__dirname, "../scripts", file + ".js"), path.join(dir, file + ".js"));
  }
  const data = [fixture(), { name: "PrivateBeta", url: "beta.example", slug: "beta", runs: [] }];
  fs.writeFileSync(path.join(dir, "history.js"), "exports.getDashboard = () => " + JSON.stringify(data));
  const out = path.join(dir, "reports");
  function exec(...args) {
    const result = spawnSync(process.execPath, args, {
      cwd: dir, env: { ...process.env, REPORTS_DIR: out }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
  exec("-e", 'require("node:assert").equal(typeof require("./build-index").main, "function")');
  assert.equal(fs.existsSync(out), false);
  exec("build-index.js");
  exec("-e", 'require("./build-index").main()');
  assert.equal(fs.readdirSync(out).length, 5);
  return name => fs.readFileSync(path.join(out, name + ".html"), "utf8").replaceAll("\r\n", "\n");
}
function executable(html) {
  const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const hash = createHash("sha256").update(source).digest("base64");
  assert.ok(html.includes("'sha256-" + hash + "'"));
  return new vm.Script(source);
}

test("CLI emits isolated printable documents with bounded scripts and no remote assets", t => {
  const read = build(t);
  const index = read("index");
  const report = read("bericht-alpha-mobile");
  const detail = read("detail-alpha-mobile");
  assert.match(index, /PrivateBeta/);
  assert.match(index, /P75 · LCP 2.900 ms/);
  assert.match(index, /Agentic Browsing · 1\/2 \(unvollständig\)/);
  assert.match(index, /Noch keine gültige Messung/);
  assert.match(index, /fehlgeschlagen/);
  assert.match(index, /href=".\/alpha\/retry\/"/);
  assert.match(index, /href=".\/detail-alpha-desktop.html"/);
  assert.match(index, /3 von 4 Seiten gültig/);
  assert.match(detail, /alpha\/early\//);
  assert.match(read("bericht-alpha-desktop"), /desktop-only/);
  for (const html of [index, detail, report]) {
    assert.doesNotMatch(html, /<img|<script src|<iframe|<link |innerHTML|<\/script><img/i);
    executable(html);
  }
  for (const html of [report, detail]) assert.doesNotMatch(html, /PrivateBeta|beta\.example|desktop-only/);
  assert.doesNotMatch(report, /\/api\/|PROTOCOL_TIMEOUT|INCOMPLETE_CHECKS|excluded|TIMEOUT/);
  assert.match(report, /window.print/);
  assert.match(report, /1 von 2 bestanden · unvollständig/);
  assert.match(report, /nicht anwendbar/);
  assert.match(report, /fehlt/);
  assert.match(report, /link-name · 2 URLs · 1 neu · 0 bekannt · 1 ohne Vergleich/);
  assert.match(report, /color-contrast · 1 URL · 0 neu · 1 bekannt/);
  assert.match(report, /123,4 kB/);
  assert.match(report, /INP 180 ms/);
  assert.match(report, /Geänderte Messbedingungen/);
});

function controls() {
  const elements = new Map();
  return id => {
    if (!elements.has(id)) elements.set(id, {
      value: "", dataset: {}, addEventListener(event, callback) { this[event] = callback; },
      replaceChildren(html) { this.html = html; },
    });
    return elements.get(id);
  };
}

test("browser detail selection updates comparison, sorting and issue filters", t => {
  const html = build(t)("detail-alpha-mobile");
  const get = controls();
  get("history").textContent = html.match(/id="history">([\s\S]*?)<\/script>/)[1];
  get("run").value = "0";
  get("sort").value = "performance";
  const DOMParser = class {
    parseFromString(text) { return { body: { childNodes: [text] } }; }
  };
  executable(html).runInNewContext({ document: { getElementById: get }, URL, DOMParser });
  assert.match(get("summary").html, /Vorwoche/);
  assert.doesNotMatch(get("summary").html, /<img/);
  get("period").value = "90";
  get("period").change();
  assert.match(get("summary").html, /90 Tage bis zum gewählten Lauf · 3 Messungen/);
  get("baseline").value = "1";
  get("baseline").change();
  assert.match(get("summary").html, /Referenz/);
  get("issues").checked = true;
  get("path").value = "failed";
  get("page-filter").input();
  assert.match(get("pages").html, /1 von 4 URLs/);
  get("run").value = "2";
  get("run").change();
  assert.match(get("pages").html, /Keine passenden Seiten/);
});

test("overview filters, required header, conflict polling, idle recovery and safe error status", async t => {
  const get = controls();
  const rows = [{ dataset: { site: "Alpha", device: "mobile", result: "error below" } }];
  const buttons = [get("one"), get("all")];
  buttons[0].dataset.runSite = "alpha";
  const document = { getElementById: get, querySelectorAll: s => s === "[data-result]" ? rows : buttons };
  const calls = [], timers = [];
  const responses = [
    { ok: true, json: () => ({ state: "idle" }) }, { status: 409 },
    { ok: true, json: () => ({ state: "running", scope: attack }) },
    { ok: true, json: () => ({ state: "idle", ok: false }) }, { status: 403 },
  ];
  executable(build(t)("index")).runInNewContext({ document, location: { protocol: "https:" },
    confirm: () => true, setTimeout: f => timers.push(f),
    fetch(url, options) { calls.push({ url, options }); return responses.shift(); } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get("one").disabled, false);
  get("state").value = "below";
  get("device").value = "desktop";
  get("filters").input();
  assert.equal(rows[0].hidden, true);
  get("device").value = "mobile";
  get("filters").input();
  assert.equal(rows[0].hidden, false);
  await get("one").click();
  assert.equal(calls[1].url, "./api/run/alpha");
  assert.equal(calls[1].options.method, "POST");
  assert.equal(calls[1].options.headers["X-Unlighthouse-Request"], "dashboard");
  await timers.shift()();
  assert.equal(get("one").disabled, true);
  assert.ok(get("run-status").textContent.includes(attack));
  await timers.shift()();
  assert.match(get("run-status").textContent, /Fehlern/);
  await get("all").click();
  assert.equal(calls.at(-1).url, "./api/run");
  assert.match(get("run-status").textContent, /Startberechtigung/);
});
