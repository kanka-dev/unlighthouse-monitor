const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "monitor-tests-"));
process.env.STATE_DIR = path.join(root, "state");
process.env.REPORTS_DIR = path.join(root, "reports");
process.env.SITES_FILE = path.join(root, "sites.yml");
delete process.env.MATTERMOST_WEBHOOK_URL;
const { loadSites } = require("../scripts/load-sites");
const { enqueue, finish, status, reports, job, save, file, recover } = require("../scripts/state");
const { publish, getDashboard, retention } = require("../scripts/history");
const { scannerEnv, buildArgs } = require("../scripts/scan");
const { createApi } = require("../scripts/api-server");
const notify = require("../scripts/notify");
const config = (sites) =>
  fs.writeFileSync(
    process.env.SITES_FILE,
    "defaults: {options: {mobile: true}}\nsites: " + sites + "\n",
  );
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
function configure() {
  config("[{name: Demo, url: demo.example, options: {desktop: true}, thresholds: {seo: 0}}]");
  return loadSites()[0];
}
test("merge device, validate names and sample options", () => {
  const site = configure();
  assert.equal(site.options.mobile, false);
  assert.deepEqual(buildArgs(site, "desktop").slice(-3), ["--build-static", "--no-cache", "--desktop"]);
  assert.ok(buildArgs(site, "desktop").includes("--config-file"));
  for (const entries of [
    "[{name: A.B,url: a.example},{name: A-B,url: b.example}]",
    "[{name: '---',url: a.example}]",
    "[{name: demo,url: a.example,options: {samples: -2}}]",
    "[{name: demo,url: a.example,options: {agenticPaths: ['//other.example/']}}]",
  ]) {
    config(entries);
    assert.throws(() => loadSites());
  }
});
test("no webhook import side effect and no secrets in child environment", async () => {
  const site = configure();
  assert.equal(await notify.main([], { dryRun: false }), "disabled");
  process.env.MATTERMOST_WEBHOOK_URL = "test-only";
  assert.equal(scannerEnv(site, "mobile").MATTERMOST_WEBHOOK_URL, undefined);
  delete process.env.MATTERMOST_WEBHOOK_URL;
});
test("API denies cross-origin, missing role, unknown site and duplicate runs", async (t) => {
  configure();
  const api = createApi({
    PUBLIC_URL: "https://monitor.example",
    REQUIRE_AUTHENTIK: "1",
    RUN_USERS: "operator",
  });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  t.after(() => api.close());
  const origin = "https://monitor.example";
  const headers = { origin, "x-unlighthouse-request": "dashboard", "x-authentik-username": "operator" };
  const send = (extra = {}, slug = "demo") =>
    fetch("http://127.0.0.1:" + api.address().port + "/api/run/" + slug, {
      method: "POST",
      headers: { ...headers, ...extra },
    }).then((r) => r.status);
  assert.equal(await send({ origin: "https://unknown.example" }), 403);
  assert.equal(await send({ "x-authentik-username": "viewer" }), 403);
  assert.equal(await send({ "x-unlighthouse-request": "" }), 403);
  assert.equal(await send({}, "missing"), 404);
  assert.equal(await send(), 202);
  assert.equal(await send(), 409);
  assert.equal(status().state, "queued");
  assert.equal(enqueue("all", "mobile", "cli"), null);
  assert.throws(() => finish({ id: "wrong" }, {}));
  finish(job(), { ok: false });
  assert.equal(status().locked, false);
  assert.equal(status().ok, false);
  assert.equal(await send(), 429);
});
test("valid report survives failed day and two runs on one day", () => {
  const site = configure();
  for (const seq of ["1", "2"]) {
    const id = "2026-01-01T12000000" + seq + "Z-12345678-1234-1234-1234-123456789012";
    const dir = path.join(reports, ".work", seq);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), "valid");
    publish(site, dir, {
      id,
      at: "2026-01-01T12:00:00.000Z",
      device: "desktop",
      valid: 1,
      total: 1,
      pages: [],
    });
  }
  fs.mkdirSync(path.join(reports, "demo", "2026-01-02"));
  const data = getDashboard()[0];
  assert.equal(data.runs.length, 2);
  assert.equal(data.lastAttempt.ok, false);
  assert.equal(fs.readlinkSync(path.join(reports, "demo", "latest")), data.runs[0].id);
  assert.equal(retention(1).length, 1);
  assert.equal(getDashboard()[0].runs.length, 2);
});
test("unrounded targets, zero target, only requested website and partial status", () => {
  const site = configure(),
    scores = { seo: 0, performance: 79.97, "best-practices": 100, accessibility: 100 };
  const msg = notify.message([
    {
      site,
      run: {
        pages: [{ path: "/", scores, failedAudits: ["link-name", "link-name"] },
          { path: "/bad", error: "TIMEOUT", failedAudits: ["ignored"] }],
        valid: 1,
        total: 2,
        avg: scores,
        href: "./demo/2026-01-01/",
      },
    },
  ]);
  assert.match(msg, /Perf 1\/1/);
  assert.doesNotMatch(msg, /SEO 1\/1/);
  assert.match(msg, /ungültige/);
  assert.match(msg, /link-name · 1 URL/);
  assert.doesNotMatch(msg, /ignored/);
  assert.doesNotMatch(msg, /latest/);
});
test("delivery errors are propagated", async (t) => {
  const orig = global.fetch;
  t.after(() => {
    global.fetch = orig;
    delete process.env.MATTERMOST_WEBHOOK_URL;
  });
  process.env.MATTERMOST_WEBHOOK_URL = "https://invalid.example/";
  global.fetch = async () => new Response("", { status: 503 });
  await assert.rejects(notify.main([], { dryRun: false }), /DELIVERY_503/);
});
test("optional CrUX origin query preserves zero, separates devices and handles missing data", async (t) => {
  const { queryCrux } = require("../scripts/crux");
  assert.equal(await queryCrux("https://example.com/", "mobile", ""), null);
  const request = t.mock.method(global, "fetch", async (url, opts) => {
    assert.equal(url.includes("test-only"), false);
    const body = JSON.parse(opts.body);
    assert.equal(body.origin, "https://example.com");
    if (body.formFactor === "DESKTOP") return new Response("", { status: 404 });
    assert.equal(body.formFactor, "PHONE");
    return Response.json({
      record: {
        metrics: {
          cumulative_layout_shift: { percentiles: { p75: "0.00" } },
          interaction_to_next_paint: { percentiles: { p75: 165 } },
        },
      },
    });
  });
  assert.deepEqual(await queryCrux("https://example.com/page/", "mobile", "test-only"), {
    lcp: null,
    cls: 0,
    inp: 165,
    period: undefined,
  });
  assert.equal(await queryCrux("https://example.com/", "desktop", "test-only"), null);
  assert.equal(request.mock.calls.length, 2);
});
test("interrupted job and fresh job have distinct status", () => {
  const old = enqueue("all", "default", "cli");
  save(file("status"), { ...old, state: "running" });
  finish(old, { error: "INTERRUPTED", ok: false });
  const current = enqueue("demo", "desktop", "api");
  assert.equal(status().state, "queued");
  assert.equal(status().id, current.id);
  finish(current, { ok: true });
  assert.equal(status().locked, false);
});
test("recovery keeps a completed result across the final unlink", () => {
  for (const ok of [false, true]) {
    const entry = enqueue("all", "default", "cli");
    recover();
    assert.equal(status().state, "queued");
    finish(entry, { ok, results: [{ slug: "demo", ok }] });
    const before = fs.readFileSync(file("status"));
    save(file("job"), entry);
    recover();
    recover();
    assert.equal(job(), null);
    assert.deepEqual(fs.readFileSync(file("status")), before);
  }
});
test("recovery interrupts only the corresponding running job", () => {
  const entry = enqueue("demo", "desktop", "api");
  save(file("status"), { ...entry, device: "mobile", state: "running" });
  assert.throws(recover);
  assert.deepEqual(job(), entry);
  save(file("status"), { ...entry, state: "running" });
  recover();
  assert.equal(status().error, "INTERRUPTED");
  assert.equal(status().ok, false);
  assert.equal(job(), null);
});
test("an unreadable queue is preserved and cannot report healthy", async (t) => {
  const api = createApi({});
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  t.after(() => api.close());
  const base = "http://127.0.0.1:" + api.address().port + "/api/";
  save(file("worker"), { at: new Date().toISOString() });
  const entry = enqueue("all", "default", "cli");
  try {
    for (const invalid of ['{"id":', "null", "false", "[]", "{}", JSON.stringify({ ...entry, device: "" })]) {
      save(file("job"), invalid);
      assert.throws(recover);
      assert.throws(status);
      for (const route of ["health", "status"]) assert.equal((await fetch(base + route)).status, 503);
      assert.equal(fs.readFileSync(file("job"), "utf8"), invalid);
    }
  } finally {
    save(file("job"), entry);
    finish(entry, { ok: false });
  }
  assert.equal((await fetch(base + "health")).status, 200);
});
