import OpenAI from "openai";
import { EgressBlockedError, egressFetch } from "@/lib/egress";
import type { AiProviderId } from "@/lib/settings";
import { AiError, type AiProvider, type ChatMessage, type ChatReply, type ChatRequest } from "./provider";

const RETRY_DELAYS_MS = [1500, 4000, 10000];

/** Any OpenAI-compatible chat endpoint: NVIDIA's hosted API, or a local server such as Ollama. Every request goes through egressFetch. */
export class OpenAiCompatProvider implements AiProvider {
  constructor(
    readonly id: AiProviderId,
    readonly model: string,
    readonly local: boolean,
    private readonly baseURL: string,
    private readonly apiKey: string,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async chat(req: ChatRequest): Promise<ChatReply> {
    const client = new OpenAI({
      apiKey: this.apiKey,
      baseURL: this.baseURL,
      maxRetries: 0,
      timeout: 240_000,
      fetch: (url, init) => egressFetch({ kind: "ai-chat", paperIds: req.paperIds }, url as string | URL, init as RequestInit),
    });

    for (let attempt = 0; ; attempt++) {
      try {
        const limit = req.maxTokens ?? 8000;
        // OpenAI's newer models reject max_tokens and any temperature but the default; the other endpoints accept the classic form.
        const params =
          this.id === "openai"
            ? { max_completion_tokens: limit }
            : { max_tokens: limit, temperature: req.temperature ?? 0.2 };
        const res = await client.chat.completions.create({ model: req.model ?? this.model, messages: req.messages.map(toWire), ...params }, { signal: req.signal });
        const text = res.choices[0]?.message?.content ?? "";
        if (!text.trim()) throw new AiError("모델이 빈 응답을 돌려줬습니다.");
        return { text, usage: { promptTokens: res.usage?.prompt_tokens, completionTokens: res.usage?.completion_tokens } };
      } catch (err) {
        const blocked = findBlocked(err);
        if (blocked) throw blocked;
        const status = err instanceof OpenAI.APIError ? err.status : undefined;
        const retryable = status === 429 || (status !== undefined && status >= 500) || (err instanceof OpenAI.APIConnectionError && !(err instanceof OpenAI.APIUserAbortError));
        if (retryable && attempt < RETRY_DELAYS_MS.length) {
          const retryAfter = err instanceof OpenAI.APIError ? Number(err.headers?.["retry-after"]) : NaN;
          await this.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 30000) : RETRY_DELAYS_MS[attempt]);
          continue;
        }
        if (err instanceof AiError) throw err;
        throw new AiError(describe(err, status), status);
      }
    }
  }
}

function toWire(m: ChatMessage): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  if (m.role !== "user" || !m.images?.length) return { role: m.role, content: m.content } as OpenAI.Chat.Completions.ChatCompletionMessageParam;
  return { role: "user", content: [{ type: "text", text: m.content }, ...m.images.map((url) => ({ type: "image_url" as const, image_url: { url } }))] };
}

function findBlocked(err: unknown): EgressBlockedError | null {
  for (let e: unknown = err, i = 0; e && i < 4; e = (e as { cause?: unknown }).cause, i++) {
    if (e instanceof EgressBlockedError) return e;
  }
  return null;
}

function describe(err: unknown, status?: number): string {
  if (status === 401 || status === 403) return "API 키가 거부되었습니다. 키 값을 확인해 주세요. (NVIDIA는 발급 시 Public API Endpoints 포함 여부도 확인)";
  if (status === 404) return "모델 또는 주소를 찾지 못했습니다. 설정의 모델 ID와 해당 서비스의 BASE_URL 환경변수를 확인해 주세요.";
  if (status === 429) return "요청 한도를 넘었습니다. 잠시 뒤 다시 시도해 주세요.";
  return err instanceof Error ? err.message : String(err);
}
