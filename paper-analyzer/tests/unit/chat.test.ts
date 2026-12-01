import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askPaper, ChatError } from "@/lib/ai/chat";
import { MockProvider, resetMockCalls, setMockResponder } from "@/lib/ai/mock";
import { closeAllDbs, getDb } from "@/lib/db";
import { EgressBlockedError } from "@/lib/egress";
import type { Extraction } from "@/lib/pdf/schema";
import { savePaper } from "@/lib/storage/papers";

const LINE = "The study recruited forty participants from three universities in 2024";
const extraction: Extraction = {
  fileName: "a.pdf", sensitive: false, pageCount: 2, totalMs: 1,
  pages: [
    { page: 1, width: 612, height: 792, source: "text", text: `Title of the paper\nauthor@example.com\n${LINE}`, charCount: 80, script: "en", boxes: [], ms: 1 },
    { page: 2, width: 612, height: 792, source: "text", text: "Second page with results that are reported in detail here", charCount: 60, script: "en", boxes: [], ms: 1 },
  ],
};

let dir: string;
let id: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-chat-"));
  process.env.PAPER_DATA_DIR = dir;
  process.env.AI_PROVIDER = "mock";
  resetMockCalls();
  setMockResponder(null);
  id = (await savePaper(Buffer.from("%PDF-1.4\n%%EOF\n"), extraction)).id;
});
afterEach(async () => {
  setMockResponder(null);
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  delete process.env.AI_PROVIDER;
  await rm(dir, { recursive: true, force: true });
});

describe("askPaper", () => {
  it("answers with quotations that are checked against the paper", async () => {
    const a = await askPaper(id, "표본 수는?", [], { provider: new MockProvider("m") });
    expect(a.verification).toBe("verified");
    expect(a.evidence[0]).toMatchObject({ page: 1, verified: true });
    expect(a.answer).toContain("모의 답변");
  });

  it("flags quotations that are not in the paper, and says so when the paper does not say", async () => {
    setMockResponder(() => JSON.stringify({ answer_ko: "x", evidence: [{ page: 1, quote: "This sentence is not in the paper at all, honestly." }] }));
    expect((await askPaper(id, "q", [], { provider: new MockProvider("m") })).verification).toBe("unverified");
    setMockResponder(null);
    const none = await askPaper(id, "없는내용 질문", [], { provider: new MockProvider("m") });
    expect(none).toMatchObject({ answer: "논문에 명시 없음", verification: "none", evidence: [] });
  });

  it("corrects the page number when the quotation is on another page", async () => {
    setMockResponder(() => JSON.stringify({ answer_ko: "x", evidence: [{ page: 2, quote: LINE }] }));
    const a = await askPaper(id, "q", [], { provider: new MockProvider("m") });
    expect(a.evidence[0]).toMatchObject({ page: 1, verified: true });
  });

  it("sends the cleaned paper (no e-mail) and only the recent turns, and asks again once for bad JSON", async () => {
    const seen: string[][] = [];
    let n = 0;
    setMockResponder((m) => {
      seen.push(m.map((x) => x.content));
      return ++n === 1 ? "not json" : JSON.stringify({ answer_ko: "ok", evidence: [] });
    });
    const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), content: `turn ${i}` }));
    const a = await askPaper(id, "latest question", history, { provider: new MockProvider("m") });
    expect(a.answer).toBe("ok");
    expect(n).toBe(2);
    const first = seen[0].join("\n");
    expect(first).not.toContain("author@example.com");
    expect(first).toContain("latest question");
    expect(first).toContain("turn 19");
    expect(first).not.toContain("turn 7\n"); // older turns are left out
    setMockResponder(() => "never json");
    await expect(askPaper(id, "q", [], { provider: new MockProvider("m") })).rejects.toMatchObject({ code: "invalid-output" });
  });

  it("refuses a sensitive paper before anything is sent, and rejects empty or oversized questions", async () => {
    getDb().prepare("UPDATE papers SET sensitive = 1 WHERE id = ?").run(id);
    await expect(askPaper(id, "q", [], { provider: new MockProvider("m") })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM egress_log").get()).toEqual({ n: 0 });
    await expect(askPaper(id, "   ", [])).rejects.toMatchObject({ code: "bad-request" });
    await expect(askPaper(id, "x".repeat(1001), [])).rejects.toBeInstanceOf(ChatError);
    await expect(askPaper("0".repeat(24), "q", [], { provider: new MockProvider("m") })).rejects.toMatchObject({ code: "not-found" });
  });
});
