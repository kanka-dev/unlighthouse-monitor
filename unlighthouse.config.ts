// This file is passed explicitly from the runner, even for scans outside /app.
const throttle = process.env.SCAN_THROTTLE !== "off"
const factor = Number(process.env.SCAN_CPU_FACTOR || 1)
const workers = Number(process.env.SCAN_WORKERS || 1)
if (![1,2].includes(workers) || !(factor >= 1 && factor <= 8))
  throw new Error("Invalid scan profile")

export default {
  puppeteerOptions: {
    headless: true,
    ignoreHTTPSErrors: false,
    acceptInsecureCerts: false,
    args: ["--disable-gpu", "--disable-gpu-shader-disk-cache", "--disable-background-networking"],
  },
  chrome: {useSystem:true},
  ci: {buildStatic:true, reporter:"jsonSimple"},
  puppeteerClusterOptions: {maxConcurrency:workers},
  scanner: {throttle},
  lighthouseOptions: {
    onlyCategories:["performance","accessibility","best-practices","seo"],
    ...(throttle && process.env.SCAN_DEVICE !== "desktop" ? {
      throttlingMethod:"simulate",
      throttling:{rttMs:150,throughputKbps:1638.4,requestLatencyMs:600,
        downloadThroughputKbps:1638.4,uploadThroughputKbps:750,cpuSlowdownMultiplier:factor},
    } : {}),
  },
  debug:false,
}
