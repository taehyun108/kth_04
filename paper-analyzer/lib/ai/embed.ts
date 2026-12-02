import OpenAI from "openai";
import { EgressBlockedError, egressFetch } from "@/lib/egress";
import { aiConfig, type AiConfig } from "@/lib/settings";
import { AiError } from "./provider";

export interface Embedder {
  model: string;
  local: boolean;
  embed(texts: string[], paperIds: string[]): Promise<number[][]>;
}

/** Deterministic stand-in: hashed word counts, so texts that share words get similar vectors. */
export class MockEmbedder implements Embedder {
  readonly local = false;
  constructor(readonly model: string) {}
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => {
      const v = new Array<number>(64).fill(0);
      for (const w of t.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 64] += 1;
      return v;
    });
  }
}

export class OpenAiCompatEmbedder implements Embedder {
  constructor(
    readonly model: string,
    readonly local: boolean,
    private readonly baseURL: string,
    private readonly apiKey: string,
  ) {}

  async embed(texts: string[], paperIds: string[]): Promise<number[][]> {
    const client = new OpenAI({
      apiKey: this.apiKey,
      baseURL: this.baseURL,
      maxRetries: 2,
      timeout: 120_000,
      fetch: (url, init) => egressFetch({ kind: "ai-embed", paperIds }, url as string | URL, init as RequestInit),
    });
    try {
      // NVIDIA retrieval models want input_type; the field is ignored by servers that do not know it. Not verified against the live service.
      const res = await client.embeddings.create({ model: this.model, input: texts, encoding_format: "float", ...({ input_type: "passage", truncate: "END" } as object) });
      return res.data.map((d) => d.embedding);
    } catch (err) {
      for (let e: unknown = err, i = 0; e && i < 4; e = (e as { cause?: unknown }).cause, i++) if (e instanceof EgressBlockedError) throw e;
      throw new AiError(err instanceof Error ? err.message : String(err), err instanceof OpenAI.APIError ? err.status : undefined);
    }
  }
}

/** Null while no embedding model is chosen: the feature is off. */
export function createEmbedder(cfg: AiConfig = aiConfig()): Embedder | null {
  if (!cfg.embedModel || cfg.provider === "anthropic") return null; // Anthropic offers no embeddings endpoint
  if (cfg.provider === "mock") return new MockEmbedder(cfg.embedModel);
  if (!cfg.configured) return null;
  return new OpenAiCompatEmbedder(cfg.embedModel, cfg.provider === "local", cfg.baseURL, cfg.apiKey);
}

export const cosine = (a: number[], b: number[]): number => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] ** 2;
    nb += b[i] ** 2;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};
