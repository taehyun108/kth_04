import { AiError } from "@/lib/ai/provider";
import { EgressBlockedError } from "@/lib/egress";
import { DescribeError, describeFigure } from "@/lib/figures/describe";
import { FIGURE_ID_RE } from "@/lib/storage/figures";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: RouteContext<"/api/papers/[id]/figures/[figId]/describe">) {
  const { id, figId } = await ctx.params;
  if (!FIGURE_ID_RE.test(figId)) return Response.json({ error: "not found" }, { status: 404 });
  try {
    return Response.json({ description: await describeFigure(id, figId) });
  } catch (err) {
    if (err instanceof EgressBlockedError) return Response.json({ error: err.message, code: "blocked" }, { status: 403 });
    if (err instanceof DescribeError) return Response.json({ error: err.message, code: err.code }, { status: err.code === "not-found" ? 404 : err.code === "off" ? 409 : 502 });
    if (err instanceof AiError) return Response.json({ error: err.message }, { status: 502 });
    throw err;
  }
}
