import { z } from "zod";
import { RecordError, createCategory, listCategories } from "@/lib/records";

export async function GET() {
  return Response.json({ categories: listCategories() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const parsed = z.object({ name: z.string() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "이름이 필요합니다." }, { status: 400 });
  try {
    return Response.json({ category: createCategory(parsed.data.name) }, { status: 201 });
  } catch (err) {
    if (err instanceof RecordError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
