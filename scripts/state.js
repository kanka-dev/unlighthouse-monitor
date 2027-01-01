const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const state = process.env.STATE_DIR || "/state";
const reports = process.env.REPORTS_DIR || "/reports";
const file = (name) => path.join(state, name + ".json");
const now = () => new Date().toISOString();
function save(filename, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const tmp = filename + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, typeof data === "string" ? data : JSON.stringify(data), {
      mode,
      flag: "wx",
      flush: true,
    });
    fs.renameSync(tmp, filename);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
function read(filename, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filename, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}
const absent = Symbol("absent");
function timestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}
function job() {
  const entry = read(file("job"), absent);
  if (entry === absent) return null;
  if (
    typeof entry?.id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(entry.id) ||
    typeof entry.scope !== "string" ||
    entry.scope.length > 100 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.scope) ||
    !["default", "mobile", "desktop"].includes(entry.device) ||
    !["api", "cli"].includes(entry.source) ||
    !timestamp(entry.createdAt)
  )
    throw new Error("Invalid queued job");
  return entry;
}
function enqueue(scope, device, source) {
  const entry = { id: randomUUID(), scope, device, source, createdAt: now() };
  const tmp = file(entry.id);
  save(tmp, entry);
  try {
    fs.linkSync(tmp, file("job"));
    return entry;
  } catch (e) {
    if (e.code === "EEXIST") return null;
    throw e;
  } finally {
    fs.unlinkSync(tmp);
  }
}
function status() {
  const queued = job();
  const last = read(file("status"), { state: "idle" });
  if (!queued) return { ...last, state: "idle", locked: false };
  if (last.id !== queued.id) return { ...queued, state: "queued", locked: true };
  return { ...last, locked: true };
}
function finish(entry, result) {
  if (job()?.id !== entry.id) throw new Error("Lost job ownership");
  save(file("status"), { ...entry, ...result, finishedAt: now(), state: "idle" });
  fs.unlinkSync(file("job"));
}
// Only the scheduler calls this, while holding the worker lock.
function recover() {
  const entry = job();
  if (!entry) return;
  const last = read(file("status"), absent);
  if (last === absent) return;
  if (last?.state === "idle" && typeof last.id === "string" && last.id !== entry.id) return;
  if (!Object.keys(entry).every((key) => last?.[key] === entry[key]))
    throw new Error("Inconsistent job status");
  if (last.state === "running") return finish(entry, { ok: false, error: "INTERRUPTED" });
  if (last.state !== "idle" || !timestamp(last.finishedAt) || typeof last.ok !== "boolean")
    throw new Error("Invalid final status");
  // finish() persisted the result before the previous process stopped.
  if (job()?.id !== entry.id) throw new Error("Lost job ownership");
  fs.unlinkSync(file("job"));
}
module.exports = { state, reports, save, read, file, now, job, enqueue, status, finish, recover };
