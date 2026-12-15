const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { reports, now } = require("./state");
const { publish, remember } = require("./history");
const { readRun } = require("./metrics");
const { measure } = require("./agentic");
const { queryCrux } = require("./crux");

function buildArgs(site, device, urls) {
  const config = process.env.UNLIGHTHOUSE_CONFIG || "/app/unlighthouse.config.ts";
  const args = [
    "--site",
    site.url,
    "--config-file",
    config,
    "--build-static",
    "--no-cache",
    "--" + device,
  ];
  const o = site.options;
  if (o.enableI18nPages) args.push("--enable-i18n-pages");
  if (o.disableDynamicSampling) args.push("--disable-dynamic-sampling");
  if (o.samples) args.push("--samples", String(o.samples));
  if (urls?.length) args.push("--urls", urls.join(","));
  return args;
}
function scannerEnv(site, device) {
  const env = {};
  for (const key of [
    "HOME",
    "PATH",
    "TZ",
    "LANG",
    "TMPDIR",
    "CHROME_PATH",
    "PUPPETEER_EXECUTABLE_PATH",
    "NODE_ENV",
    "SCAN_WORKERS",
    "SCAN_CPU_FACTOR",
  ])
    if (process.env[key]) env[key] = process.env[key];
  return { ...env, SCAN_DEVICE: device, SCAN_THROTTLE: site.options.throttle === false ? "off" : "on" };
}
function invoke(site, device, cwd, urls, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn("unlighthouse-ci", buildArgs(site, device, urls), {
      cwd,
      env: scannerEnv(site, device),
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let expired = false;
    function stop(signal) {
      if (child.pid)
        try {
          process.kill(-child.pid, signal);
        } catch {}
    }
    // A separate process group keeps timeout cleanup local to this scan.
    const timer = setTimeout(() => {
      expired = true;
      stop("SIGKILL");
    }, timeout);
    child.stderr.resume();
    child.once("error", () => {
      clearTimeout(timer);
      reject(new Error("CLI_START"));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      stop("SIGKILL");
      if (expired) return reject(new Error("TIMEOUT"));
      if (code !== 0) return reject(new Error("CLI_EXIT_" + code));
      resolve();
    });
  });
}
async function scan(site, requested = "default", only = null) {
  const device = requested === "default" ? (site.options.desktop ? "desktop" : "mobile") : requested;
  const at = now(),
    id = at.replace(/[:.]/g, "") + "-" + randomUUID();
  const stage = path.join(reports, ".work", id);
  const minutes = Number(site.options.timeoutMinutes || process.env.SITE_TIMEOUT_MINUTES || 75);
  const deadline = Date.now() + minutes * 60000;
  const info = { id, at, device, ok: false, error: null, slug: site.slug };
  remember(site.slug, { ...info, error: "RUNNING" });
  try {
    fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) throw new Error("INVALID_TIMEOUT");
    const output = path.join(stage, ".unlighthouse");
    await invoke(site, device, stage, only, minutes * 60000);
    if (
      !fs.statSync(path.join(output, "index.html")).size ||
      !fs.statSync(path.join(output, "assets", "payload.js")).size ||
      !fs.statSync(path.join(output, "reports")).isDirectory()
    )
      throw new Error("INCOMPLETE_OUTPUT");
    let data;
    try {
      data = readRun(output);
    } catch {
      throw new Error("INVALID_REPORT");
    }
    if (!data.valid) throw new Error("NO_VALID_PAGES");
    if (data.profile.formFactor !== device || data.profile.mixed) throw new Error("PROFILE_MISMATCH");
    const run = {
      ...data,
      id,
      at,
      device,
      href: "./" + site.slug + "/" + id + "/",
      agentic: [],
      crux: null,
      retries: [],
    };
    const failed = data.pages.filter((p) => p.error);
    // Keep retries separate from the immutable first-pass results.
    for (const page of failed.slice(0, 3)) {
      if (Date.now() + 20000 >= deadline || !/^\/(?!\/)[^,\\?#\s]*$/.test(page.path)) continue;
      const dir = path.join(stage, "retry-" + randomUUID());
      fs.mkdirSync(dir);
      try {
        await invoke(site, device, dir, [page.path], Math.min(120000, deadline - Date.now()));
        const retry = readRun(path.join(dir, ".unlighthouse"));
        run.retries.push({
          path: page.path,
          ok: retry.pages.some((p) => p.path === page.path && !p.error),
        });
      } catch {
        run.retries.push({ path: page.path, ok: false });
      }
    }
    if ((site.options.agentic ?? process.env.AGENTIC_ENABLED !== "0") && device === "mobile") {
      for (const p of site.options.agenticPaths || [new URL(site.url).pathname]) {
        const remaining = deadline - Date.now();
        const result =
          remaining < 15000
            ? { error: "TIME_BUDGET", checks: [], passed: 0, total: 0 }
            : await measure(new URL(p, site.url).href, { timeoutMs: Math.min(120000, remaining) });
        run.agentic.push({ path: p, ...result });
      }
    }
    if (site.options.crux !== false && process.env.CRUX_API_KEY) {
      try {
        run.crux = await queryCrux(site.url, device);
      } catch {
        run.cruxError = true;
      }
    }
    publish(site, output, run);
    info.ok = data.total === data.valid;
    info.error = info.ok ? null : "PARTIAL";
    info.valid = data.valid;
    info.total = data.total;
    info.agenticErrors = run.agentic.filter((a) => a.error).length;
    info.retryOk = run.retries.filter((r) => r.ok).length;
    return { ...info, run };
  } catch (e) {
    info.error = /^[A-Z0-9_]{2,50}$/.test(e.message) ? e.message : "SCAN_FAILED";
    console.error("[scan]", site.slug, info.error, e.code || "");
    return info;
  } finally {
    remember(site.slug, { ...info, finishedAt: now() });
    // Only this invocation's unique staging tree, never a published directory.
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
module.exports = { scan, buildArgs, scannerEnv };
