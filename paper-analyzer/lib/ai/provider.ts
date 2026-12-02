import { aiConfig, type AiConfig, type AiProviderId } from "@/lib/settings";
import { MockProvider } from "./mock";
import { OpenAiCompatProvider } from "./openaiCompat";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string; /** PNG data URLs shown to a vision model. */ images?: string[] };

export type ChatRequest = {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Use this model instead of the default one (for pictures). */
  model?: string;
  /** Papers whose content is in the messages. The egress door uses this to refuse sensitive ones. */
  paperIds: string[];
  signal?: AbortSignal;
};

export type ChatReply = { text: string; usage?: { promptTokens?: number; completionTokens?: number } };

export interface AiProvider {
  id: AiProviderId;
  model: string;
  /** A model on this machine: even papers marked sensitive may be sent to it. */
  local: boolean;
  chat(req: ChatRequest): Promise<ChatReply>;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function createProvider(cfg: AiConfig = aiConfig()): AiProvider {
  if (cfg.provider === "mock") return new MockProvider(cfg.model);
  if (!cfg.configured) throw new AiError(cfg.problem ?? "AI 설정이 완료되지 않았습니다.");
  return new OpenAiCompatProvider(cfg.provider, cfg.model, cfg.provider === "local", cfg.baseURL, cfg.apiKey);
}
