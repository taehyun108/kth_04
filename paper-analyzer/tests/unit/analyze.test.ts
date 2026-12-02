import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzePaper, AnalysisError, latestAnalysis } from "@/lib/ai/analyze";
import { MockProvider, resetMockCalls, setMockResponder } from "@/lib/ai/mock";
import { OpenAiCompatProvider } from "@/lib/ai/openaiCompat";
import { AiError } from "@/lib/ai/provider";
import { closeAllDbs, getDb } from "@/lib/db";
import { EgressBlockedError, recentEgress } from "@/lib/egress";
import type { Extraction } from "@/lib/pdf/schema";
import { getPaper, savePaper } from "@/lib/storage/papers";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const LINES = [
  "Function allocation in human robot collaboration improves comfort",
  "We recruited twenty four participants for the position force task",
  "Completion time was shorter when the robot controlled the force",
];
const page = (n: number, text: string, source: "text" | "ocr" = "text") => ({
  page: n, width: 612, height: 792, source, text, charCount: text.replace(/\s/g, "").length, script: "en" as const, boxes: [], ms: 1,
});
function extraction(sensitive = false): Extraction {
  return {
    fileName: "paper.pdf",
    sensitive,
    pageCount: 3,
    totalMs: 3,
    pages: [
      page(1, `${LINES[0]}\nJane Doe, Example University, jane@example.edu\nAbstract\n${LINES[0]} through shared control.\nAnother long line that carries real content for page one`),
      page(2, `${LINES[1]}\nA second long line that carries real content on page two of the paper`),
      page(3, `${LINES[2]}\nReferences\n[1] A. Author, A secret reference title nobody should see`),
    ],
  };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-analyze-"));
  process.env.PAPER_DATA_DIR = dir;
  delete process.env.AI_MOCK_SCENARIO;
  resetMockCalls();
  setMockResponder(null);
});
afterEach(async () => {
  setMockResponder(null);
  delete process.env.AI_MOCK_SCENARIO;
  vi.unstubAllGlobals();
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const mock = () => new MockProvider("mock-1");

describe("analyzePaper with the mock provider", () => {
  it("produces six verified sections, stores them and updates the paper record", async () => {
    const { id } = await savePaper(PDF, extraction());
    const { analysis, analysisId } = await analyzePaper(id, { provider: mock() });
    expect(analysis.report).toMatchObject({ provider: "mock", calls: 1, verifiedRatio: 1 });
    for (const k of ["abstract", "intro", "method", "measure", "result"] as const) {
      expect(analysis.sections[k].verification).toBe("verified");
      expect(analysis.sections[k].evidence[0].verified).toBe(true);
    }
    expect(analysis.sections.future).toMatchObject({ status: "not_stated", verification: "none", text_ko: "논문에 명시 없음" });
    expect(latestAnalysis(id)?.id).toBe(analysisId);
    const paper = getPaper(id)!;
    expect(paper.keywords).toEqual(["human-robot collaboration", "function allocation"]);
    expect(paper.language).toBe("en");
    expect(paper.title).toBeTruthy();
  });

  it("sends a cleaned text: no e-mail, no author line, no reference list", async () => {
    const { id } = await savePaper(PDF, extraction());
    let sent = "";
    setMockResponder((messages) => {
      sent = messages.map((m) => m.content).join("\n");
      return JSON.stringify({ meta: { title: "t", keywords_en: ["k"] }, sections: Object.fromEntries(["abstract", "intro", "method", "measure", "result", "future"].map((k) => [k, { status: "not_stated", text_ko: "논문에 명시 없음", evidence: [], figures: [] }])) });
    });
    const { analysis } = await analyzePaper(id, { provider: mock() });
    expect(sent).not.toMatch(/jane@example\.edu|Jane Doe|secret reference/);
    expect(sent).toContain("[Page 1]");
    expect(analysis.report.sanitize).toMatchObject({ emails: 1, authorBlockRemoved: true, referencesCut: true });
  });

  it("asks again once when the quotations cannot be found, and keeps the better answer", async () => {
    process.env.AI_MOCK_SCENARIO = "bad-quotes";
    const { id } = await savePaper(PDF, extraction());
    const { analysis } = await analyzePaper(id, { provider: mock() });
    expect(analysis.report.calls).toBe(2);
    expect(analysis.report.verifiedRatio).toBe(1);
    expect(analysis.report.notes[0]).toMatch(/인용문 0%/);
  });

  it("marks sections as unverified when the model keeps inventing quotations (never more than 3 calls)", async () => {
    process.env.AI_MOCK_SCENARIO = "always-bad-quotes";
    const { id } = await savePaper(PDF, extraction());
    const { analysis } = await analyzePaper(id, { provider: mock() });
    expect(analysis.report.calls).toBe(3);
    expect(analysis.report.verifiedRatio).toBe(0);
    expect(analysis.sections.result.verification).toBe("unverified");
  });

  it("recovers from a reply that is not JSON", async () => {
    process.env.AI_MOCK_SCENARIO = "bad-json";
    const { id } = await savePaper(PDF, extraction());
    const { analysis } = await analyzePaper(id, { provider: mock() });
    expect(analysis.report.calls).toBe(2);
    expect(analysis.report.notes[0]).toMatch(/형식 오류/);
  });

  it("gives up with a clear error after three unusable replies", async () => {
    setMockResponder(() => "nope");
    const { id } = await savePaper(PDF, extraction());
    await expect(analyzePaper(id, { provider: mock() })).rejects.toMatchObject({ code: "invalid-output" });
    expect(latestAnalysis(id)).toBeNull();
  });

  it("flags evidence that comes from OCR pages", async () => {
    const e = extraction();
    e.pages[0] = page(1, e.pages[0].text, "ocr");
    const { id } = await savePaper(PDF, e);
    const { analysis } = await analyzePaper(id, { provider: mock() });
    expect(analysis.sections.abstract.evidence[0].ocr).toBe(true);
    expect(analysis.report.ocrEvidence).toBeGreaterThan(0);
  });

  it("refuses a sensitive paper for an external provider, without calling it or touching the network", async () => {
    const { id } = await savePaper(PDF, extraction(true));
    const chat = vi.spyOn(MockProvider.prototype, "chat");
    await expect(analyzePaper(id, { provider: mock() })).rejects.toMatchObject({ code: "sensitive" });
    expect(chat).not.toHaveBeenCalled();
    chat.mockRestore();
  });

  it("lets a sensitive paper be analysed by a local provider, with the original text", async () => {
    const { id } = await savePaper(PDF, extraction(true));
    let sent = "";
    const local = {
      id: "local" as const,
      model: "llama-local",
      local: true,
      async chat(req: { messages: { content: string }[] }) {
        sent = req.messages.map((m) => m.content).join("\n");
        return { text: await new MockProvider("x").chat({ messages: req.messages as never, paperIds: [] }).then((r) => r.text) };
      },
    };
    const { analysis } = await analyzePaper(id, { provider: local });
    expect(sent).toContain("jane@example.edu"); // nothing leaves the machine, so nothing is removed
    expect(analysis.report.provider).toBe("local");
  });

  it("allows only one analysis per paper at a time", async () => {
    const { id } = await savePaper(PDF, extraction());
    const first = analyzePaper(id, { provider: mock() });
    await expect(analyzePaper(id, { provider: mock() })).rejects.toMatchObject({ code: "busy" });
    await first;
    await expect(analyzePaper(id, { provider: mock() })).resolves.toBeTruthy(); // the lock is released
  });

  it("rejects unknown papers and papers without text", async () => {
    await expect(analyzePaper("0".repeat(24), { provider: mock() })).rejects.toMatchObject({ code: "not-found" });
    const e = extraction();
    e.pages = e.pages.map((p) => ({ ...p, text: "", charCount: 0 }));
    const { id } = await savePaper(PDF, e);
    await expect(analyzePaper(id, { provider: mock() })).rejects.toMatchObject({ code: "no-text" });
    expect(AnalysisError).toBeDefined();
  });
});

describe("OpenAiCompatProvider", () => {
  const ok = () =>
    new Response(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "{\"hello\":1}" } }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const provider = () => new OpenAiCompatProvider("nvidia", "some/model", false, "https://integrate.api.nvidia.com/v1", "nvapi-test", async () => {});
  const req = { messages: [{ role: "user" as const, content: "hi" }], paperIds: [] as string[] };

  beforeEach(() => {
    process.env.AI_PROVIDER = "nvidia";
    process.env.NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
  });
  afterEach(() => {
    delete process.env.AI_PROVIDER;
    delete process.env.NVIDIA_BASE_URL;
  });

  it("sends the request to the configured endpoint through the egress log", async () => {
    const f = vi.fn(async () => ok());
    vi.stubGlobal("fetch", f);
    const r = await provider().chat(req);
    expect(r.text).toBe('{"hello":1}');
    expect(r.usage).toEqual({ promptTokens: 5, completionTokens: 3 });
    const url = String((f.mock.calls[0] as unknown[])[0]);
    expect(url).toBe("https://integrate.api.nvidia.com/v1/chat/completions");
    expect(recentEgress()[0]).toMatchObject({ destination: "integrate.api.nvidia.com", kind: "ai-chat", allowed: true });
  });

  it("retries rate limits and server errors with backoff, then succeeds", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal("fetch", f);
    expect((await provider().chat(req)).text).toBe('{"hello":1}');
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("does not retry a rejected key and explains what to check", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    await expect(provider().chat(req)).rejects.toMatchObject({ message: expect.stringContaining("API 키"), status: 401 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("gives up after the retries are used up", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 429 }));
    vi.stubGlobal("fetch", f);
    await expect(provider().chat(req)).rejects.toBeInstanceOf(AiError);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("never reaches the network for a sensitive paper and surfaces the guardrail error unchanged", async () => {
    const { id } = await savePaper(PDF, extraction(true));
    const f = vi.fn(async () => ok());
    vi.stubGlobal("fetch", f);
    await expect(provider().chat({ ...req, paperIds: [id] })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(f).not.toHaveBeenCalled();
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM egress_log WHERE allowed = 0").get()).toMatchObject({ n: 1 });
  });

  it("treats an empty answer as an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "" } }] }), { status: 200, headers: { "content-type": "application/json" } })));
    await expect(provider().chat(req)).rejects.toThrow(/빈 응답/);
  });
});
