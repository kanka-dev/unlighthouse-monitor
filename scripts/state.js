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
const job = () => read(file("job"));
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
module.exports = { state, reports, save, read, file, now, job, enqueue, status, finish };
