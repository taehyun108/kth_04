import { z } from "zod";
import { FigureError, figureInputSchema, listFigures, nextManualId, replaceAutoFigures, upsertFigure } from "@/lib/storage/figures";
import { getPaper } from "@/lib/storage/papers";

function fail(err: unknown) {
  if (err instanceof FigureError) return Response.json({ error: err.message }, { status: err.status });
  console.error("figures route failed", err);
  return Response.json({ error: "internal error" }, { status: 500 });
}

async function readForm(req: Request) {
  const form = await req.formData();
  const raw = form.get("figures");
  if (typeof raw !== "string") throw new FigureError("field `figures` (JSON) is required");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new FigureError("`figures` is not valid JSON");
  }
  const images = new Map<string, Buffer>();
  for (const [key, value] of form.entries()) {
    if (key.startsWith("img:") && value instanceof File) images.set(key.slice(4), Buffer.from(await value.arrayBuffer()));
  }
  return { json, images };
}

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]/figures">) {
  const { id } = await ctx.params;
  if (!getPaper(id)) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json({ figures: listFigures(id) }, { headers: { "Cache-Control": "no-store" } });
}

/** multipart: `figures` = JSON array of automatically found figures, `img:<id>` = PNG for each. Manual figures are kept. */
export async function PUT(req: Request, ctx: RouteContext<"/api/papers/[id]/figures">) {
  const { id } = await ctx.params;
  try {
    const { json, images } = await readForm(req);
    const items = z.array(figureInputSchema).max(300).safeParse(json);
    if (!items.success) throw new FigureError(`invalid figures: ${items.error.issues[0]?.message}`);
    return Response.json({ figures: await replaceAutoFigures(id, items.data, images) });
  } catch (err) {
    return fail(err);
  }
}

/** multipart: `figures` = JSON object without `id`/`source` (a new manual figure), `img:new` = PNG. */
export async function POST(req: Request, ctx: RouteContext<"/api/papers/[id]/figures">) {
  const { id } = await ctx.params;
  try {
    if (!getPaper(id)) throw new FigureError("paper not found", 404);
    const { json, images } = await readForm(req);
    const item = figureInputSchema.safeParse({ ...(json as object), id: nextManualId(id), source: "manual" });
    if (!item.success) throw new FigureError(`invalid figure: ${item.error.issues[0]?.message}`);
    const png = images.get("new");
    if (!png) throw new FigureError("image `img:new` is required");
    return Response.json({ figure: await upsertFigure(id, item.data, png) }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
