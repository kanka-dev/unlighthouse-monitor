#!/usr/bin/env node
const http = require("node:http");
const { loadSites } = require("./load-sites");
const { enqueue, status, read, file } = require("./state");

function createApi(env = process.env) {
  const origin = new URL(env.PUBLIC_URL || "http://localhost:8080").origin;
  const allowed = (env.RUN_USERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  let next = 0;
  return http.createServer((req, res) => {
    const send = (code, body) => {
      res.writeHead(code, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(JSON.stringify(body));
    };
    try {
      const route = req.url.split("?")[0].replace(/\/+$/, "");
      if (req.method === "GET" && route === "/api/health") {
        status(); // A fresh heartbeat cannot prove that the queue is readable.
        const alive = Date.now() - Date.parse(read(file("worker"))?.at) < 90000;
        return send(alive ? 200 : 503, { ok: alive });
      }
      if (req.method === "GET" && route === "/api/status") return send(200, status());
      if (req.method === "GET" && route === "/api/sites")
        return send(200, { sites: loadSites().map(({ name, slug, url }) => ({ name, slug, url })) });
      const match = route.match(/^\/api\/run(?:\/([a-z0-9-]+))?$/);
      if (req.method !== "POST" || !match) return send(404, { error: "Unknown route" });
      if (
        req.headers.origin !== origin ||
        req.headers["x-unlighthouse-request"] !== "dashboard" ||
        (allowed.length && !allowed.includes(req.headers["x-authentik-username"])) ||
        (env.REQUIRE_AUTHENTIK === "1" && (!allowed.length || !req.headers["x-authentik-username"]))
      )
        return send(403, { error: "Start not allowed" });
      if (req.headers["transfer-encoding"] || Number(req.headers["content-length"] || 0) !== 0)
        return send(400, { error: "No body expected" });
      if (status().locked) return send(409, { error: "Busy", status: status() });
      if (Date.now() < next) return send(429, { error: "Please wait before starting another scan" });
      const scope = match[1] || "all";
      if (scope !== "all" && !loadSites().some((s) => s.slug === scope))
        return send(404, { error: "Unknown site" });
      const device = req.headers["x-unlighthouse-device"] || "default";
      if (!["default", "mobile", "desktop"].includes(device))
        return send(400, { error: "Invalid device" });
      const entry = enqueue(scope, device, "api");
      if (!entry) return send(409, { error: "Busy", status: status() });
      next = Date.now() + 30000;
      send(202, { ok: true, scope, id: entry.id });
    } catch {
      send(503, { error: "Check runner and site configuration" });
    }
  });
}
if (require.main === module) {
  const server = createApi();
  server.listen(Number(process.env.PORT || 3000));
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close());
}
module.exports = { createApi };
