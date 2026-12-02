import { latestAnalysis } from "@/lib/ai/analyze";
import { toDocx } from "@/lib/export/docx";
import { toMarkdown } from "@/lib/export/markdown";
import { loadFigureImages, safeFileName, type ExportInput } from "@/lib/export/shared";
import { listFigures } from "@/lib/storage/figures";
import { getPaper } from "@/lib/storage/papers";
import { latestFutureReport } from "@/lib/trends/store";

export async function GET(req: Request, ctx: RouteContext<"/api/papers/[id]/export">) {
  const { id } = await ctx.params;
  const paper = getPaper(id);
  if (!paper) return Response.json({ error: "not found" }, { status: 404 });
  const format = new URL(req.url).searchParams.get("format");
  if (format !== "md" && format !== "docx") return Response.json({ error: "format must be md or docx" }, { status: 400 });

  const latest = latestAnalysis(id);
  const input: ExportInput = {
    paper,
    analysis: latest?.analysis ?? null,
    createdAt: latest?.createdAt ?? null,
    figures: await loadFigureImages(listFigures(id)),
    future: latestFutureReport(id)?.report ?? null,
  };
  const base = safeFileName(paper.title ?? paper.fileName);
  const headers = (type: string, ext: string) => ({
    "Content-Type": type,
    "Content-Disposition": `attachment; filename="paper.${ext}"; filename*=UTF-8''${encodeURIComponent(`${base}.${ext}`)}`,
    "Cache-Control": "no-store",
  });
  if (format === "md") return new Response(toMarkdown(input), { headers: headers("text/markdown; charset=utf-8", "md") });
  return new Response(new Uint8Array(await toDocx(input)), { headers: headers("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx") });
}
