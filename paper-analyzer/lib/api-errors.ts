import { AnalysisError } from "@/lib/ai/analyze";
import { AiError } from "@/lib/ai/provider";
import { EgressBlockedError } from "@/lib/egress";

/** Turns the errors our own code throws into a status code and a message the screen can show. */
export function errorResponse(err: unknown): Response {
  if (err instanceof EgressBlockedError) return Response.json({ error: err.message, code: err.code }, { status: 403 });
  if (err instanceof AnalysisError) {
    const status = { "not-found": 404, sensitive: 409, "no-text": 422, busy: 409, "invalid-output": 502 }[err.code];
    return Response.json({ error: err.message, code: err.code }, { status });
  }
  if (err instanceof AiError) return Response.json({ error: err.message, code: "ai" }, { status: 502 });
  console.error("request failed", err);
  return Response.json({ error: "서버에서 오류가 났습니다." }, { status: 500 });
}
