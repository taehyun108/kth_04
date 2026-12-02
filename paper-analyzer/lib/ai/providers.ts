/** Provider names and key variables. No server-only imports, so client components can use it. */
export type AiProviderId = "nvidia" | "openai" | "anthropic" | "local" | "mock";

/** Names shown on screen. */
export const PROVIDER_LABEL: Record<AiProviderId, string> = {
  nvidia: "NVIDIA 무료 API",
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  local: "내 컴퓨터의 모델",
  mock: "모의 모델(시험용)",
};

/** The variable that holds each cloud provider's key. Read from the system environment or .env.local; never stored by the app. */
export const KEY_VAR: Partial<Record<AiProviderId, string>> = { nvidia: "NVIDIA_API_KEY", openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };
