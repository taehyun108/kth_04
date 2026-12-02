import { KEY_VAR, type AiProviderId } from "@/lib/ai/providers";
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

export { KEY_VAR, PROVIDER_LABEL, type AiProviderId } from "@/lib/ai/providers";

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

const DEFAULTS = {
  nvidiaBase: "https://integrate.api.nvidia.com/v1",
  openaiBase: "https://api.openai.com/v1",
  // Anthropic's OpenAI-compatible endpoint, so the same client code can be used. Not checked against the live service.
  anthropicBase: "https://api.anthropic.com/v1",
  localBase: "http://localhost:11434/v1",
};

/** Provider and endpoint come from the environment; the model can be changed in the settings screen. */
export function aiConfig(): AiConfig {
  const raw = (getSetting("ai.provider") || process.env.AI_PROVIDER || "nvidia").toLowerCase();
  const provider: AiProviderId = raw === "local" || raw === "mock" || raw === "openai" || raw === "anthropic" ? raw : "nvidia";
  const env = process.env;
  const modelFromEnv = { nvidia: env.NVIDIA_MODEL, openai: env.OPENAI_MODEL, anthropic: env.ANTHROPIC_MODEL, local: env.AI_LOCAL_MODEL, mock: "" }[provider];
  const model = getSetting("ai.model") || modelFromEnv || "";
  const visionModel = getSetting("ai.vision_model") || env.NVIDIA_VISION_MODEL || "";
  const embedModel = getSetting("ai.embed_model") || env.NVIDIA_EMBED_MODEL || "";
  const baseURL = {
    nvidia: env.NVIDIA_BASE_URL || DEFAULTS.nvidiaBase,
    openai: env.OPENAI_BASE_URL || DEFAULTS.openaiBase,
    anthropic: env.ANTHROPIC_OPENAI_BASE_URL || DEFAULTS.anthropicBase,
    local: env.AI_LOCAL_BASE_URL || DEFAULTS.localBase,
    mock: "",
  }[provider];
  const keyVar = KEY_VAR[provider];
  const apiKey = provider === "local" ? env.AI_LOCAL_API_KEY || "local" : keyVar ? (env[keyVar] ?? "") : "";

  let problem: string | null = null;
  if (keyVar && !apiKey) problem = `${keyVar}가 시스템 환경변수나 .env.local에 없습니다.`;
  else if (provider !== "mock" && !model) problem = "사용할 모델이 정해지지 않았습니다. 설정 화면에서 고르거나 환경변수에 모델 ID를 적어 주세요.";
  return { provider, baseURL, model: provider === "mock" ? model || "mock-1" : model, visionModel, embedModel, apiKey, configured: problem === null, problem };
}
