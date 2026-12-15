#!/usr/bin/env node
const fs = require("node:fs");
const { setTimeout: wait } = require("node:timers/promises");
const { loadSites } = require("./load-sites");
const { save, read, file, now, job, enqueue, finish } = require("./state");
const { scan } = require("./scan");
const { retention } = require("./history");
const notify = require("./notify");

async function processJob(entry) {
  const startedAt = now(),
    results = [];
  const info = { startedAt, ok: false, delivery: "pending", sites: 0, results: [] };
  const update = (extra) => save(file("status"), { ...entry, ...info, ...extra, state: "running" });
  try {
    const sites = loadSites().filter((s) => entry.scope === "all" || s.slug === entry.scope);
    if (!sites.length) throw new Error("Unknown scope");
    info.sites = sites.length;
    update({});
    for (const site of sites) {
      update({ current: site.slug });
      console.log("[scan] start", entry.id, site.slug);
      try {
        const { run, ...result } = await scan(site, entry.device);
        results.push({ site, run, error: result.error });
        info.results.push(result);
        console.log(
          "[scan] finish",
          entry.id,
          site.slug,
          result.valid || 0,
          result.total || 0,
          result.error || "OK",
        );
      } catch {
        info.results.push({ slug: site.slug, ok: false, error: "PUBLISH_FAILED" });
        results.push({ site, error: "PUBLISH_FAILED" });
      }
    }
    info.ok = info.results.every((r) => r.ok);
    try {
      require("./build-index").main();
      info.retentionCandidates = retention(Number(process.env.RETENTION_DAYS || 180)).length;
    } catch (e) {
      info.ok = false;
      info.dashboardError = true;
      console.error("[dashboard]", e.code || e.name);
    }
    try {
      info.delivery = await notify.main(results);
    } catch {
      info.delivery = "failed";
      info.ok = false;
    }
  } catch {
    info.error = "JOB_FAILED";
    info.ok = false;
  } finally {
    if (entry.scope === "all" && entry.device === "default") {
      save(file("last-full"), { ...info, finishedAt: now() });
      if (info.ok) save(file("last-success"), { at: startedAt });
    }
    const result = { ...info, finishedAt: now() };
    if (entry.source === "cli") save(file("receipt-" + entry.id), result);
    finish(entry, result);
  }
  return info.ok;
}
async function main(argv = process.argv.slice(2)) {
  const args = require("node:util").parseArgs({
    args: argv,
    options: { site: { type: "string" }, device: { type: "string" } },
  });
  const scope = args.values.site || "all",
    device = args.values.device || "default";
  if (
    !["default", "mobile", "desktop"].includes(device) ||
    !loadSites().some((s) => scope === "all" || s.slug === scope)
  )
    throw new Error("Invalid request");
  const alive = () => Date.now() - Date.parse(read(file("worker"))?.at) < 90000;
  if (!alive()) throw new Error("Runner offline");
  const entry = enqueue(scope, device, "cli");
  if (!entry) return 2;
  const receipt = file("receipt-" + entry.id);
  for (;;) {
    await wait(1500);
    const done = read(receipt);
    if (done) {
      fs.unlinkSync(receipt);
      return done.ok ? 0 : 1;
    }
    if (!alive() || job()?.id !== entry.id) return 1;
  }
}
if (require.main === module)
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error("Unable to schedule scan");
      process.exitCode = 1;
    });
module.exports = { processJob, main };
