import { figureVersion } from "@/lib/figures/url";
import { FIGURE_ID_RE, getFigure, readFigureImage } from "@/lib/storage/figures";
import { getPaper } from "@/lib/storage/papers";

export async function GET(req: Request, ctx: RouteContext<"/api/papers/[id]/figures/[figId]/image">) {
  const { id, figId } = await ctx.params;
  const paper = getPaper(id);
  if (!paper || !FIGURE_ID_RE.test(figId)) return Response.json({ error: "not found" }, { status: 404 });
  const img = await readFigureImage(id, figId);
  if (!img) return Response.json({ error: "not found" }, { status: 404 });
  // A URL naming the current crop never changes meaning, so the browser may keep it. Sensitive papers are never cached.
  const fig = getFigure(id, figId);
  const keep = !!fig && !paper.sensitive && new URL(req.url).searchParams.get("v") === figureVersion(fig);
  return new Response(new Uint8Array(img), {
    headers: { "Content-Type": "image/png", "Cache-Control": keep ? "private, max-age=31536000, immutable" : "no-store" },
  });
}
