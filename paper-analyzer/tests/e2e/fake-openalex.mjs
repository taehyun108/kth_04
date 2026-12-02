// A stand-in for api.openalex.org used by the end-to-end tests. It answers the two kinds of query the app makes
// and records every request, so tests can check exactly what left the app.
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 3101);
const seen = [];

const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const json = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/__health") return json(200, { ok: true });
  if (url.pathname === "/__log") return json(200, { requests: seen });
  if (url.pathname === "/__reset") {
    seen.length = 0;
    return json(200, { ok: true });
  }
  if (url.pathname !== "/works") return json(404, { error: "not found" });

  seen.push({ search: url.searchParams.get("search"), filter: url.searchParams.get("filter"), groupBy: url.searchParams.get("group_by"), query: url.search, auth: !!req.headers.authorization });
  const search = url.searchParams.get("search") ?? "";
  const m = /from_publication_date:(\d{4}).*to_publication_date:(\d{4})/.exec(url.searchParams.get("filter") ?? "");
  const from = Number(m?.[1] ?? 2024);
  const to = Number(m?.[2] ?? 2026);
  if (url.searchParams.get("group_by") === "publication_year") {
    const base = 1000 + (hash(search) % 500);
    const group_by = [];
    for (let y = from; y <= to; y++) if (y !== from + 1) group_by.push({ key: String(y), key_display_name: String(y), count: base + (y - from) * 100 });
    return json(200, { meta: { count: group_by.length }, group_by });
  }
  const results = [1, 2, 3].map((i) => ({
    id: `https://openalex.org/W${hash(search) % 1000}${i}`,
    doi: `https://doi.org/10.1234/${hash(search) % 1000}.${i}`,
    display_name: `Highly cited work ${i} about ${search.replaceAll('"', "")}`,
    publication_year: to - i,
    cited_by_count: 500 - i * 100,
    primary_location: { source: { display_name: "Journal of Tests" } },
  }));
  return json(200, { meta: { count: 3 }, results });
}).listen(port, () => console.log(`fake openalex on ${port}`));
