import { InvalidPaperError, listPapers, savePaper } from "@/lib/storage/papers";

export async function GET() {
  return Response.json({ papers: await listPapers() });
}

/** multipart/form-data: `pdf` (file) and `extraction` (JSON string, see lib/pdf/schema.ts). */
export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Expected multipart form data" }, { status: 400 });
  }
  const file = form.get("pdf");
  const extractionJson = form.get("extraction");
  if (!(file instanceof File) || typeof extractionJson !== "string") {
    return Response.json({ error: "Fields `pdf` (file) and `extraction` (JSON) are required" }, { status: 400 });
  }
  let extraction: unknown;
  try {
    extraction = JSON.parse(extractionJson);
  } catch {
    return Response.json({ error: "`extraction` is not valid JSON" }, { status: 400 });
  }
  try {
    const result = await savePaper(Buffer.from(await file.arrayBuffer()), extraction);
    return Response.json(result, { status: result.duplicate ? 200 : 201 });
  } catch (err) {
    if (err instanceof InvalidPaperError) return Response.json({ error: err.message }, { status: 400 });
    console.error("saving paper failed", err);
    return Response.json({ error: "Could not save the paper" }, { status: 500 });
  }
}
