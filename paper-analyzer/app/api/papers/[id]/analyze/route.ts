import { analyzePaper } from "@/lib/ai/analyze";
import { errorResponse } from "@/lib/api-errors";

// A real model can take a minute or two for a long paper.
export const maxDuration = 300;

export async function POST(_req: Request, ctx: RouteContext<"/api/papers/[id]/analyze">) {
  const { id } = await ctx.params;
  try {
    const { analysisId, analysis } = await analyzePaper(id);
    return Response.json({ analysisId, analysis });
  } catch (err) {
    return errorResponse(err);
  }
}
