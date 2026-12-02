import { z } from "zod";
import { RecordError, deleteCategory, moveCategory, renameCategory, listCategories } from "@/lib/records";

const idOf = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);
const bodySchema = z.object({ name: z.string().optional(), parentId: z.number().int().nullable().optional() }).refine((b) => b.name !== undefined || b.parentId !== undefined);

/** { name } renames, { parentId } moves (null = to the top level). */
export async function PATCH(req: Request, ctx: RouteContext<"/api/categories/[id]">) {
  const id = idOf((await ctx.params).id);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!Number.isFinite(id) || !parsed.success) return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  try {
    if (parsed.data.name !== undefined) renameCategory(id, parsed.data.name);
    if (parsed.data.parentId !== undefined) moveCategory(id, parsed.data.parentId);
    return Response.json({ category: listCategories().find((c) => c.id === id) });
  } catch (err) {
    if (err instanceof RecordError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/categories/[id]">) {
  const id = idOf((await ctx.params).id);
  if (!Number.isFinite(id)) return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  try {
    return deleteCategory(id) ? Response.json({ ok: true }) : Response.json({ error: "not found" }, { status: 404 });
  } catch (err) {
    if (err instanceof RecordError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
