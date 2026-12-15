"use strict";

function overview() {
  const byId = id => document.getElementById(id);
  const rows = [...document.querySelectorAll("[data-result]")];
  function filter() {
    const query = byId("query").value.trim().toLowerCase();
    const device = byId("device").value;
    const state = byId("state").value;
    let count = 0;
    for (const row of rows) {
      row.hidden = !row.dataset.site.toLowerCase().includes(query) ||
        (device && row.dataset.device !== device) ||
        (state && !row.dataset.result.split(" ").includes(state));
      if (!row.hidden) count++;
    }
    byId("count").textContent = count ? count + " von " + rows.length + " Einträgen" : "Keine Treffer";
  }
  byId("filters").addEventListener("input", filter);
  byId("filters").addEventListener("submit", event => event.preventDefault());
  byId("clear").addEventListener("click", () => {
    byId("filters").reset();
    filter();
  });
  filter();

  const buttons = [...document.querySelectorAll("[data-run-site], [data-run-all]")];
  const status = byId("run-status");
  function show(message, state) {
    status.className = state;
    status.textContent = message;
    for (const button of buttons) button.disabled = state === "busy";
  }
  if (location.protocol === "file:") {
    show("Lokale Ansicht · Start nur am Server möglich.", "");
    for (const button of buttons) button.disabled = true;
    return;
  }
  const options = { cache: "no-store", redirect: "error", mode: "same-origin" };
  async function check(active = false) {
    try {
      const response = await fetch("./api/status", options);
      if (!response.ok) throw new Error("HTTP " + response.status);
      const status = await response.json();
      if (status.locked || status.state === "running") {
        show("Messung läuft · " + (status.scope === "all" ? "alle Websites" : status.scope || "Bitte warten"), "busy");
        setTimeout(() => check(true), 4000);
      } else if (status.state === "idle") {
        if (status.ok === false) show("Letzter Auftrag mit Fehlern beendet.", "err");
        else show(active ? "Messung beendet. Übersicht wird aktualisiert …" : "Bereit", "ok");
        if (active) {
          for (const button of buttons) button.disabled = true;
          setTimeout(() => location.reload(), 1500);
        }
      } else {
        throw new Error("Unbekannter Zustand");
      }
    } catch (error) {
      show("Status nicht verfügbar · " + error.message, "err");
    }
  }
  async function start(slug) {
    if (!slug && !confirm("Alle konfigurierten Websites messen? Dies kann mehrere Minuten dauern.")) return;
    show("Messung wird angefordert …", "busy");
    try {
      const url = "./api/run" + (slug ? "/" + encodeURIComponent(slug) : "");
      const response = await fetch(url, { ...options, method: "POST",
        headers: { "X-Unlighthouse-Request": "dashboard", "X-Unlighthouse-Device": byId("scan-device")?.value || "default" } });
      if (response.status !== 409 && !response.ok) {
        throw new Error(response.status === 403 ? "Keine Startberechtigung" : "HTTP " + response.status);
      }
      show(response.status === 409 ? "Eine Messung läuft bereits." : "Messung angefordert …", "busy");
      setTimeout(() => check(true), 4000);
    } catch (error) {
      show("Start fehlgeschlagen · " + error.message, "err");
    }
  }
  for (const button of buttons) button.addEventListener("click", () => start(button.dataset.runSite));
  show("Status wird geladen …", "busy");
  check();
}

function detail(view) {
  const byId = id => document.getElementById(id);
  const site = JSON.parse(byId("history").textContent);
  let run, stats;
  // Only markup from the escaping renderer enters the document. Filter text is
  // used as a predicate and never interpolated into the result.
  function replace(id, markup) {
    const parsed = new DOMParser().parseFromString(markup, "text/html");
    byId(id).replaceChildren(...parsed.body.childNodes);
  }
  function filter() {
    replace("pages", view.pageRows(site, run, stats, byId("sort").value,
      byId("path").value.trim(), byId("issues").checked));
  }
  function render() {
    run = site.runs[Number(byId("run").value)];
    const weekly = byId("baseline").value === "";
    const baseline = weekly ? view.previousWeek(site.runs, run) : site.runs[Number(byId("baseline").value)];
    stats = view.compare(site, run, baseline);
    replace("summary", view.summary(site, run, baseline, stats, weekly, false, Number(byId("period").value)));
    filter();
  }
  byId("run").addEventListener("change", render);
  byId("period").addEventListener("change", render);
  byId("baseline").addEventListener("change", render);
  byId("page-filter").addEventListener("input", filter);
  render();
}

module.exports = { overview, detail };
