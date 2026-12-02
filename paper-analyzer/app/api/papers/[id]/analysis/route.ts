import { listAnalyses } from "@/lib/ai/analyze";
import { getPaper } from "@/lib/storage/papers";

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]/analysis">) {
  const { id } = await ctx.params;
  if (!getPaper(id)) return Response.json({ error: "not found" }, { status: 404 });
  const all = listAnalyses(id);
  return Response.json(
    { latest: all[0] ?? null, history: all.map((a) => ({ id: a.id, createdAt: a.createdAt, provider: a.provider, model: a.model, promptVersion: a.promptVersion })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
