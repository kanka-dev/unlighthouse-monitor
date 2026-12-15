#!/usr/bin/env node
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const { save, read, file, now, job, finish } = require("./state");
const monitor = require("./monitor");
const { processJob } = require("./run-all");

async function scheduler() {
  // The scheduler process owns the volume-wide flock for its entire lifetime.
  const old = job();
  if (old && read(file("status"))?.id === old.id) finish(old, { ok: false, error: "INTERRUPTED" });
  const pulse = () => {
    save(file("worker"), { at: now() });
    monitor.pulse();
  };
  monitor.diskUsage();
  const usage = setInterval(monitor.diskUsage, 3600000);
  pulse();
  if (
    !require("node:fs").existsSync(require("node:path").join(require("./state").reports, "index.html"))
  )
    require("./build-index").main();
  const heartbeat = setInterval(pulse, 15000);
  const cron = spawn("supercronic", ["-passthrough-logs", "/app/crontab"], { stdio: "inherit" });
  let stopping = false;
  const stop = () => {
    stopping = true;
    cron.kill("SIGTERM");
  };
  for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, stop);
  cron.once("exit", () => {
    if (!stopping) process.exitCode = 1;
    stopping = true;
  });
  try {
    while (!stopping) {
      const entry = job();
      if (entry) await processJob(entry);
      else await wait(1500);
    }
  } finally {
    clearInterval(heartbeat);
    clearInterval(usage);
    stop();
  }
}
scheduler().catch((error) => {
  console.error("Scheduler stopped", error.code || error.name);
  process.exit(1);
});
