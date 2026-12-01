import { z } from "zod";
import { RecordError, getNote, setNote, setPaperCategory, setSensitive } from "@/lib/records";
import { deletePaper, getPaper } from "@/lib/storage/papers";

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]">) {
  const { id } = await ctx.params;
  const paper = getPaper(id);
  return paper ? Response.json({ paper, note: getNote(id) }) : Response.json({ error: "not found" }, { status: 404 });
}

const patchSchema = z.object({
  categoryId: z.number().int().nullable().optional(),
  relevant: z.boolean().optional(),
  memo: z.string().max(5000).optional(),
  sensitive: z.boolean().optional(),
});

/** Category, "relevant to my research" mark, memo, and the sensitive switch. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/papers/[id]">) {
  const { id } = await ctx.params;
  if (!getPaper(id)) return Response.json({ error: "not found" }, { status: 404 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  const b = parsed.data;
  try {
    if (b.categoryId !== undefined) setPaperCategory(id, b.categoryId);
    if (b.relevant !== undefined || b.memo !== undefined) setNote(id, { relevant: b.relevant, memo: b.memo });
    if (b.sensitive !== undefined) setSensitive(id, b.sensitive);
  } catch (err) {
    if (err instanceof RecordError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
  return Response.json({ paper: getPaper(id), note: getNote(id) });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/papers/[id]">) {
  const { id } = await ctx.params;
  return (await deletePaper(id)) ? Response.json({ ok: true }) : Response.json({ error: "not found" }, { status: 404 });
}
