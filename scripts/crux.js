// Field data is optional. Never append keys to URLs, task status or logs.
async function queryCrux(url, device, token = process.env.CRUX_API_KEY) {
  if (!token) return null;
  const result = await fetch("https://chromeuxreport.googleapis.com/v1/records:queryRecord", {
    method: "POST",
    headers: { "X-Goog-Api-Key": token, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15000),
    redirect: "error",
    body: JSON.stringify({
      origin: new URL(url).origin,
      formFactor: device === "mobile" ? "PHONE" : "DESKTOP",
      metrics: ["largest_contentful_paint", "cumulative_layout_shift", "interaction_to_next_paint"],
    }),
  });
  if (result.status === 404) return null;
  if (!result.ok) throw new Error("CrUX " + result.status);
  const { record } = await result.json();
  const value = (k) => {
    const raw = record?.metrics?.[k]?.percentiles?.p75;
    return raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
  };
  return {
    lcp: value("largest_contentful_paint"),
    cls: value("cumulative_layout_shift"),
    inp: value("interaction_to_next_paint"),
    period: record?.collectionPeriod,
  };
}
module.exports = { queryCrux };
