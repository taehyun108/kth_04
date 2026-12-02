import { z } from "zod";
import { RecordError, createCategory, listCategories } from "@/lib/records";

export async function GET() {
  return Response.json({ categories: listCategories() }, { headers: { "Cache-Control": "no-store" } });
}

/** { name } for a top-level category, { name, parentId } for a sub-category. A name like "배터리 > 양극재" creates the levels it names. */
export async function POST(req: Request) {
  const parsed = z.object({ name: z.string(), parentId: z.number().int().nullable().optional() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "이름이 필요합니다." }, { status: 400 });
  try {
    return Response.json({ category: createCategory(parsed.data.name, parsed.data.parentId ?? null) }, { status: 201 });
  } catch (err) {
    if (err instanceof RecordError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
