import { readFile } from "node:fs/promises";
import { getPaper, pdfPath } from "@/lib/storage/papers";

export async function GET(_req: Request, ctx: RouteContext<"/api/papers/[id]/pdf">) {
  const { id } = await ctx.params;
  if (!getPaper(id)) return Response.json({ error: "not found" }, { status: 404 });
  try {
    return new Response(new Uint8Array(await readFile(pdfPath(id))), { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "file missing" }, { status: 404 });
  }
}
