"use strict";

const childProcess = require("node:child_process");
const path = require("node:path");

const MAX_OUTPUT = 32 * 1024 * 1024;
const ALLOWED_FLAGS = new Set([
  "--headless", "--headless=new", "--disable-dev-shm-usage", "--disable-gpu",
  "--disable-gpu-shader-disk-cache", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
]);

function failure(error) {
  return { passed: 0, total: 0, checks: [], error };
}

function statusOf(audit) {
  if (!audit) return "missing";
  const mode = audit.scoreDisplayMode;
  if (["notApplicable", "manual", "informative", "error"].includes(mode)) return mode;
  if (!Number.isFinite(audit.score) || audit.score < 0 || audit.score > 1) return "error";
  // Lighthouse's pass rating also applies to numeric audits such as CLS.
  return audit.score >= 0.9 ? "passed" : "failed";
}

function resultOf(report) {
  if (report?.runtimeError) {
    const code = report.runtimeError.code;
    return failure(typeof code === "string" && /^[A-Z0-9_-]{1,80}$/.test(code)
      ? code : "RUNTIME_ERROR");
  }
  if (report?.lighthouseVersion !== "13.8.0") return failure("LIGHTHOUSE_VERSION");
  const refs = report.categories?.["agentic-browsing"]?.auditRefs;
  if (!Array.isArray(refs) || !refs.length) return failure("MISSING_CATEGORY");

  const checks = [];
  const seen = new Set();
  let passed = 0;
  let total = 0;
  let error = null;
  for (const ref of refs) {
    if (ref?.group === "hidden") continue;
    const id = ref?.id;
    if (typeof id !== "string" || !id || seen.has(id)) return failure("INVALID_REPORT");
    seen.add(id);
    const status = statusOf(report.audits?.[id]);
    checks.push({ id, status });
    if (status === "passed") passed++;
    if (status === "passed" || status === "failed") total++;
    if (status === "error" || status === "missing") error = "INCOMPLETE_CHECKS";
  }
  return { passed, total, checks, error };
}

function browserEnv() {
  const env = {};
  for (const key of ["PATH", "CHROME_PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "TZ", "SystemRoot"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

async function measure(url, { timeoutMs = 120000 } = {}) {
  const target = URL.parse(url);
  if (!target || !["https:", "http:"].includes(target.protocol) || target.username || target.password) {
    return failure("INVALID_URL");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) {
    return failure("INVALID_TIMEOUT");
  }
  const env = browserEnv();
  if (!path.isAbsolute(env.CHROME_PATH || "")) return failure("CHROME_PATH");
  const flags = (process.env.LIGHTHOUSE_CHROME_FLAGS || "--disable-gpu --disable-gpu-shader-disk-cache").split(/\s+/).filter(Boolean);
  if (flags.some(flag => !ALLOWED_FLAGS.has(flag))) return failure("INVALID_CHROME_FLAGS");
  if (!flags.some(flag => flag.startsWith("--headless"))) flags.unshift("--headless=new");

  const args = [target.href, "--only-categories=agentic-browsing", "--quiet",
    "--output=json", "--output-path=stdout", "--chrome-flags=" + flags.join(" ")];
  return new Promise(resolve => {
    let child;
    try {
      child = childProcess.spawn("lighthouse", args, {
        env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
      });
    } catch {
      return resolve(failure("CLI_START"));
    }

    const chunks = [];
    let bytes = 0;
    let stopped;
    let force;
    function stop(reason) {
      if (stopped) return;
      stopped = reason;
      // Give chrome-launcher a chance to clean up its own Chromium process.
      child.kill("SIGINT");
      force = setTimeout(() => child.kill("SIGKILL"), 2000);
    }
    const timer = setTimeout(() => stop("TIMEOUT"), timeoutMs);
    child.stdout.on("data", chunk => {
      if (stopped) return;
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT) return stop("OUTPUT_LIMIT");
      chunks.push(chunk);
    });
    child.stdout.on("error", () => stop("CLI_OUTPUT"));
    child.once("error", () => { stopped ||= "CLI_START"; });
    child.once("close", code => {
      clearTimeout(timer);
      clearTimeout(force);
      if (stopped) return resolve(failure(stopped));
      let report;
      try {
        report = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return resolve(failure(code === 0 ? "INVALID_REPORT" : "CLI_EXIT"));
      }
      if (code !== 0 && !report?.runtimeError) return resolve(failure("CLI_EXIT"));
      resolve(resultOf(report));
    });
  });
}

module.exports = { measure };
