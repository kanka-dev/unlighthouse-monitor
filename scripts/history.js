const fs = require("node:fs");
const path = require("node:path");
const { loadSites } = require("./load-sites");
const { state, reports, save, file, read, now } = require("./state");
const { readRun } = require("./metrics");

const datePattern = /^\d{4}-\d\d-\d\d(?:T\d{6}\d{3}Z-[0-9a-f-]{36})?$/;
const compact = (slug, id) => path.join(state, "history", slug, id + ".json");
const attempt = (slug) => file("attempt-" + slug);
function snapshot(slug, run) {
  save(compact(slug, run.id), { ...run, version: 1 });
}
function remember(slug, info) {
  save(attempt(slug), info);
}
function legacy(dir, id) {
  if (!fs.existsSync(path.join(dir, "index.html"))) throw new Error("Missing report");
  const data = readRun(dir);
  if (!data.valid) throw new Error("No valid pages");
  return {
    id,
    at: id.length === 10 ? id + "T00:00:00.000Z" : fs.statSync(dir).mtime.toISOString(),
    device: data.profile.formFactor || "mobile",
    ...data,
    agentic: [],
    crux: null,
  };
}
function siteHistory(site, { cache = true } = {}) {
  const root = path.join(reports, site.slug);
  const dir = path.join(state, "history", site.slug);
  const ids = new Set();
  if (fs.existsSync(root))
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (d.isDirectory() && datePattern.test(d.name)) ids.add(d.name);
    }
  if (fs.existsSync(dir))
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith(".json") && datePattern.test(f.slice(0, -5))) ids.add(f.slice(0, -5));
    }
  let lastAttempt = read(attempt(site.slug));
  const runs = [];
  for (const id of [...ids].sort().reverse()) {
    const location = path.join(root, id);
    const href = fs.existsSync(path.join(location, "index.html"))
      ? "./" + site.slug + "/" + id + "/"
      : null;
    try {
      let run = read(compact(site.slug, id));
      if (!run || run.version !== 1) {
        run = legacy(location, id);
        if (cache) snapshot(site.slug, run);
      }
      if (!run.valid) throw new Error("No valid pages");
      if (!lastAttempt)
        lastAttempt = {
          at: run.at,
          ok: run.valid === run.total,
          error: run.valid === run.total ? null : "PARTIAL",
        };
      runs.push({ ...run, href });
    } catch (e) {
      if (e.code === "EACCES" || e.code === "ENOSPC") throw e;
      if (!lastAttempt)
        lastAttempt = {
          at: id.slice(0, 10) + "T00:00:00.000Z",
          ok: false,
          error: "MISSING_OR_INVALID_REPORT",
        };
    }
  }
  return { ...site, runs, lastAttempt };
}
function getDashboard() {
  return loadSites().map((site) => siteHistory(site));
}
function publish(site, src, run) {
  if (!datePattern.test(run.id) || !run.valid || run.id.length === 10) throw new Error("Invalid run");
  const dest = path.join(reports, site.slug);
  fs.mkdirSync(dest, { recursive: true });
  const next = path.join(dest, ".link-" + run.id);
  fs.renameSync(src, path.join(dest, run.id));
  snapshot(site.slug, run);
  const aliases = ["latest-" + run.device];
  if (run.device === (site.options.desktop ? "desktop" : "mobile")) aliases.push("latest");
  for (const alias of aliases) {
    fs.symlinkSync(run.id, next, "dir");
    fs.renameSync(next, path.join(dest, alias));
  }
}
function retention(days = 180) {
  if (!Number.isInteger(days) || days < 1) throw new Error("Invalid retention");
  const before = Date.now() - days * 86400000;
  const candidates = [];
  for (const site of getDashboard()) {
    const dir = path.join(reports, site.slug);
    const keep = new Set();
    for (const alias of ["latest", "latest-mobile", "latest-desktop"]) {
      const p = path.join(dir, alias);
      if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink())
        keep.add(path.basename(fs.readlinkSync(p)));
    }
    for (const device of ["mobile", "desktop"])
      keep.add(site.runs.find((r) => r.device === device)?.id);
    for (const r of site.runs)
      if (
        r.href &&
        !keep.has(r.id) &&
        Date.parse(r.at) < before &&
        fs.existsSync(compact(site.slug, r.id))
      ) {
        const p = path.join(dir, r.id);
        if (path.dirname(p) !== dir || !fs.lstatSync(p).isDirectory()) continue;
        candidates.push({ slug: site.slug, id: r.id });
      }
  }
  save(file("retention"), { at: now(), days, candidates });
  return candidates;
}
if (require.main === module)
  console.log(JSON.stringify(retention(Number(process.env.RETENTION_DAYS || 180))));
module.exports = { getDashboard, siteHistory, snapshot, remember, publish, retention };
