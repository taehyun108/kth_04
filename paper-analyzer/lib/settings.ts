import { getDb } from "@/lib/db";

/** Small key-value store for choices made in the settings screen. API keys are never stored here (they live in .env.local). */
export function getSetting(key: string): string | null {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string | null): void {
  if (value === null || value === "") getDb().prepare("DELETE FROM settings WHERE key = ?").run(key);
  else getDb().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export type AiProviderId = "nvidia" | "local" | "mock";

export type AiConfig = {
  provider: AiProviderId;
  baseURL: string;
  model: string;
  /** Model used for pictures, when that optional feature is on. */
  visionModel: string;
  embedModel: string;
  apiKey: string;
  configured: boolean;
  problem: string | null;
};

const DEFAULTS = { nvidiaBase: "https://integrate.api.nvidia.com/v1", localBase: "http://localhost:11434/v1" };

/** Provider and endpoint come from the environment; the model can be changed in the settings screen. */
export function aiConfig(): AiConfig {
  const raw = (getSetting("ai.provider") || process.env.AI_PROVIDER || "nvidia").toLowerCase();
  const provider: AiProviderId = raw === "local" || raw === "mock" ? raw : "nvidia";
  const model = getSetting("ai.model") || (provider === "local" ? process.env.AI_LOCAL_MODEL : process.env.NVIDIA_MODEL) || "";
  const visionModel = getSetting("ai.vision_model") || process.env.NVIDIA_VISION_MODEL || "";
  const embedModel = getSetting("ai.embed_model") || process.env.NVIDIA_EMBED_MODEL || "";
  const baseURL = provider === "local" ? process.env.AI_LOCAL_BASE_URL || DEFAULTS.localBase : process.env.NVIDIA_BASE_URL || DEFAULTS.nvidiaBase;
  const apiKey = provider === "local" ? process.env.AI_LOCAL_API_KEY || "local" : process.env.NVIDIA_API_KEY || "";

  let problem: string | null = null;
  if (provider === "nvidia" && !apiKey) problem = "NVIDIA_API_KEY가 .env.local에 없습니다.";
  else if (provider !== "mock" && !model) problem = "사용할 모델이 정해지지 않았습니다. 설정 화면에서 고르거나 .env.local에 모델 ID를 적어 주세요.";
  return { provider, baseURL, model: provider === "mock" ? model || "mock-1" : model, visionModel, embedModel, apiKey, configured: problem === null, problem };
}
