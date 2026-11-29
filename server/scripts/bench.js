// Calls a few cached endpoints twice and prints MISS vs HIT response times.
//
// Usage:
//   npm run dev          (in another terminal, with REDIS_URL set)
//   npm run bench
//
// Optional env:
//   BENCH_URL=https://your-api.onrender.com  (default: http://localhost:PORT)
//   BENCH_TOKEN=<owner access token>         (also benchmarks owner analytics)
const env = require("../src/config/env");

const BASE_URL = (process.env.BENCH_URL || `http://localhost:${env.PORT}`).replace(/\/$/, "");
const TOKEN = process.env.BENCH_TOKEN || "";

// A unique query param makes the first call a guaranteed MISS.
// Controllers ignore unknown params, and the key expires with its TTL.
const runId = Date.now();

async function timedGet(path) {
  const headers = TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};
  const start = performance.now();
  const res = await fetch(BASE_URL + path, { headers });
  await res.text(); // include download time
  const ms = performance.now() - start;
  return { status: res.status, cache: res.headers.get("x-cache") || "-", ms };
}

function withRunId(path) {
  return path + (path.includes("?") ? "&" : "?") + `bench=${runId}`;
}

async function main() {
  console.log(`Benchmarking ${BASE_URL}\n`);

  // Find a real restaurant id to use in the other paths
  const listRes = await fetch(`${BASE_URL}/api/restaurants?limit=1`);
  if (!listRes.ok) {
    throw new Error(`GET /api/restaurants returned ${listRes.status}. Is the server running?`);
  }
  const list = await listRes.json();
  const id = list.restaurants && list.restaurants[0] && list.restaurants[0]._id;
  if (!id) {
    throw new Error("No restaurants found. Seed the database first.");
  }

  const paths = [
    "/api/restaurants?limit=20",
    `/api/restaurants/${id}`,
    `/api/restaurants/${id}/menu`,
    `/api/restaurants/${id}/reviews`,
    "/api/restaurants/top-performers",
  ];
  if (TOKEN) {
    paths.push(`/api/restaurants/${id}/revenue`);
    paths.push(`/api/restaurants/${id}/top-customers`);
  }

  const rows = [];
  for (const path of paths) {
    const url = withRunId(path);
    const first = await timedGet(url);
    const second = await timedGet(url);

    rows.push({
      endpoint: path.replace(id, ":id"),
      status: first.status,
      first: `${first.cache} ${first.ms.toFixed(0)} ms`,
      second: `${second.cache} ${second.ms.toFixed(0)} ms`,
      speedup: second.cache === "HIT" ? `${(first.ms / second.ms).toFixed(1)}x` : "-",
    });
  }

  console.table(rows);

  if (rows.every((row) => row.second.startsWith("-"))) {
    console.log("\nNo X-Cache headers: REDIS_URL is not set or Redis is not connected.");
  }
}

main().catch((err) => {
  console.error("Bench failed:", err.message);
  process.exit(1);
});
