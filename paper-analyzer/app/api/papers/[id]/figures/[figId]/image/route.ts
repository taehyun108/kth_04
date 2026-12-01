import { FIGURE_ID_RE, readFigureImage } from "@/lib/storage/figures";
import { getPaper } from "@/lib/storage/papers";

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]/figures/[figId]/image">) {
  const { id, figId } = await ctx.params;
  if (!getPaper(id) || !FIGURE_ID_RE.test(figId)) return Response.json({ error: "not found" }, { status: 404 });
  const img = await readFigureImage(id, figId);
  if (!img) return Response.json({ error: "not found" }, { status: 404 });
  return new Response(new Uint8Array(img), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
}
