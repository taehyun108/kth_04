import { z } from "zod";
import { errorResponse } from "@/lib/api-errors";
import { getPaper } from "@/lib/storage/papers";
import { FutureError, generateFuture } from "@/lib/trends/generate";
import { latestFutureReport } from "@/lib/trends/store";

export const maxDuration = 300;

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]/future">) {
  const { id } = await ctx.params;
  if (!getPaper(id)) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json({ latest: latestFutureReport(id) }, { headers: { "Cache-Control": "no-store" } });
}

const bodySchema = z.object({ keywords: z.array(z.string().min(1).max(80)).max(5).optional(), refresh: z.boolean().optional() });

/** Body (optional): { keywords?: string[] } to use keywords typed by the user, { refresh: true } to skip the one-week cache. */
export async function POST(req: Request, ctx: RouteContext<"/api/papers/[id]/future">) {
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  try {
    const { id: reportId, report } = await generateFuture(id, { keywords: parsed.data.keywords, forceTrends: parsed.data.refresh });
    return Response.json({ id: reportId, report });
  } catch (err) {
    if (err instanceof FutureError) {
      const status = { "not-found": 404, "analysis-required": 409, busy: 409, "invalid-output": 502 }[err.code];
      return Response.json({ error: err.message, code: err.code }, { status });
    }
    return errorResponse(err);
  }
}
