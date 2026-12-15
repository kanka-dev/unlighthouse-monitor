const path = require("node:path");
const { execFile } = require("node:child_process");
const { read, file, save, status, reports, job } = require("./state");
let bytes = read(path.join(reports, ".monitor.json"))?.bytes || 0;
let checking = false;
function diskUsage() {
  if (checking) return;
  checking = true;
  execFile("du", ["-sk", reports], { timeout: 120000 }, (err, out) => {
    checking = false;
    const n = parseInt(out, 10);
    if (!err && Number.isFinite(n)) bytes = n * 1024;
  });
}
function stats() {
  const full = read(file("last-full"), {}),
    success = read(file("last-success"));
  const current = status(),
    pending = job();
  const start = Date.parse(pending?.createdAt || current.startedAt);
  const end = pending ? Date.now() : Date.parse(current.finishedAt);
  const duration = Number.isFinite(end - start) ? Math.max(0, Math.floor((end - start) / 1000)) : 0;
  // Historical status predates this monitoring series. Keep unknown success at zero.
  const results = full.results || [];
  return {
    timestamp: Math.floor(Date.now() / 1000),
    lastSuccess: Math.floor(Date.parse(success?.at) / 1000) || 0,
    running: Number(Boolean(pending)),
    duration,
    failed: Number(full.ok === false),
    invalidPages: results.reduce((n, r) => n + ((r.total || 0) - (r.valid || 0)), 0),
    stale: Number(Boolean(pending) && (current.state === "queued" ? duration > 120 : duration > 21600)),
    deliveryFailed: Number(full.delivery === "failed" || current.delivery === "failed"),
    bytes,
  };
}
function pulse() {
  save(path.join(reports, ".monitor.json"), stats(), 0o644);
}
module.exports = { pulse, diskUsage, stats };
