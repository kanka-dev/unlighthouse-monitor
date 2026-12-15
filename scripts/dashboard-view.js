"use strict";

// The same renderer builds the initial documents in Node and updates comparisons
// in the browser. Keep it self-contained and escape data at every HTML boundary.
function createView(ratings) {
  const categories = {
    performance: "Performance", accessibility: "Barrierefreiheit",
    "best-practices": "Best Practices", seo: "SEO",
  };
  const keys = Object.keys(categories);
  const metrics = {
    lcp: "LCP · größtes Element", cls: "CLS · Layoutverschiebung",
    tbt: "TBT · Blockierzeit", fcp: "FCP · erster Inhalt",
    si: "Speed Index", bytes: "Datenvolumen", ttfb: "TTFB · erstes Byte",
  };
  const devices = { mobile: "Mobil", desktop: "Desktop" };
  const finite = Number.isFinite;
  const formats = new Map([0, 1, 4].map(digits =>
    [digits, new Intl.NumberFormat("de-DE", { maximumFractionDigits: digits })]));
  const dateFormat = new Intl.DateTimeFormat("de-DE", {
    timeZone: "UTC", dateStyle: "medium", timeStyle: "short",
  });
  const number = (n, digits = 1) => finite(n) ? formats.get(digits).format(n) : "–";
  function delta(n, digits = 1) {
    if (!finite(n)) return "–";
    const value = Number(n.toFixed(digits));
    return (value > 0 ? "+" : "") + number(value, digits);
  }
  function unit(key, n, signed = false) {
    if (!finite(n)) return "–";
    const format = signed ? delta : number;
    if (key === "cls") return format(n, 4);
    if (key === "bytes") return format(n / 1000) + " kB";
    return format(n, 0) + " ms";
  }
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const wrap = s => String(s ?? "").split(/(\S{16})(?=\S)/u).map(esc).join("<wbr>");
  function date(at) {
    const d = new Date(at);
    return !at || !finite(d.getTime()) ? "–" : dateFormat.format(d);
  }
  function external(site, path, label = path) {
    try {
      if (!site.url || /^(?!https?:)[a-z][a-z\d+.-]*:\D/i.test(site.url)) return wrap(label);
      const base = new URL(/^https?:\/\//i.test(site.url) ? site.url : "https://" + site.url);
      const url = new URL(path || "", base);
      if (url.origin === base.origin && !url.username && !url.password &&
          /^https?:$/.test(url.protocol)) {
        return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${wrap(label)}</a>`;
      }
    } catch { /* A malformed address stays readable. */ }
    return wrap(label);
  }
  function raw(site, run, label) {
    const href = String(run.href || "").replace(/^\.\//, "");
    return href.startsWith(site.slug + "/") && /^(?:[a-zA-Z0-9_-][\w.-]*\/)+$/.test(href)
      ? `<a href="./${esc(href)}">${esc(label)}</a>` : esc(label);
  }
  function badge(value) {
    const key = !finite(value) ? "missing" : value >= 90 ? "good" : value >= 50 ? "average" : "poor";
    return `<span class="badge" style="background:${ratings[key].color}">${number(value)}</span>`;
  }

  // Monday 00:00 UTC through Sunday. A retry in the same week is not a weekly baseline.
  function previousWeek(runs, run) {
    const start = new Date(run.at);
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    return runs.find(other => {
      const t = Date.parse(other.at);
      return other.device === run.device && t >= start - 604800000 && t < start;
    });
  }
  const valid = run => (run?.pages || []).filter(p =>
    !p.error && keys.every(k => finite(p.scores?.[k]) && p.scores[k] >= 0 && p.scores[k] <= 100));
  const target = (site, key) => site.thresholds?.[key] ?? 80;
  const below = (site, page, key) =>
    finite(page.scores?.[key]) && page.scores[key] < target(site, key);
  const problem = (site, page) => page.error || page.failedAudits?.length ||
    keys.some(k => !finite(page.scores?.[k]) || below(site, page, k));
  const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;
  const p75 = values => values.sort((a,b) => a-b)[Math.ceil(values.length * .75) - 1];
  function compare(site, run, baseline) {
    const pages = valid(run);
    const before = new Map(valid(baseline).map(p => [p.path, p]));
    const paired = pages.filter(p => before.has(p.path));
    function measure(group, k, aggregate, direction) {
      const value = p => p?.[group]?.[k];
      const measured = pages.filter(p => finite(value(p)));
      const matched = paired.filter(p => finite(value(p)) && finite(value(before.get(p.path))));
      const worst = measured.reduce((a, b) =>
        !a || direction * (value(b) - value(a)) > 0 ? b : a, null);
      return {
        count: measured.length, worst, extreme: value(worst),
        value: measured.length ? aggregate(measured.map(value)) : null,
        below: measured.filter(p => below(site, p, k)).length,
        pairs: matched.length,
        change: matched.length ? aggregate(matched.map(value)) -
          aggregate(matched.map(p => value(before.get(p.path)))) : null,
      };
    }
    return {
      before, common: paired.length,
      scores: Object.fromEntries(keys.map(k => [k, measure("scores", k, mean, -1)])),
      lab: Object.fromEntries(Object.keys(metrics).map(k => [k, measure("metrics", k, p75, 1)])),
    };
  }

  function timeline(runs, run, days) {
    const earlier = runs.slice(runs.indexOf(run)).filter(r => r.device === run.device);
    if (![30, 90, 365].includes(days)) return earlier.slice(0, 12);
    const end = Date.parse(run.at);
    return earlier.filter(r => {
      const age = end - Date.parse(r.at);
      return age >= 0 && age < days * 86400000;
    });
  }

  function trend(runs, key, days) {
    const recent = (days ? runs.slice() : runs.slice(0, 12)).reverse();
    if (recent.length < 2) return "";
    const label = recent.map(r => date(r.at) + " · " + number(r.avg?.[key])).join(" / ");
    let last = null;
    const plot = recent.map((r, i) => {
      const score = r.avg?.[key];
      if (!finite(score)) { last = null; return ""; }
      const fraction = days ? 1 - (Date.parse(recent.at(-1).at) - Date.parse(r.at)) /
        (days * 86400000) : i / (recent.length - 1);
      const x = 4 + 120 * fraction;
      const y = 42 - .38 * score;
      const line = last ? `<line x1="${last.x}" y1="${last.y}" x2="${x}" y2="${y}" stroke="#60a5fa" stroke-width="2"/>` : "";
      last = { x, y };
      return line + `<circle cx="${x}" cy="${y}" r="3" fill="currentColor"/>`;
    }).join("");
    return `<div><svg role="img" width="112" height="40" viewBox="0 0 128 46" aria-label="${label}">
      <title>${label}</title><path d="M4 4H124M4 23H124M4 42H124" stroke="#6b7280" opacity=".45"/>${plot}</svg></div>`;
  }
  function scores(site, stats, history, days) {
    return `<div class="header">${keys.map(k => {
      const s = stats.scores[k];
      return `<div><strong>${categories[k]}</strong>
        <p>${badge(s.value)} &nbsp; Δ ${delta(s.change)}</p>
        ${trend(history, k, days)}
        <div class="muted">Min. ${number(s.extreme)} · Ziel ${number(target(site, k))}</div>
        <div>${s.count ? s.below + " von " + s.count + " unter Ziel" : "Keine Werte"}</div>
        ${s.pairs !== stats.common ? `<div class="muted">Δ aus ${s.pairs} Paaren</div>` : ""}
        ${s.worst ? `<details><summary>Schwächste URL</summary>${external(site, s.worst.path)}</details>` : ""}</div>`;
    }).join("")}</div>`;
  }

  function table(headers, rows) {
    return `<table><thead><tr>${headers.map(h => `<th scope="col">${h}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(cells => `<tr>${cells.map(v => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }
  function reportScores(site, stats, history) {
    return table(["Kategorie", "Ø / Δ"], keys.map(k => {
      const s = stats.scores[k];
      return [`<strong>${categories[k].replace("Barrierefreiheit", "Barriere<wbr>freiheit").replace("Performance", "Perfor<wbr>mance")}</strong><div>Min. ${number(s.extreme)} · Ziel ${number(target(site, k))}</div>
        <div>${s.below} von ${s.count} unter Ziel</div>`,
        `${badge(s.value)} · Δ ${delta(s.change)}${trend(history, k)}`];
    }));
  }
  function lab(stats, run) {
    return `<h2>Laborwerte</h2>
      <p class="muted">P75 zeigt den Wert, den mindestens 75 % der gemessenen Seiten einhalten. Kleinere Werte sind besser. Δ vergleicht P75 auf gemeinsamen URLs.</p>
      ${table(["Messgröße", "P75 / Δ"], Object.entries(metrics).map(([k, label]) => {
        const m = stats.lab[k];
        return [`${label.replace("verschiebung", "&shy;verschiebung").replace("Blockierzeit", "Blockier&shy;zeit").replace("Datenvolumen", "Daten&shy;volumen")}<div class="muted">${m.count} ${m.count === 1 ? "Wert" : "Werte"} · ${m.pairs} ${m.pairs === 1 ? "Paar" : "Paare"}</div>`,
          `${unit(k, m.value)}<div>Δ ${unit(k, m.change, true)}</div><div class="muted">Max. ${unit(k, m.extreme)}</div>`];
      }))}
      <h3>Reale Nutzung · CrUX</h3>
      <p>${["lcp","cls","inp"].some(k => finite(run.crux?.[k]))
        ? ["lcp","cls","inp"].map(k => k.toUpperCase() + " " + unit(k, run.crux[k])).join(" · ")
        : "Keine Felddaten verfügbar."}</p>`;
  }

  const hints = new Map([
    ["color-contrast", "Kontrast zwischen Text und Hintergrund prüfen"],
    ["link-name", "Links aussagekräftig beschriften"],
    ["meta-description", "Seitenbeschreibung ergänzen"],
    ["image-alt", "Alternativtexte für Bilder prüfen"],
    ["button-name", "Schaltflächen verständlich beschriften"],
    ["document-title", "Seitentitel ergänzen"],
    ["is-crawlable", "Gewünschte Indexierung prüfen"],
  ]);
  function frequent(entries) {
    const groups = new Map();
    for (const { site, run } of entries) {
      for (const page of valid(run)) {
        for (const id of new Set(page.failedAudits || [])) {
          if (!groups.has(id)) groups.set(id, { id, count: 0, sites: new Set() });
          const group = groups.get(id);
          group.count++;
          group.sites.add(site.slug);
        }
      }
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  }
  function highlights(run, stats) {
    const lab = ["lcp", "cls", "tbt", "bytes"].map(k =>
      (k === "bytes" ? "Datenvolumen" : k.toUpperCase()) + " " + unit(k, stats.lab[k].value));
    const checks = (run.agentic || []).map(c =>
      (c.total ? number(c.passed) + "/" + number(c.total) : c.error ? "–" : "nicht anwendbar") +
      (c.error ? " (unvollständig)" : ""));
    return "<p>P75 · " + lab.join(" · ") + "</p><p>Agentic Browsing · " +
      (checks.join(" · ") || "nicht gemessen") + "</p>";
  }

  function audits(site, run, stats, report) {
    const groups = new Map();
    for (const page of valid(run)) {
      for (const id of new Set(page.failedAudits || [])) {
        if (!groups.has(id)) groups.set(id, []);
        const prior = stats.before.get(page.path)?.failedAudits;
        groups.get(id).push({ path: page.path, state: !prior ? "ohne Vergleich" :
          prior.includes(id) ? "bekannt" : "neu" });
      }
    }
    const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
    if (!sorted.length) return "<p>Keine fehlgeschlagenen Prüfungen erfasst.</p>";
    const top = report ? sorted.slice(0, 5) : sorted;
    return top.map(([id, entries]) => {
      const fresh = entries.filter(e => e.state === "neu").length;
      const known = entries.filter(e => e.state === "bekannt").length;
      const hint = hints.has(id) ? hints.get(id) + " · " : "";
      const label = `${hint}${wrap(id)} · ${entries.length} ${entries.length === 1 ? "URL" : "URLs"} · ${fresh} neu · ${known} bekannt · ${entries.length - known - fresh} ohne Vergleich`;
      return report ? `<p>${label}</p>` :
        `<details><summary>${label}</summary><ul>${entries.map(e =>
          `<li>${external(site, e.path)} · ${e.state}</li>`).join("")}</ul></details>`;
    }).join("");
  }

  function agentic(site, run, report) {
    const labels = new Map(Object.entries({
      pass: "bestanden", passed: "bestanden", fail: "nicht bestanden", failed: "nicht bestanden",
      notApplicable: "nicht anwendbar", "not-applicable": "nicht anwendbar", na: "nicht anwendbar",
      missing: "fehlt", error: "Fehler", manual: "manuell", informative: "informativ",
    }));
    if (!run.agentic?.length) return "<p>Für diesen Lauf liegen keine Ergebnisse vor.</p>";
    return `<p class="muted">Bestandene von anwendbaren Prüfungen. Das Ergebnis sagt nichts über die Platzierung in Suchergebnissen aus.</p>` +
      run.agentic.map(a => {
        const result = a.error && !a.total ? "Messfehler" : !finite(a.total) || !finite(a.passed) ?
          "Ergebnis fehlt" : a.total === 0 ? "Keine anwendbaren Prüfungen" : `${a.passed} von ${a.total} bestanden${a.error ? " · unvollständig" : ""}`;
        const checks = (a.checks || []).map(c =>
          `<li>${wrap(c.id)} · ${labels.get(c.status) || "unbekannt"}</li>`).join("");
        const summary = external(site, a.path) + " · " + result;
        return report ? `<p>${summary}</p>${checks ? "<ul>" + checks + "</ul>" : ""}` :
          `<details><summary>${summary}</summary>${esc(a.error)}<ul>${checks}</ul></details>`;
      }).join("");
  }

  function pageRows(site, run, stats, sort = "performance", search = "", issues = false) {
    const isScore = keys.includes(sort);
    const value = p => p.error ? null : p[isScore ? "scores" : "metrics"]?.[sort];
    const rank = p => !finite(value(p)) ? Infinity : value(p) * (isScore ? 1 : -1);
    const pages = run.pages.filter(p => (!issues || problem(site, p)) &&
      p.path.toLowerCase().includes(search.toLowerCase())).sort((a,b) => rank(a) - rank(b));
    if (!pages.length) return "<p>Keine passenden Seiten.</p>";
    return `<p>${pages.length} von ${number(run.total)} URLs · schwächste Werte zuerst</p>` +
      pages.map(p => {
        const link = external(site, p.path);
        if (p.error) return `<p>${link} · Messfehler · ${wrap(p.error)}</p>`;
        const prior = stats.before.get(p.path);
        const diff = (a,b) => finite(a) && finite(b) ? a - b : null;
        const change = diff(value(p), prior && value(prior));
        const label = isScore ? number(value(p)) : unit(sort, value(p));
        const difference = isScore ? delta(change) : unit(sort, change, true);
        return `<details><summary>${label} · Δ ${difference} · ${link}
          ${keys.some(k => below(site, p, k)) ? " · unter Ziel" : ""}</summary>
          <p>${keys.map(k => `${categories[k]} ${badge(p.scores?.[k])} Δ ${delta(diff(p.scores?.[k], prior?.scores?.[k]))}`).join(" · ")}</p>
          <p>${Object.keys(metrics).map(k => metrics[k] + " " + unit(k, p.metrics?.[k])).join(" · ")}</p>
          <p>Fehlgeschlagene Prüfungen · ${(p.failedAudits || []).map(wrap).join(", ") || "–"}</p></details>`;
      }).join("");
  }

  function comparison(stats, baseline, weekly) {
    return !baseline ? "Keine Vergleichsmessung" + (weekly ? " in der Vorwoche" : "") + "." :
      `Δ zur ${weekly ? "Vorwoche" : "Referenz"} · ${date(baseline.at)} UTC · ${stats.common} ${stats.common === 1 ? "gemeinsame gültige URL" : "gemeinsame gültige URLs"}`;
  }
  function profile(run, baseline) {
    const fields = {
      lighthouseVersion: "Lighthouse", chromeVersion: "Chrome", formFactor: "Profil",
      throttlingMethod: "Drosselung", cpuSlowdownMultiplier: "CPU-Faktor",
      rttMs: "Latenz (ms)", throughputKbps: "Durchsatz (kbit/s)", width: "Breite", height: "Höhe",
    };
    const current = run.profile || {};
    const previous = baseline?.profile || {};
    const known = Object.keys(fields).filter(k => current[k] != null);
    const changed = known.filter(k => previous[k] != null && previous[k] !== current[k]);
    const warning = current.mixed || previous.mixed ? "Unterschiedliche Messprofile innerhalb eines Laufs." :
      changed.length ? "Geänderte Messbedingungen · " + changed.map(k => fields[k]).join(", ") :
      baseline && (!known.length || known.some(k => previous[k] == null)) ? "Vergleichsprofil unvollständig." : "";
    return (warning ? `<p><strong>${warning}</strong> Vergleich eingeschränkt.</p>` : "") +
      (known.length ? `<details><summary>Messprofil</summary>
        <p>${known.map(k => fields[k] + " " + esc(current[k])).join(" · ")}</p></details>` : "");
  }

  function summary(site, run, baseline, stats, weekly, report, period) {
    const days = !report && [30, 90, 365].includes(period) ? period : 0;
    const history = timeline(site.runs, run, days);
    const range = days ? days + " Tage bis zum gewählten Lauf · " + history.length +
      (history.length === 1 ? " Messung" : " Messungen") : "bis zu zwölf Läufe von links nach rechts";
    const worst = keys.map(k => {
      const s = stats.scores[k];
      return s.worst ? `<li>${categories[k]} · ${number(s.extreme)} · ${external(site, s.worst.path)}</li>` : "";
    }).join("");
    return `<h2>${devices[run.device]} · ${date(run.at)} UTC</h2>
      <p><strong>${number(run.valid)} von ${number(run.total)} Seiten gültig</strong> · ${comparison(stats, baseline, weekly)}</p>
      <p class="muted">Ø aller gültigen Seiten · Δ in Punkten auf identischen URLs · Verlauf · ${range}, Skala 0 bis 100.</p>
      ${profile(run, baseline)}
      ${report ? reportScores(site, stats, history) : scores(site, stats, history, days)}
      <h3>Schwächste Seiten je Kategorie</h3><ul>${worst}</ul>
      ${lab(stats, run)}
      <h2>${report ? "Häufigste Auffälligkeiten" : "Fehlgeschlagene Prüfungen"}</h2>
      ${audits(site, run, stats, report)}
      <h2>Agentic Browsing · experimentell</h2>${agentic(site, run, report)}`;
  }

  return { categories, metrics, devices, esc, wrap, date, external, raw, previousWeek, compare,
    scores, comparison, summary, pageRows, number, timeline, highlights, frequent };
}

module.exports = { createView };
