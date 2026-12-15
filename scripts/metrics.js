"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];
const AUDITS = {
  lcp: "largest-contentful-paint",
  cls: "cumulative-layout-shift",
  tbt: "total-blocking-time",
  fcp: "first-contentful-paint",
  si: "speed-index",
  bytes: "total-byte-weight",
  ttfb: "time-to-first-byte",
};

function categoryMap(fn) {
  return Object.fromEntries(CATEGORIES.map(id => [id, fn(id)]));
}

function summarize(pages) {
  const valid = pages.filter(page => !page.error && CATEGORIES.every(id => {
    const score = page.scores?.[id];
    return Number.isFinite(score) && score >= 0 && score <= 100;
  }));
  const avg = categoryMap(id => valid.length
    ? valid.reduce((sum, page) => sum + page.scores[id], 0) / valid.length : null);
  const min = categoryMap(id => valid.length
    ? valid.reduce((low, page) => Math.min(low, page.scores[id]), 100) : null);
  return { pages, avg, min, valid: valid.length, total: pages.length };
}

function routePath(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const url = URL.parse(value, "https://report.invalid/");
  if (!url || !["http:", "https:"].includes(url.protocol)) return null;
  return url.pathname + url.search;
}

function routeKey(value) {
  const url = new URL(value, "https://report.invalid/");
  return (url.pathname.replace(/\/+$/, "") || "/") + url.search;
}

function runtimeError(data) {
  const error = data?.runtimeError || data?.error;
  if (!error) return null;
  const code = error.code ?? error;
  return typeof code === "string" && /^[A-Z][A-Z0-9_-]{0,79}$/.test(code)
    ? code : "RUNTIME_ERROR";
}

function scoresOf(data) {
  const raw = categoryMap(id => {
    const scores = data.categories ?? data.scores ?? data;
    const value = scores[id] ?? (id === "best-practices" ? scores.bestPractices : null);
    return typeof value === "object" ? value?.score : value;
  });
  // Lighthouse scores are fractions. Some expanded exports already use points.
  const values = Object.values(raw);
  const max = !data.categories && values.some(v => Number.isFinite(v) && v > 1) &&
    values.every(v => v == null || Number.isInteger(v)) ? 100 : 1;
  return categoryMap(id => {
    const v = raw[id];
    if (!Number.isFinite(v) || v < 0 || v > max) return null;
    return max === 1 ? Number((v * 100).toFixed(10)) : v;
  });
}

function measurements(route, report) {
  // The server-response-time audit omits connection setup and redirects.
  const audits = report?.audits ?? route.audits;
  const parts = audits?.["lcp-breakdown-insight"]?.details?.items?.[0]?.items;
  const ttfb = Array.isArray(parts) ? parts.find(p => p?.subpart === "timeToFirstByte")?.duration : null;
  return Object.fromEntries(Object.entries(AUDITS).map(([key, id]) => {
    const audit = audits?.[id];
    const ci = route.metrics?.[key] ?? route.metrics?.[id];
    const value = (key === "ttfb" ? ttfb : null) ?? audit?.numericValue ?? ci?.numericValue ?? ci;
    return [key, Number.isFinite(value) && value >= 0 && audit?.scoreDisplayMode !== "error"
      ? value : null];
  }));
}

function failedAudits(report) {
  const failed = new Set();
  for (const category of ["seo", "accessibility"]) {
    const refs = report?.categories?.[category]?.auditRefs;
    if (!Array.isArray(refs)) continue;
    for (const ref of refs) {
      const { id, group } = ref ?? {};
      const audit = report.audits?.[id];
      if (typeof id !== "string" || group === "hidden" ||
          ["manual", "informative", "notApplicable", "error"].includes(audit?.scoreDisplayMode)) continue;
      if (Number.isFinite(audit?.score) && audit.score < 0.9) failed.add(id);
    }
  }
  return [...failed];
}

function profileOf(report) {
  const { formFactor, throttlingMethod, throttling, screenEmulation } = report.configSettings ?? {};
  const ua = report.environment?.hostUserAgent || report.userAgent;
  return {
    lighthouseVersion: report.lighthouseVersion ?? null,
    chromeVersion: typeof ua === "string" ? ua.match(/Chrome\/([\d.]+)/)?.[1] ?? null : null,
    formFactor: formFactor ?? null,
    throttlingMethod: throttlingMethod ?? null,
    cpuSlowdownMultiplier: throttling?.cpuSlowdownMultiplier ?? null,
    rttMs: throttling?.rttMs ?? null,
    throughputKbps: throttling?.throughputKbps ?? null,
    width: screenEmulation?.width ?? null,
    height: screenEmulation?.height ?? null,
  };
}

function readHtml(file) {
  // The standalone template stores sanitized JSON in its own script element.
  const html = fs.readFileSync(file, "utf8");
  const marker = /<script\b[^>]*>\s*window\.__LIGHTHOUSE_JSON__\s*=\s*/i.exec(html);
  if (!marker) throw new Error("Missing Lighthouse data");
  const start = marker.index + marker[0].length;
  const end = html.indexOf("</script>", start);
  if (end < 0) throw new Error("Incomplete Lighthouse data");
  return JSON.parse(html.slice(start, end).trim().replace(/;$/, ""));
}

function* reportFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* reportFiles(file);
    else if (entry.isFile() && entry.name === "lighthouse.html") yield file;
  }
}

function pageOf(route, pathname, report, problem) {
  const scores = report?.categories ? scoresOf(report) : scoresOf(route);
  const error = runtimeError(report) || runtimeError(route) || problem ||
    (Object.values(scores).includes(null) ? "INCOMPLETE_SCORES" : null);
  return {
    path: pathname,
    scores,
    metrics: measurements(route, report),
    failedAudits: failedAudits(report ?? route),
    error,
  };
}

function readRun(dir) {
  const ci = JSON.parse(fs.readFileSync(path.join(dir, "ci-result.json"), "utf8"));
  const routes = Array.isArray(ci) ? ci : ci?.routes ?? ci?.reports;
  if (!Array.isArray(routes) || !routes.length) throw new Error("Missing or empty CI routes");

  const root = path.join(dir, "reports");
  const stat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error("Invalid reports directory");

  const rows = new Map();
  for (const route of routes) {
    const pathname = routePath(route?.path ?? route?.url ?? route?.requestedUrl ?? route?.route);
    if (!pathname) throw new Error("Invalid CI route");
    if (!stat && !runtimeError(route) && Object.values(scoresOf(route)).every(v => v === null)) {
      throw new Error("Missing CI scores");
    }
    const key = routeKey(pathname);
    if (rows.has(key)) throw new Error("Duplicate CI route");
    rows.set(key, { route, pathname });
  }

  // Reduce each HTML report immediately. A run can contain hundreds of large reports.
  let profile;
  if (stat) {
    for (const file of reportFiles(root)) {
      const folder = "/" + path.relative(root, path.dirname(file)).split(path.sep).join("/");
      let report;
      let problem;
      try {
        report = readHtml(file);
        if (!report?.categories && !runtimeError(report)) problem = "INVALID_REPORT";
      } catch (error) {
        if (error.code) throw error;
        problem = "INVALID_REPORT";
      }
      const requested = routePath(report?.requestedUrl);
      const final = routePath(report?.finalDisplayedUrl ?? report?.finalUrl);
      const row = rows.get(routeKey(requested || final || folder)) ??
        (final && rows.get(routeKey(final)));
      if (!row) continue;
      if (row.page) {
        row.page.error = "DUPLICATE_REPORT";
        continue;
      }
      row.page = pageOf(row.route, row.pathname, report, problem);
      if (!row.page.error) {
        const current = profileOf(report);
        if (!profile) profile = current;
        else if (Object.keys(current).some(field => profile[field] !== current[field])) {
          profile.mixed = true;
        }
      }
    }
  }
  const pages = Array.from(rows.values(), row => row.page ??
    pageOf(row.route, row.pathname, null, stat ? "MISSING_REPORT" : null));
  return { ...summarize(pages), profile: profile ?? {} };
}

module.exports = { readRun, summarize };
