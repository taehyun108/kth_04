import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeAllDbs, getDb } from "@/lib/db";
import { EgressBlockedError, egressFetch, recentEgress } from "@/lib/egress";

let dir: string;
const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

function addPaper(id: string, sensitive: boolean) {
  getDb()
    .prepare("INSERT INTO papers (id, sha256, file_name, size_bytes, page_count, sensitive, created_at, updated_at) VALUES (?, ?, 'p.pdf', 1, 1, ?, 'now', 'now')")
    .run(id, id, sensitive ? 1 : 0);
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-egress-"));
  process.env.PAPER_DATA_DIR = dir;
  process.env.AI_PROVIDER = "nvidia";
  process.env.NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  delete process.env.AI_PROVIDER;
  delete process.env.NVIDIA_BASE_URL;
  await rm(dir, { recursive: true, force: true });
});

const A = "a".repeat(24);
const B = "b".repeat(24);

describe("egressFetch", () => {
  it("lets a normal paper through to an allowed host and logs it", async () => {
    addPaper(A, false);
    const res = await egressFetch({ kind: "ai-chat", paperIds: [A] }, "https://integrate.api.nvidia.com/v1/chat/completions", { method: "POST", body: "hello" });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(recentEgress()[0]).toMatchObject({ destination: "integrate.api.nvidia.com", kind: "ai-chat", paperId: A, bytes: 5, allowed: true });
  });

  it("refuses to send a sensitive paper to an external host, before any network call", async () => {
    addPaper(A, true);
    await expect(egressFetch({ kind: "ai-chat", paperIds: [A] }, "https://integrate.api.nvidia.com/v1/chat/completions", { method: "POST", body: "secret" })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(recentEgress()[0]).toMatchObject({ allowed: false, reason: "sensitive paper", paperId: A });
  });

  it("blocks the whole request when any one of several papers is sensitive", async () => {
    addPaper(A, false);
    addPaper(B, true);
    await expect(egressFetch({ kind: "ai-chat", paperIds: [A, B] }, "https://integrate.api.nvidia.com/v1/chat/completions", { method: "POST", body: "x" })).rejects.toMatchObject({ code: "sensitive" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows a sensitive paper to reach a local model", async () => {
    addPaper(A, true);
    const res = await egressFetch({ kind: "ai-chat", paperIds: [A] }, "http://localhost:11434/v1/chat/completions", { method: "POST", body: "x" });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses hosts that are not on the allow-list", async () => {
    await expect(egressFetch({ kind: "trends" }, "https://example.com/data")).rejects.toMatchObject({ code: "host-not-allowed" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(recentEgress()[0]).toMatchObject({ allowed: false, destination: "example.com" });
  });

  it("allows the OpenAlex host for trend queries without any paper", async () => {
    await egressFetch({ kind: "trends" }, "https://api.openalex.org/works?search=x");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
