import { aiConfig } from "@/lib/settings";

/** Which AI is set up, without ever returning the key. */
export async function GET() {
  const c = aiConfig();
  return Response.json({ provider: c.provider, model: c.model, visionModel: c.visionModel, embedModel: c.embedModel, configured: c.configured, problem: c.problem, local: c.provider === "local", hasKey: c.apiKey.length > 0 }, { headers: { "Cache-Control": "no-store" } });
}
