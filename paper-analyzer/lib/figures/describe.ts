import { createHash } from "node:crypto";
import { EgressBlockedError } from "@/lib/egress";
import { createProvider, type AiProvider } from "@/lib/ai/provider";
import { getDb, nowIso } from "@/lib/db";
import { aiConfig } from "@/lib/settings";
import { listFigures, readFigureImage } from "@/lib/storage/figures";
import { getPaper } from "@/lib/storage/papers";

export class DescribeError extends Error {
  constructor(
    message: string,
    readonly code: "not-found" | "off" | "invalid-output" = "invalid-output",
  ) {
    super(message);
  }
}

export type FigureDescription = { figureId: string; text: string; model: string; createdAt: string; stale: boolean };

const SYSTEM = `당신은 논문의 그림·표를 읽어 주는 보조원입니다. 주어진 이미지와 캡션만 근거로 한국어로 설명합니다.
규칙
1. 이미지에서 실제로 읽히는 것만 적습니다: 종류(그래프, 구조도, 표 등), 축 이름과 단위, 범례, 눈에 띄는 경향.
2. 숫자는 이미지에서 또렷이 읽히는 것만 인용합니다. 읽기 어려우면 "읽기 어려움"이라고 씁니다. 추측해서 채우지 않습니다.
3. 논문의 주장이나 해석은 덧붙이지 않습니다.
4. 5문장 이내, 설명만 출력합니다.`;

const sha = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

export function visionEnabled(): boolean {
  return aiConfig().visionModel !== "";
}

export function listDescriptions(paperId: string): FigureDescription[] {
  const rows = getDb().prepare("SELECT figure_id, image_sha256, text_ko, model, created_at FROM figure_descriptions WHERE paper_id = ?").all(paperId) as {
    figure_id: string; image_sha256: string; text_ko: string; model: string; created_at: string;
  }[];
  return rows.map((r) => ({ figureId: r.figure_id, text: r.text_ko, model: r.model, createdAt: r.created_at, stale: false }));
}

/** Descriptions whose picture has changed since they were made are marked stale instead of being shown as current. */
export async function describedFigures(paperId: string): Promise<FigureDescription[]> {
  const rows = getDb().prepare("SELECT figure_id, image_sha256 FROM figure_descriptions WHERE paper_id = ?").all(paperId) as { figure_id: string; image_sha256: string }[];
  const hashes = new Map(rows.map((r) => [r.figure_id, r.image_sha256]));
  const out = listDescriptions(paperId);
  for (const d of out) {
    const img = await readFigureImage(paperId, d.figureId);
    d.stale = !img || sha(img) !== hashes.get(d.figureId);
  }
  return out;
}

export async function describeFigure(paperId: string, figureId: string, opts: { provider?: AiProvider } = {}): Promise<FigureDescription> {
  const paper = getPaper(paperId);
  const fig = listFigures(paperId).find((f) => f.id === figureId);
  if (!paper || !fig) throw new DescribeError("그림을 찾지 못했습니다.", "not-found");
  const cfg = aiConfig();
  if (!cfg.visionModel) throw new DescribeError("그림 해석이 꺼져 있습니다. 설정에서 그림 해석용 모델을 고르면 켜집니다.", "off");
  const provider = opts.provider ?? createProvider(cfg);
  if (paper.sensitive && !provider.local) throw new EgressBlockedError("미발표·민감 자료로 표시된 논문의 그림은 외부 AI로 보내지 않습니다.", "sensitive");
  const img = await readFigureImage(paperId, figureId);
  if (!img) throw new DescribeError("그림 이미지를 찾지 못했습니다.", "not-found");

  const reply = await provider.chat({
    model: cfg.visionModel,
    paperIds: [paperId],
    temperature: 0.1,
    maxTokens: 600,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `${fig.label} 캡션: ${fig.caption || "(없음)"}`, images: [`data:image/png;base64,${img.toString("base64")}`] },
    ],
  });
  const text = reply.text.trim();
  if (!text) throw new DescribeError("모델이 설명을 만들지 못했습니다.");
  const createdAt = nowIso();
  getDb()
    .prepare(
      "INSERT INTO figure_descriptions (paper_id, figure_id, image_sha256, text_ko, model, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(paper_id, figure_id) DO UPDATE SET image_sha256 = excluded.image_sha256, text_ko = excluded.text_ko, model = excluded.model, created_at = excluded.created_at",
    )
    .run(paperId, figureId, sha(img), text.slice(0, 2000), cfg.visionModel, createdAt);
  return { figureId, text: text.slice(0, 2000), model: cfg.visionModel, createdAt, stale: false };
}
