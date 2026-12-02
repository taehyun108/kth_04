import { getPaper, pageTextsEtag, readPages, readPageTexts } from "@/lib/storage/papers";

export async function GET(req: Request, ctx: RouteContext<"/api/papers/[id]/pages">) {
  const { id } = await ctx.params;
  if (!getPaper(id)) return Response.json({ error: "not found" }, { status: 404 });
  // ?view=text: just the text of each page, for reading. Without it: everything, including text positions.
  if (new URL(req.url).searchParams.get("view") === "text") {
    // The tag changes when the pages are read again, so a repeat visit costs one tiny request (304) instead of the whole text.
    const etag = await pageTextsEtag(id);
    const headers: Record<string, string> = { "Cache-Control": "private, no-cache", ...(etag ? { ETag: etag } : {}) };
    if (etag && req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    const pages = await readPageTexts(id);
    return pages ? Response.json({ pages }, { headers }) : Response.json({ error: "no extraction" }, { status: 404 });
  }
  const pages = await readPages(id);
  return pages ? Response.json(pages, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "no extraction" }, { status: 404 });
}
