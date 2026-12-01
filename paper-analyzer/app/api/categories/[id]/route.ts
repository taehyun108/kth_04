import { z } from "zod";
import { RecordError, deleteCategory, renameCategory } from "@/lib/records";

const idOf = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);

export async function PATCH(req: Request, ctx: RouteContext<"/api/categories/[id]">) {
  const id = idOf((await ctx.params).id);
  const parsed = z.object({ name: z.string() }).safeParse(await req.json().catch(() => null));
  if (!Number.isFinite(id) || !parsed.success) return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  try {
    return Response.json({ category: renameCategory(id, parsed.data.name) });
  } catch (err) {
    if (err instanceof RecordError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/categories/[id]">) {
  const id = idOf((await ctx.params).id);
  if (!Number.isFinite(id)) return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  return deleteCategory(id) ? Response.json({ ok: true }) : Response.json({ error: "not found" }, { status: 404 });
}
