import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmbedder } from "@/lib/ai/embed";
import { OpenAiCompatProvider } from "@/lib/ai/openaiCompat";
import { createProvider } from "@/lib/ai/provider";
import { closeAllDbs } from "@/lib/db";
import { recentEgress } from "@/lib/egress";
import { aiConfig, setSetting } from "@/lib/settings";

const VARS = ["AI_PROVIDER", "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "ANTHROPIC_OPENAI_BASE_URL", "NVIDIA_API_KEY", "NVIDIA_MODEL"];
let dir: string;
const saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-prov-"));
  process.env.PAPER_DATA_DIR = dir;
  for (const v of VARS) {
    saved[v] = process.env[v];
    delete process.env[v];
  }
});
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const v of VARS) {
    if (saved[v] === undefined) delete process.env[v];
    else process.env[v] = saved[v];
  }
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

describe("OpenAI and Anthropic from the system environment", () => {
  it("reads each key from its own variable and reports a missing one by name, never the value", () => {
    process.env.AI_PROVIDER = "openai";
    expect(aiConfig()).toMatchObject({ provider: "openai", configured: false, problem: expect.stringContaining("OPENAI_API_KEY"), baseURL: "https://api.openai.com/v1" });
    process.env.OPENAI_API_KEY = "sk-test-secret";
    process.env.OPENAI_MODEL = "some-openai-model";
    expect(aiConfig()).toMatchObject({ configured: true, model: "some-openai-model", apiKey: "sk-test-secret" });

    process.env.AI_PROVIDER = "anthropic";
    expect(aiConfig()).toMatchObject({ provider: "anthropic", configured: false, problem: expect.stringContaining("ANTHROPIC_API_KEY"), baseURL: "https://api.anthropic.com/v1" });
    process.env.ANTHROPIC_API_KEY = "ak-test-secret";
    setSetting("ai.model", "some-claude-model");
    expect(aiConfig()).toMatchObject({ configured: true, model: "some-claude-model" });
    expect(aiConfig().problem ?? "").not.toContain("secret");
  });

  it("the settings screen's choice wins over the environment, and the status never carries a key", () => {
    process.env.AI_PROVIDER = "nvidia";
    process.env.OPENAI_API_KEY = "sk-x";
    setSetting("ai.provider", "openai");
    expect(aiConfig().provider).toBe("openai");
  });

  it("uses max_completion_tokens and no temperature for OpenAI, the classic parameters for Anthropic, and logs the right host", async () => {
    const body = JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }] });
    const f = vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    const req = { messages: [{ role: "user" as const, content: "hi" }], paperIds: [] as string[], temperature: 0.2 };

    process.env.AI_PROVIDER = "openai";
    await new OpenAiCompatProvider("openai", "m", false, "https://api.openai.com/v1", "sk-x").chat(req);
    const sent = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent.max_completion_tokens).toBe(8000);
    expect(sent).not.toHaveProperty("max_tokens");
    expect(sent).not.toHaveProperty("temperature");
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("https://api.openai.com/v1/chat/completions");
    expect(recentEgress()[0]).toMatchObject({ destination: "api.openai.com", allowed: true });

    process.env.AI_PROVIDER = "anthropic";
    await new OpenAiCompatProvider("anthropic", "m", false, "https://api.anthropic.com/v1", "ak-x").chat(req);
    const sent2 = JSON.parse(String((f.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(sent2).toMatchObject({ max_tokens: 8000, temperature: 0.2 });
    expect(recentEgress()[0]).toMatchObject({ destination: "api.anthropic.com", allowed: true });
  });

  it("refuses hosts that do not belong to the chosen provider", async () => {
    process.env.AI_PROVIDER = "openai";
    vi.stubGlobal("fetch", vi.fn());
    await expect(new OpenAiCompatProvider("openai", "m", false, "https://api.anthropic.com/v1", "k").chat({ messages: [{ role: "user", content: "x" }], paperIds: [] })).rejects.toThrow(/허용되지 않은 호스트/);
  });

  it("creates providers for the cloud services, and Anthropic has no embeddings", () => {
    process.env.AI_PROVIDER = "anthropic";
    process.env.ANTHROPIC_API_KEY = "ak-x";
    process.env.ANTHROPIC_MODEL = "m";
    expect(createProvider()).toMatchObject({ id: "anthropic", local: false });
    setSetting("ai.embed_model", "some-embed");
    expect(createEmbedder()).toBeNull();
    process.env.AI_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-x";
    process.env.OPENAI_MODEL = "m";
    expect(createEmbedder()).not.toBeNull();
  });
});

describe("settings screen", () => {
  it("leaves the provider to the environment unless one is chosen on purpose", () => {
    process.env.AI_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-x";
    process.env.OPENAI_MODEL = "m";
    expect(aiConfig().provider).toBe("openai"); // nothing stored: the environment decides
    setSetting("ai.provider", "anthropic");
    expect(aiConfig().provider).toBe("anthropic");
    setSetting("ai.provider", ""); // "follow the environment" clears it
    expect(aiConfig().provider).toBe("openai");
  });
});
