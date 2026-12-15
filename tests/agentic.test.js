"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { measure } = require("../scripts/agentic");

const target = "https://example.invalid/path?a=1&b=2";

function environment(t, extra = {}) {
  const values = {
    CHROME_PATH: process.execPath,
    LIGHTHOUSE_CHROME_FLAGS: "--disable-dev-shm-usage",
    MATTERMOST_WEBHOOK_URL: "sensitive-test-value",
    ...extra,
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

// Run a real local child for streams, exit codes and timeout handling, without Chrome.
function fakeCli(t, script) {
  const spawn = childProcess.spawn;
  return t.mock.method(childProcess, "spawn", (command, args, options) =>
    spawn(process.execPath, ["-e", script], options));
}

function output(report, code = 0) {
  return "process.stdout.write(" + JSON.stringify(JSON.stringify(report)) +
    "); process.exitCode = " + code;
}

function report(audits, ids = Object.keys(audits)) {
  const auditRefs = ids.map(id => ({ id }));
  return {
    lighthouseVersion: "13.8.0",
    categories: { "agentic-browsing": { score: 1, auditRefs } },
    audits,
  };
}

test("only applicable Agentic checks count, with a clean process environment", async t => {
  environment(t);
  const cli = fakeCli(t, output(report({
    "llms-txt": { score: 0 },
    "agent-accessibility-tree": { score: 1 },
    "cumulative-layout-shift": { scoreDisplayMode: "numeric", score: 0.9 },
    "webmcp-form-coverage": { scoreDisplayMode: "notApplicable", score: null },
    info: { scoreDisplayMode: "informative" },
    manual: { scoreDisplayMode: "manual" },
  })));
  const result = await measure(target, { timeoutMs: 5000 });
  assert.deepEqual(result, {
    passed: 2, total: 3, error: null,
    checks: [
      { id: "llms-txt", status: "failed" },
      { id: "agent-accessibility-tree", status: "passed" },
      { id: "cumulative-layout-shift", status: "passed" },
      { id: "webmcp-form-coverage", status: "notApplicable" },
      { id: "info", status: "informative" },
      { id: "manual", status: "manual" },
    ],
  });
  const [command, args, options] = cli.mock.calls[0].arguments;
  assert.equal(command, "lighthouse");
  assert.equal(args[0], target);
  assert.ok(args.includes("--only-categories=agentic-browsing"));
  assert.ok(args.includes("--output=json"));
  assert.ok(args.includes("--output-path=stdout"));
  assert.ok(args.includes("--chrome-flags=--headless=new --disable-dev-shm-usage"));
  assert.equal(options.env.CHROME_PATH, process.execPath);
  assert.equal(options.env.MATTERMOST_WEBHOOK_URL, undefined);
  assert.equal(options.env.NODE_OPTIONS, undefined);
  assert.ok(!options.shell);
});

test("unavailable and broken audits are distinguishable from failures", async t => {
  environment(t);
  fakeCli(t, output(report({ a: { scoreDisplayMode: "error" }, b: { score: null } }, ["a", "b", "c"])));
  const result = await measure(target);
  assert.deepEqual(result, {
    passed: 0, total: 0, error: "INCOMPLETE_CHECKS",
    checks: [{ id: "a", status: "error" }, { id: "b", status: "error" }, { id: "c", status: "missing" }],
  });
});

test("do not manufacture a score when no check applies", async t => {
  environment(t);
  fakeCli(t, output(report({ a: { scoreDisplayMode: "notApplicable" } })));
  assert.deepEqual(await measure(target), {
    passed: 0, total: 0, error: null, checks: [{ id: "a", status: "notApplicable" }],
  });
});

test("reject invalid reports, process failures and mismatched versions", async t => {
  environment(t);
  for (const [script, expected] of [
    [output({ lighthouseVersion: "13.6.0" }), "LIGHTHOUSE_VERSION"],
    [output({ lighthouseVersion: "13.8.0", categories: {} }), "MISSING_CATEGORY"],
    [output({ runtimeError: { code: "PROTOCOL_TIMEOUT" } }, 1), "PROTOCOL_TIMEOUT"],
    [output(report({ a: { score: 1 } }), 1), "CLI_EXIT"],
    ["console.log('{')", "INVALID_REPORT"],
  ]) {
    const cli = fakeCli(t, script);
    assert.deepEqual(await measure(target), { passed: 0, total: 0, checks: [], error: expected });
    cli.mock.restore();
  }
});

test("timeout stops the child", async t => {
  environment(t);
  const cli = fakeCli(t, "setInterval(() => {}, 5000)");
  const result = await measure(target, { timeoutMs: 75 });
  assert.equal(result.error, "TIMEOUT");
  assert.equal(cli.mock.calls[0].result.killed, true);
});

test("invalid arguments and dangerous switches cannot start Chrome", async t => {
  environment(t);
  const cli = t.mock.method(childProcess, "spawn", () => { throw new Error("unexpected spawn"); });
  for (const url of ["file:///example", "--help", "https://user:password@example.invalid/"]) {
    assert.equal((await measure(url)).error, "INVALID_URL");
  }
  assert.equal((await measure(target, { timeoutMs: 0 })).error, "INVALID_TIMEOUT");
  for (const flag of ["--ignore-certificate-errors", "--no-sandbox", "--disable-web-security"]) {
    process.env.LIGHTHOUSE_CHROME_FLAGS = flag;
    assert.equal((await measure(target)).error, "INVALID_CHROME_FLAGS");
  }
  process.env.CHROME_PATH = "";
  assert.equal((await measure(target)).error, "CHROME_PATH");
  assert.equal(cli.mock.callCount(), 0);
});

test("oversized output is bounded", async t => {
  environment(t);
  fakeCli(t, "process.stdout.write(Buffer.alloc(33 * 1024 * 1024))");
  assert.equal((await measure(target, { timeoutMs: 5000 })).error, "OUTPUT_LIMIT");
});

test("missing CLI gives a controlled startup error", async t => {
  environment(t);
  const spawn = childProcess.spawn;
  t.mock.method(childProcess, "spawn", (command, args, options) =>
    spawn(process.execPath + ".nonexistent-cli", [], options));
  assert.deepEqual(await measure(target), { passed: 0, total: 0, checks: [], error: "CLI_START" });
});
