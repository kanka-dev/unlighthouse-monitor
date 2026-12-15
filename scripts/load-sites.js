const fs = require("node:fs");
const net = require("node:net");
const { loadAll, CORE_SCHEMA, mergeTag } = require("js-yaml");
const categories = ["performance", "accessibility", "best-practices", "seo"];
const slugify = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
function siteUrl(input) {
  if (typeof input !== "string" || /[\s\\?#]/.test(input)) throw new Error("Invalid site URL");
  const u = new URL(/^https?:\/\//i.test(input) ? input : "https://" + input);
  if (
    u.username ||
    u.password ||
    !u.hostname.includes(".") ||
    net.isIP(u.hostname) ||
    /\.(?:localhost|local|internal)$/i.test(u.hostname) ||
    u.port
  )
    throw new Error("Expected a public HTTP(S) hostname on its default port");
  return u.href;
}
function loadSites(file = process.env.SITES_FILE || "/app/sites.yml") {
  const docs = loadAll(fs.readFileSync(file, "utf8"), { schema: CORE_SCHEMA.withTags(mergeTag) });
  if (docs.length !== 1 || !Array.isArray(docs[0]?.sites) || !docs[0].sites.length)
    throw new Error("Expected one YAML document with sites");
  const { defaults = {}, sites } = docs[0];
  const used = new Set(["all", "api", "index", "assets"]);
  return sites.map((site, index) => {
    const name = site.name;
    const slug = slugify(name);
    function invalid(what) {
      throw new Error("Site " + (index + 1) + ": invalid " + what);
    }
    if (typeof name !== "string" || !slug || slug.length > 100 || used.has(slug) || /[\r\n]/.test(name))
      invalid("name or duplicate slug");
    used.add(slug);
    const url = siteUrl(site.url);
    const thresholds = { ...defaults.thresholds, ...site.thresholds };
    for (const [key, n] of Object.entries(thresholds)) {
      if (!categories.includes(key) || !Number.isFinite(n) || n < 0 || n > 100) invalid("threshold");
    }
    const own = site.options || {};
    const options = { ...defaults.options, ...own };
    if (own.desktop && own.mobile === undefined) options.mobile = false;
    if (own.mobile && own.desktop === undefined) options.desktop = false;
    for (const key of [
      "desktop",
      "mobile",
      "enableI18nPages",
      "disableDynamicSampling",
      "throttle",
      "agentic",
      "crux",
    ]) {
      if (key in options && typeof options[key] !== "boolean") invalid(key);
    }
    if (options.mobile && options.desktop) invalid("device");
    for (const [key, max] of [
      ["samples", 9],
      ["timeoutMinutes", 180],
    ]) {
      if (key in options && (!Number.isInteger(options[key]) || options[key] < 1 || options[key] > max))
        invalid(key);
    }
    if (
      options.agenticPaths &&
      (!Array.isArray(options.agenticPaths) ||
        options.agenticPaths.length > 5 ||
        options.agenticPaths.some(
          (p) =>
            typeof p !== "string" ||
            !/^\/(?!\/)/.test(p) ||
            /[\\?#\s]/.test(p) ||
            new URL(p, url).origin !== new URL(url).origin,
        ))
    )
      invalid("agenticPaths");
    return { name, slug, url, options, thresholds };
  });
}
module.exports = { loadSites, slugify, siteUrl, categories };
