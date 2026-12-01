import { errorResponse } from "@/lib/api-errors";
import { egressFetch } from "@/lib/egress";
import { aiConfig } from "@/lib/settings";

/** Model ids the configured endpoint offers, for the settings drop-down. Being listed does not guarantee a free key can call it. */
export async function GET() {
  const c = aiConfig();
  if (c.provider === "mock") return Response.json({ models: ["mock-1"] });
  if (c.provider === "nvidia" && !c.apiKey) return Response.json({ error: c.problem }, { status: 409 });
  try {
    const res = await egressFetch({ kind: "ai-chat" }, `${c.baseURL.replace(/\/$/, "")}/models`, { headers: { Authorization: `Bearer ${c.apiKey}`, Accept: "application/json" } });
    if (!res.ok) return Response.json({ error: `모델 목록을 가져오지 못했습니다 (HTTP ${res.status}).` }, { status: 502 });
    const body = (await res.json()) as { data?: { id?: unknown }[] };
    const models = (body.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === "string").sort();
    return Response.json({ models });
  } catch (err) {
    return errorResponse(err);
  }
}
