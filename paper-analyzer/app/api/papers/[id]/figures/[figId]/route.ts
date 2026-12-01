import { FigureError, deleteFigure, figureInputSchema, listFigures, upsertFigure } from "@/lib/storage/figures";

function fail(err: unknown) {
  if (err instanceof FigureError) return Response.json({ error: err.message }, { status: err.status });
  console.error("figure route failed", err);
  return Response.json({ error: "internal error" }, { status: 500 });
}

/** multipart: `figures` = JSON with the fields to change, optional `img:new` = replacement PNG. Marks the figure as manual. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/papers/[id]/figures/[figId]">) {
  const { id, figId } = await ctx.params;
  try {
    const current = listFigures(id).find((f) => f.id === figId);
    if (!current) throw new FigureError("figure not found", 404);
    const form = await req.formData();
    const raw = form.get("figures");
    const patch = typeof raw === "string" ? (JSON.parse(raw) as object) : {};
    const item = figureInputSchema.safeParse({ ...current, ...patch, id: figId, source: "manual" });
    if (!item.success) throw new FigureError(`invalid figure: ${item.error.issues[0]?.message}`);
    const file = form.get("img:new");
    const png = file instanceof File ? Buffer.from(await file.arrayBuffer()) : undefined;
    return Response.json({ figure: await upsertFigure(id, item.data, png) });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/papers/[id]/figures/[figId]">) {
  const { id, figId } = await ctx.params;
  try {
    return (await deleteFigure(id, figId)) ? Response.json({ ok: true }) : Response.json({ error: "not found" }, { status: 404 });
  } catch (err) {
    return fail(err);
  }
}
