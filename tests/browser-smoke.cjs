"use strict";
// Runs inside the scanner image with --network none and temporary output.
const assert = require("node:assert/strict");
const http = require("node:http");
const { scan } = require("/app/scripts/scan");

const server = http.createServer((req, res) => {
  if (!["/", "/contact/"].includes(req.url)) return res.writeHead(404).end();
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end("<!doctype html><html lang=en><title>Sample</title><main><h1>Sample</h1></main></html>");
});
server.listen(8765, "127.0.0.1", async () => {
  try {
    const site = { slug: "local", url: "http://127.0.0.1:8765/", options: { agentic: true } };
    for (const device of ["mobile", "desktop"]) {
      const result = await scan(site, device, ["/", "/contact/"]);
      assert.equal(result.ok, true, result.error || "Invalid scan");
      assert.equal(result.valid, 2);
      assert.equal(result.total, 2);
      assert.equal(result.run.profile.formFactor, device);
      assert.equal(result.run.profile.cpuSlowdownMultiplier, device === "mobile" ? 1.2 : 1);
      if (device === "mobile") {
        assert.equal(result.agenticErrors, 0);
        assert.ok(result.run.agentic[0]?.total > 0);
      }
      console.log(device, result.valid, result.run.profile.lighthouseVersion);
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
