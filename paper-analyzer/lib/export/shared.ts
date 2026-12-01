import { readFile } from "node:fs/promises";
import { SECTION_KEYS, SECTION_LABEL, type CheckedSection, type SectionKey, type StoredAnalysis } from "@/lib/ai/schema";
import { resolveAll } from "@/lib/figures/resolve";
import { readFigureImage, type FigureRecord } from "@/lib/storage/figures";
import type { PaperMeta } from "@/lib/storage/papers";

export type ExportFigure = FigureRecord & { png: Buffer | null };
export type ExportInput = {
  paper: PaperMeta;
  analysis: StoredAnalysis | null;
  createdAt: string | null;
  figures: ExportFigure[];
  /** Step 6: the four-part "future research" report, when one exists. */
  future?: import("@/lib/trends/future").FutureReport | null;
};

export const VERIFY_LABEL: Record<CheckedSection["verification"], string> = {
  verified: "근거 확인됨",
  partial: "일부만 확인됨",
  unverified: "근거 확인 안 됨",
  none: "논문에 명시 없음",
};

export async function loadFigureImages(figs: FigureRecord[]): Promise<ExportFigure[]> {
  return Promise.all(figs.map(async (f) => ({ ...f, png: await readFigureImage(f.paperId, f.id) })));
}

export function sectionFigures(section: CheckedSection, figures: ExportFigure[]): ExportFigure[] {
  return resolveAll(section.figures, figures);
}

export const sectionList = (a: StoredAnalysis) => SECTION_KEYS.map((k) => ({ key: k as SectionKey, label: SECTION_LABEL[k], section: a.sections[k] }));

export function pngSize(buf: Buffer): { width: number; height: number } {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export const safeFileName = (name: string) => name.replace(/\.pdf$/i, "").replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 80) || "paper";

export async function readFileOrNull(p: string): Promise<Buffer | null> {
  try {
    return await readFile(p);
  } catch {
    return null;
  }
}
