import { z } from "zod";
import { askPaper, ChatError, turnSchema } from "@/lib/ai/chat";
import { errorResponse } from "@/lib/api-errors";

export const maxDuration = 300;

const bodySchema = z.object({ question: z.string().max(5000), history: z.array(turnSchema).max(40).default([]) });

export async function POST(req: Request, ctx: RouteContext<"/api/papers/[id]/chat">) {
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "잘못된 요청입니다.", code: "bad-request" }, { status: 400 });
  try {
    return Response.json(await askPaper(id, parsed.data.question, parsed.data.history, { signal: req.signal }));
  } catch (err) {
    if (err instanceof ChatError) {
      const status = { "not-found": 404, "no-text": 422, "invalid-output": 502, "bad-request": 400 }[err.code];
      return Response.json({ error: err.message, code: err.code }, { status });
    }
    return errorResponse(err);
  }
}
