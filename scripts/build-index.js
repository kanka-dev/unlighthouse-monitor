#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { ratings } = require("./score-rating");
const { createView } = require("./dashboard-view");
const client = require("./dashboard-client");
const view = createView(ratings);
const { esc, wrap, external, raw, date, devices, previousWeek, compare } = view;

const style = `<style media="screen">
  *{box-sizing:border-box}
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:2rem;background:#0b0f17;color:#e4e4e7}
  .wrap{max-width:1200px;margin:0 auto}
  h1{margin:0 0 .25rem;font-size:1.75rem}
  .muted{color:#9ca3af;font-size:.9rem}
  table{width:100%;border-collapse:collapse;background:#111827;border-radius:.5rem;overflow:hidden;margin-top:1.5rem}
  th,td{padding:.85rem 1rem;text-align:left;border-bottom:1px solid #1f2937;vertical-align:middle}
  th{background:#1f2937;font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:#d1d5db}
  tr:last-child td{border-bottom:none}
  a{color:#60a5fa;text-decoration:none}
  a:hover{text-decoration:underline}
  .badge{display:inline-block;min-width:2.8em;padding:.25em .55em;border-radius:.35em;color:#fff;text-align:center;font-weight:700;font-size:.9rem}
  .worst{font-size:.7rem;color:#9ca3af;margin-top:.2rem;cursor:help}
  .ext{display:inline-flex;align-items:center;justify-content:center;margin-left:.4rem;color:#9ca3af;vertical-align:middle;transition:color .15s}
  .ext:hover{color:#60a5fa}
  .ext svg{display:block}
  details{margin-top:.4rem}
  details summary{cursor:pointer;color:#9ca3af;font-size:.8rem;list-style:none}
  details summary::-webkit-details-marker{display:none}
  details summary::before{content:"▸ ";transition:transform .15s}
  details[open] summary::before{content:"▾ "}
  details ul{margin:.4rem 0 0;padding-left:1rem;font-size:.85rem}
  .legend{display:flex;gap:1rem;margin-top:1rem;font-size:.8rem;color:#9ca3af;flex-wrap:wrap}
  .dot{display:inline-block;width:.7em;height:.7em;border-radius:50%;margin-right:.35em;vertical-align:middle}
  .site-name{font-weight:600}
  .site-url{color:#6b7280;font-size:.8rem;display:block}
  .header{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;flex-wrap:wrap}
  .header-text{flex:1;min-width:0}
  .brand{flex-shrink:0}
  .brand a{display:inline-block;padding:.35rem .65rem;background:#fff;border-radius:.4rem;transition:transform .15s,box-shadow .15s}
  .brand a:hover{transform:translateY(-1px);box-shadow:0 4px 12px rgba(0,0,0,.3)}
  .brand img{display:block;height:34px;width:auto}
  footer{margin-top:2rem;padding-top:1.25rem;border-top:1px solid #1f2937;color:#6b7280;font-size:.8rem;text-align:center;line-height:1.6}
  footer a{color:#9ca3af}
  footer a:hover{color:#60a5fa}
  .btn{display:inline-flex;align-items:center;gap:.4rem;padding:.45rem .9rem;background:#1f2937;color:#e4e4e7;border:1px solid #374151;border-radius:.4rem;font:inherit;font-size:.85rem;cursor:pointer;transition:background .15s,border-color .15s}
  .btn:hover:not(:disabled){background:#374151;border-color:#4b5563}
  .btn:disabled{opacity:.55;cursor:not-allowed}
  .btn-primary{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:600}
  .btn-primary:hover:not(:disabled){background:#1d4ed8;border-color:#1d4ed8}
  .btn-sm{padding:.3rem .6rem;font-size:.78rem}
  .actions{display:flex;align-items:center;gap:.75rem;margin-top:1rem;flex-wrap:wrap}
  #run-status{font-size:.85rem;color:#9ca3af;min-height:1.2em}
  #run-status.ok{color:#22c55e}
  #run-status.err{color:#f87171}
  #run-status.busy{color:#fbbf24}
  .spin{display:inline-block;width:.9em;height:.9em;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:spin .8s linear infinite;vertical-align:-2px}
  @keyframes spin{to{transform:rotate(360deg)}}
</style>`;

const json = value => JSON.stringify(value).replaceAll("<", "\\u003c");
function documentHtml(title, subtitle, content, script, generated) {
  script = script.replace(/\r\n?/g, "\n");
  const hash = createHash("sha256").update(script).digest("base64");
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'">
<title>${esc(title)} · kanka.dev</title>
${style}
</head>
<body>
<main class="wrap">
  <header class="header">
    <div><h1>${wrap(title)}</h1>
      <div class="muted">${subtitle}</div>
    </div>
    <div class="brand"><a href="https://kanka.dev" target="_blank" rel="noopener noreferrer"><strong>kanka.dev</strong></a></div>
  </header>
  ${content}
  <footer>kanka.dev &nbsp; · &nbsp; Unlighthouse &amp; Lighthouse &nbsp; · &nbsp; Stand ${date(generated)} UTC</footer>
</main>
<script>${script}</script>
</body>
</html>
`;
}

function attempt(site, report = false) {
  const last = site.lastAttempt;
  if (!last) return "Letzter Versuch unbekannt";
  const status = last.ok === false ? "fehlgeschlagen" : last.ok === true ? "erfolgreich" : "Status unbekannt";
  return `Letzter Versuch der Website · ${date(last.at)} UTC · ${status}` +
    (!report && last.error ? " · " + wrap(last.error) : "");
}

const file = (site, kind) => `${kind}-${site.slug}-${site.runs[0].device}.html`;
const reportLink = site => `<a class="btn" href="./${file(site, "bericht")}">Kundenbericht ↗</a>`;
function card(site) {
  const run = site.runs[0];
  const flags = [];
  if (site.lastAttempt?.ok === false) flags.push("error");
  let content = "<p>Noch keine gültige Messung.</p>";
  let links = "";
  if (!run) flags.push("missing");
  else {
    const baseline = previousWeek(site.runs, run);
    const stats = compare(site, run, baseline);
    if (run.valid < run.total) flags.push("error");
    if (Object.values(stats.scores).some(s => s.below)) flags.push("below");
    if (Object.values(stats.scores).some(s => s.change < 0)) flags.push("drop");
    if (run.agentic?.some(a => a.error)) flags.push("error");
    content = `<p><strong>${devices[run.device]} · Letzter gültiger Lauf ${date(run.at)} UTC</strong>
      · ${view.number(run.valid)} von ${view.number(run.total)} Seiten gültig</p>
      ${view.scores(site, stats, site.runs)}
      ${view.highlights(run, stats)}
      <p class="muted">${view.comparison(stats, baseline, true)}</p>`;
    links = `<a class="btn btn-primary" href="./${file(site, "detail")}">Details &amp; Vergleich →</a>
      ${reportLink(site)} ${raw(site, run, "Originalbericht ↗")}`;
  }
  return `<article data-site="${esc(site.name)} ${esc(site.url)}" data-device="${run?.device || ""}"
    data-result="${flags.join(" ")}">
    <table><tbody><tr><td>
      <div class="header">
        <div><strong class="site-name">${site.name === site.url ? external(site, "", site.name) : wrap(site.name) + " · " + external(site, "", site.url)}</strong>
          <div class="muted">${attempt(site)}</div></div>
        <span>${flags.includes("error") ? "⚠ Messfehler " : ""}${flags.includes("below") ? "● Ziel unterschritten" : ""}</span>
      </div>
      ${content}
      <div class="actions">${links}
        <button class="btn btn-sm" data-run-site="${site.slug}" type="button">Website messen</button>
      </div>
    </td></tr></tbody></table>
  </article>`;
}

function overview(sites, panels, generated) {
  const frequent = Object.entries(devices).map(([key, label]) => {
    const entries = panels.filter(p => p.runs[0]?.device === key)
      .map(site => ({ site, run: site.runs[0] }));
    const top = view.frequent(entries).filter(g => g.sites.size > 1).slice(0, 5);
    if (!top.length) return "";
    return "<details><summary>Gemeinsame Auffälligkeiten · " + label +
      " · alle Websites, jeweils letzter gültiger Lauf</summary><ul>" +
      top.map(g => "<li>" + wrap(g.id) + " · " + g.count + " URLs auf " +
        g.sites.size + " Websites</li>").join("") + "</ul></details>";
  }).join("");
  const content = `<div class="actions">
      <button class="btn btn-primary" data-run-all type="button">▶ Alle Websites messen</button>
      <label>Messprofil <select id="scan-device" class="btn"><option value="default">Website-Standard</option><option value="mobile">Mobil</option><option value="desktop">Desktop</option></select></label>
      <span id="run-status" role="status"></span>
    </div>
    <form class="actions" id="filters" role="search">
      <label>Website <input class="btn" type="search" id="query" size="16" placeholder="Name oder URL"></label>
      <label>Gerät <select class="btn" id="device">
        <option value="">Alle</option><option value="mobile">Mobil</option><option value="desktop">Desktop</option>
      </select></label>
      <label>Auswahl <select class="btn" id="state">
        <option value="">Alle</option><option value="error">Messfehler</option>
        <option value="below">Unter Ziel</option><option value="drop">Rückgang zur Vorwoche</option>
        <option value="missing">Ohne Messung</option>
      </select></label>
      <button type="button" id="clear" class="btn btn-sm">Zurücksetzen</button>
      <output id="count" class="muted"></output>
    </form>
    <div class="legend">${Object.entries(ratings).map(([k, r]) =>
      `<span><span class="dot" style="background:${r.color}"></span>${k === "missing" ? "Keine Daten" : r.label}</span>`).join("")}
      <span>Ø aller gültigen Seiten · Δ in Punkten auf gleichen URLs · Verlauf bis zu 12 Läufe von links nach rechts</span>
    </div>
    ${frequent}
    <noscript>Filter und Messaufträge benötigen JavaScript.</noscript>
    ${panels.map(card).join("\n")}`;
  return documentHtml("Unlighthouse · Übersicht", `${sites.length} ${sites.length === 1 ? "Website" : "Websites"} · ${date(generated)} UTC`,
    content, `(${client.overview})();`, generated);
}

function detail(site, generated) {
  const run = site.runs[0];
  const options = site.runs.map((r, i) =>
    `<option value="${i}">${date(r.at)} · #${site.runs.length - i}</option>`).join("");
  const history = site.runs.map(r =>
    `<li>${raw(site, r, date(r.at) + " · " + r.id)} · ${view.number(r.valid)}/${view.number(r.total)} Seiten</li>`).join("");
  const content = `<nav class="actions"><a href="./index.html">← Übersicht</a>${reportLink(site)} (aktuellster Lauf)</nav>
    <p>${attempt(site)}</p>
    <details><summary>Originalberichte · ${site.runs.length} Läufe</summary><ul>${history}</ul></details>
    <div class="actions">
      <label>Lauf <select id="run" class="btn">${options}</select></label>
      <label>Vergleich <select id="baseline" class="btn"><option value="">Vorwoche</option>${options}</select></label>
      <label>Verlauf <select id="period" class="btn">
        <option value="0">12 Läufe</option><option value="30">30 Tage</option>
        <option value="90">90 Tage</option><option value="365">365 Tage</option>
      </select></label>
      <a href="#seiten">Zu den Seiten ↓</a>
    </div>
    <div id="summary"><noscript>Für den interaktiven Vergleich bitte JavaScript aktivieren. Der Kundenbericht ist auch ohne JavaScript lesbar.</noscript></div>
    <h2 id="seiten">Seiten im Vergleich</h2>
    <div class="actions" id="page-filter">
      <label>Pfad <input id="path" type="search" class="btn" size="16"></label>
      <label>Sortieren nach <select id="sort" class="btn">
        ${Object.entries({ ...view.categories, ...view.metrics }).map(([key, label]) =>
          `<option value="${key}">${label}</option>`).join("")}
      </select></label>
      <label><input id="issues" type="checkbox"> Nur Auffälligkeiten</label>
    </div>
    <div id="pages"></div>
    <script type="application/json" id="history">${json(site)}</script>`;
  return documentHtml(site.name + " · " + devices[run.device], external(site, "", site.url),
    content, `(${client.detail})((${createView})(${json(ratings)}));`, generated);
}

function report(site, generated) {
  const run = site.runs[0];
  const baseline = previousWeek(site.runs, run);
  const stats = compare(site, run, baseline);
  const content = `<p>${attempt(site, true)}</p>
    ${view.summary(site, run, baseline, stats, true, true)}
    <p class="muted">Laborwerte stammen aus einer simulierten Messung. Seiteninhalte und Messbedingungen können sich zwischen den Läufen ändern. Ein Strich kennzeichnet fehlende Werte.</p>
    <button id="print" type="button" class="btn btn-primary">Drucken / als PDF speichern</button>`;
  return documentHtml("Websitebericht · " + site.name, external(site, "", site.url), content,
    `const button = document.getElementById("print");
button.addEventListener("click", () => window.print());
window.addEventListener("beforeprint", () => { button.hidden = true; });
window.addEventListener("afterprint", () => { button.hidden = false; });`, generated);
}

function publish(dir, name, html) {
  const tmp = path.join(dir, "." + randomUUID() + ".tmp");
  fs.writeFileSync(tmp, html, { flag: "wx" });
  try {
    fs.renameSync(tmp, path.join(dir, name));
  } catch (error) {
    fs.unlinkSync(tmp);
    throw error;
  }
}

function main() {
  const sites = require("./history").getDashboard();
  const dir = process.env.REPORTS_DIR || "/reports";
  const generated = new Date();
  const panels = [];
  const slugs = new Set();
  for (const site of sites) {
    if (typeof site.slug !== "string" || !/^[a-z0-9-]+$/.test(site.slug) || slugs.has(site.slug)) {
      throw new Error("Ungültiger oder doppelter Website-Slug");
    }
    slugs.add(site.slug);
    for (const device of Object.keys(devices)) {
      const runs = site.runs.filter(r => r.device === device && r.valid > 0);
      if (runs.length) panels.push({ ...site, runs });
    }
    if (panels.at(-1)?.slug !== site.slug) panels.push({ ...site, runs: [] });
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const panel of panels) {
    if (!panel.runs.length) continue;
    publish(dir, file(panel, "detail"), detail(panel, generated));
    publish(dir, file(panel, "bericht"), report(panel, generated));
  }
  publish(dir, "index.html", overview(sites, panels, generated));
  console.log(`[build-index] ${sites.length} Websites · ${dir}`);
}

module.exports = { main };
if (require.main === module) main();
