import { z } from "zod";

export const SECTION_KEYS = ["abstract", "intro", "method", "measure", "result", "future"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const SECTION_LABEL: Record<SectionKey, string> = {
  abstract: "초록",
  intro: "서론",
  method: "실험방법",
  measure: "측정방법",
  result: "결과",
  future: "향후 연구",
};

const evidenceSchema = z.object({
  page: z.number().int().min(1).max(5000),
  quote: z.string().min(1).max(600),
});

const sectionSchema = z.object({
  status: z.enum(["found", "not_stated"]),
  text_ko: z.string().min(1).max(8000),
  evidence: z.array(evidenceSchema).max(8).default([]),
  figures: z.array(z.string().max(30)).max(12).default([]),
});

/** What the model must return. */
export const modelOutputSchema = z.object({
  meta: z.object({
    title: z.string().min(1).max(500),
    year: z.number().int().min(1900).max(2100).nullable().default(null),
    language: z.string().max(12).default("other"),
    keywords_en: z.array(z.string().min(1).max(60)).min(1).max(8),
    category: z
      .object({ choice: z.string().max(60).nullable().default(null), proposal: z.string().max(60).nullable().default(null) })
      .default({ choice: null, proposal: null }),
  }),
  sections: z.object({
    abstract: sectionSchema,
    intro: sectionSchema,
    method: sectionSchema,
    measure: sectionSchema,
    result: sectionSchema,
    future: sectionSchema,
  }),
});
export type ModelOutput = z.infer<typeof modelOutputSchema>;

export type Verification = "verified" | "partial" | "unverified" | "none";

export type CheckedEvidence = { page: number; quote: string; verified: boolean; corrected: boolean; ocr: boolean };
export type CheckedSection = {
  status: "found" | "not_stated";
  text_ko: string;
  figures: string[];
  evidence: CheckedEvidence[];
  verification: Verification;
};

/** What is stored and shown: the model's output plus the result of checking its quotations against the paper. */
export const storedAnalysisSchema = z.object({
  meta: modelOutputSchema.shape.meta,
  sections: z.record(z.string(), z.any()),
  report: z.record(z.string(), z.any()),
});
export type StoredAnalysis = {
  meta: ModelOutput["meta"];
  sections: Record<SectionKey, CheckedSection>;
  report: {
    provider: string;
    model: string;
    promptVersion: string;
    calls: number;
    verifiedRatio: number;
    ocrEvidence: number;
    truncatedPages: number[];
    sanitize: import("./sanitize").SanitizeReport;
    notes: string[];
  };
};
