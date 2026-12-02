import { z } from "zod";
import { getSetting, setSetting } from "@/lib/settings";

const MODEL_ID = /^[\w./:@+-]{1,120}$/;
const bodySchema = z.object({
  provider: z.enum(["nvidia", "openai", "anthropic", "local", ""]).optional(),
  model: z.string().regex(MODEL_ID).or(z.literal("")).optional(),
  visionModel: z.string().regex(MODEL_ID).or(z.literal("")).optional(),
  embedModel: z.string().regex(MODEL_ID).or(z.literal("")).optional(),
  trendYears: z.number().int().min(1).max(10).optional(),
});

const read = () => ({
  provider: getSetting("ai.provider") ?? "",
  model: getSetting("ai.model") ?? "",
  visionModel: getSetting("ai.vision_model") ?? "",
  embedModel: getSetting("ai.embed_model") ?? "",
  trendYears: Number(getSetting("trends.years") ?? 3),
});

export async function GET() {
  return Response.json(read(), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: `잘못된 설정입니다: ${parsed.error.issues[0]?.path.join(".")}` }, { status: 400 });
  const b = parsed.data;
  if (b.provider !== undefined) setSetting("ai.provider", b.provider);
  if (b.model !== undefined) setSetting("ai.model", b.model);
  if (b.visionModel !== undefined) setSetting("ai.vision_model", b.visionModel);
  if (b.embedModel !== undefined) setSetting("ai.embed_model", b.embedModel);
  if (b.trendYears !== undefined) setSetting("trends.years", String(b.trendYears));
  return Response.json(read());
}
