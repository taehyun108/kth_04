import { deletePaper, getPaper } from "@/lib/storage/papers";

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]">) {
  const { id } = await ctx.params;
  const paper = getPaper(id);
  return paper ? Response.json({ paper }) : Response.json({ error: "not found" }, { status: 404 });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/papers/[id]">) {
  const { id } = await ctx.params;
  return (await deletePaper(id)) ? Response.json({ ok: true }) : Response.json({ error: "not found" }, { status: 404 });
}
