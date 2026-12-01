import { getPaper, readPages } from "@/lib/storage/papers";

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]/pages">) {
  const { id } = await ctx.params;
  if (!getPaper(id)) return Response.json({ error: "not found" }, { status: 404 });
  const pages = await readPages(id);
  return pages ? Response.json(pages, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "no extraction" }, { status: 404 });
}
