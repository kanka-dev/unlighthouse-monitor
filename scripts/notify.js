#!/usr/bin/env node
const { categories } = require("./load-sites");
const { scoreRating, ratings } = require("./score-rating");
const { frequent } = require("./dashboard-view").createView(ratings);
const { getDashboard } = require("./history");

const safe = (s) => String(s).replace(/[\r\n|[\]@<>`]/g, " ");
function message(results, base = process.env.PUBLIC_URL || "http://localhost:8080") {
  const rows = [],
    details = [];
  const labels = ["Perf", "A11y", "BP", "SEO"];
  let issue = false;
  for (const { site, run, error } of results) {
    const name = safe(site.name);
    if (!run) {
      issue = true;
      details.push("❌ " + name + " · " + safe(error || "Kein gültiger Bericht"));
      continue;
    }
    const scores = categories.map((k, i) => {
      const value = run.avg[k],
        threshold = site.thresholds[k] ?? 80;
      const below = run.pages
        .filter((p) => !p.error && p.scores[k] != null && p.scores[k] < threshold)
        .sort((a, b) => a.scores[k] - b.scores[k]);
      if (below.length) {
        if (value < threshold) issue = true;
        const worst = below[0];
        details.push(
          (value < threshold ? "🔴 " : "🟠 ") +
            name +
            " · " +
            labels[i] +
            " " +
            below.length +
            "/" +
            run.valid +
            " unter " +
            threshold +
            " · Minimum " +
            worst.scores[k] +
            " auf " +
            safe(worst.path.split("?")[0]).slice(0, 90),
        );
      }
      return value == null ? "—" : scoreRating(Math.round(value)).emoji + " " + Math.round(value);
    });
    const link = run.href
      ? "[Bericht](" + new URL(run.href, base.replace(/\/?$/, "/")).href + ")"
      : "Archiv";
    const checks = run.agentic?.filter((c) => !c.error && c.total) || [];
    const agent = checks.length ? checks.map((c) => c.passed + "/" + c.total).join(", ") : "—";
    rows.push("| " + [name, run.valid + "/" + run.total, ...scores, agent, link].join(" | ") + " |");
    if (error || run.valid !== run.total) {
      issue = true;
      details.push(
        "❌ " +
          name +
          " · " +
          safe(error || "Teilweise fehlgeschlagen") +
          " · " +
          (run.total - run.valid) +
          " ungültige Seiten" +
          (run.retries?.length
            ? " · " + run.retries.filter((p) => p.ok).length + " bei Nachmessung gültig"
            : ""),
      );
    }
    if (run.agentic?.some((c) => c.error)) details.push("⚠️ " + name + " · Agentic unvollständig");
    if (run.cruxError) details.push("⚠️ " + name + " · Felddaten nicht abrufbar");
  }
  const top = frequent(results).filter(g => /^[a-z0-9-]{1,90}$/.test(g.id)).slice(0, 3);
  if (top.length) {
    details.push("", "**Häufigste fehlgeschlagene Prüfungen**");
    for (const group of top)
      details.push("- " + group.id + " · " + group.count + (group.count === 1 ? " URL" : " URLs"));
  }
  const text = [
    "### " +
      (issue ? "🚨" : details.length ? "⚠️" : "✅") +
      " Unlighthouse · " +
      results.length +
      (results.length === 1 ? " Website" : " Websites"),
    "",
    "| Website | Gültig | Perf | A11y | BP | SEO | Agentic | Link |",
    "|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "[Dashboard](" + base + ")",
    "",
    ...details,
  ].join("\n");
  return text;
}
async function main(
  results,
  { dryRun = process.env.DRY_RUN === "1" || process.argv.includes("--dry-run") } = {},
) {
  const webhook = process.env.MATTERMOST_WEBHOOK_URL;
  if (!webhook && !dryRun) return "disabled";
  if (!results)
    results = getDashboard().map((site) => ({
      site,
      run: site.runs[0],
      error: site.lastAttempt?.error,
    }));
  const text = message(results);
  if (dryRun) {
    console.log(text);
    return "preview";
  }
  const response = await fetch(webhook, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "Unlighthouse", text }),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error("DELIVERY_" + response.status);
  return "accepted";
}
if (require.main === module)
  main().catch(() => {
    console.error("Notification failed");
    process.exitCode = 1;
  });
module.exports = { main, message };
