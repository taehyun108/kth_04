import { listRecords } from "@/lib/records";

/** ?q=text&category=<id|none>&relevant=1 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const cat = u.searchParams.get("category");
  const categoryId = cat === "none" ? "none" : cat && /^\d+$/.test(cat) ? Number(cat) : undefined;
  const rows = listRecords({ q: u.searchParams.get("q") ?? undefined, categoryId, relevantOnly: u.searchParams.get("relevant") === "1" });
  return Response.json({ records: rows }, { headers: { "Cache-Control": "no-store" } });
}
