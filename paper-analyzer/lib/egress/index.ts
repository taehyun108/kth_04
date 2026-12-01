import { getDb, nowIso } from "@/lib/db";
import { aiConfig } from "@/lib/settings";

/**
 * The only door out of the app. Every request to NVIDIA, OpenAlex or any other service goes through egressFetch,
 * which (1) refuses to send anything about a paper marked "sensitive" to a non-local host, (2) refuses hosts that
 * are not on the allow-list, and (3) writes what was sent, and where, to a local log the user can read.
 */
export type EgressKind = "ai-chat" | "ai-embed" | "ai-vision" | "trends";

export class EgressBlockedError extends Error {
  constructor(
    message: string,
    readonly code: "sensitive" | "host-not-allowed",
  ) {
    super(message);
  }
}

export type EgressContext = {
  kind: EgressKind;
  /** Every paper whose content (text, figures, summaries, keywords) is in this request. */
  paperIds?: string[];
};

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
export const isLocalHost = (host: string) => LOCAL.has(host) || host.endsWith(".localhost");

export function openAlexBase(): string {
  return process.env.OPENALEX_BASE_URL || "https://api.openalex.org";
}

function allowedHosts(): Set<string> {
  const hosts = new Set<string>([new URL(openAlexBase()).hostname]);
  const cfg = aiConfig();
  try {
    hosts.add(new URL(cfg.baseURL).hostname);
  } catch {
    /* a malformed URL simply adds nothing */
  }
  return hosts;
}

function bodyBytes(body: BodyInit | null | undefined): number {
  if (body == null) return 0;
  if (typeof body === "string") return Buffer.byteLength(body);
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (body instanceof Blob) return body.size;
  return 0;
}

function log(url: URL, ctx: EgressContext, bytes: number, allowed: boolean, reason: string | null) {
  const ids = ctx.paperIds ?? [];
  const note = [reason, ids.length > 1 ? `${ids.length} papers` : null].filter(Boolean).join("; ") || null;
  getDb()
    .prepare("INSERT INTO egress_log (at, destination, kind, paper_id, bytes, allowed, reason) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(nowIso(), url.host, ctx.kind, ids[0] ?? null, bytes, allowed ? 1 : 0, note);
}

export function sensitivePaperIds(ids: string[]): string[] {
  if (ids.length === 0) return [];
  const marks = ids.map(() => "?").join(",");
  return (getDb().prepare(`SELECT id FROM papers WHERE sensitive = 1 AND id IN (${marks})`).all(...ids) as { id: string }[]).map((r) => r.id);
}

export async function egressFetch(ctx: EgressContext, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const bytes = bodyBytes(init?.body);
  const local = isLocalHost(url.hostname);

  const blockedPapers = local ? [] : sensitivePaperIds(ctx.paperIds ?? []);
  if (blockedPapers.length > 0) {
    log(url, ctx, bytes, false, "sensitive paper");
    throw new EgressBlockedError("미발표·민감 자료로 표시된 논문은 외부 서비스로 보내지 않습니다.", "sensitive");
  }
  if (!local && !allowedHosts().has(url.hostname)) {
    log(url, ctx, bytes, false, "host not on allow-list");
    throw new EgressBlockedError(`허용되지 않은 호스트입니다: ${url.hostname}`, "host-not-allowed");
  }
  log(url, ctx, bytes, true, null);
  return fetch(url, init);
}

export type EgressLogRow = { id: number; at: string; destination: string; kind: string; paperId: string | null; bytes: number; allowed: boolean; reason: string | null };

export function recentEgress(limit = 100): EgressLogRow[] {
  const rows = getDb().prepare("SELECT * FROM egress_log ORDER BY id DESC LIMIT ?").all(limit) as {
    id: number; at: string; destination: string; kind: string; paper_id: string | null; bytes: number; allowed: number; reason: string | null;
  }[];
  return rows.map((r) => ({ id: r.id, at: r.at, destination: r.destination, kind: r.kind, paperId: r.paper_id, bytes: r.bytes, allowed: r.allowed === 1, reason: r.reason }));
}
