import { z } from "zod";
import type { CheckedEvidence } from "@/lib/ai/schema";

/** One keyword's publication counts per year and its most cited works, as reported by OpenAlex. */
export type TrendKeyword = {
  keyword: string;
  perYear: { year: number; count: number }[];
  total: number;
  topWorks: { title: string; year: number | null; citedBy: number; url: string; venue: string | null }[];
};

export type TrendResult = {
  fromYear: number;
  toYear: number;
  keywords: TrendKeyword[];
  fetchedAt: string;
  source: "openalex";
  fromCache: boolean;
};

/** A past paper that relates to this one, found by shared keywords or category. */
export type RelatedPaper = {
  paperId: string;
  title: string;
  category: string | null;
  sharedKeywords: string[];
  relevant: boolean;
  score: number;
};

export const suggestionSchema = z.object({
  title: z.string().min(1).max(200),
  rationale: z.string().min(1).max(1500),
  basis: z.array(z.enum(["stated", "trend", "history"])).max(3).default([]),
});

/** What the model returns for parts 3 and 4. Numbers and links come from code, never from the model. */
export const futureModelSchema = z.object({
  suggestions: z.array(suggestionSchema).min(1).max(4),
  history: z.object({
    themes: z.array(z.string().min(1).max(200)).max(6).default([]),
    suggestion: z.string().min(1).max(2000),
  }),
});
export type FutureModelOutput = z.infer<typeof futureModelSchema>;

export type FutureReport = {
  generatedAt: string;
  analysisId: number | null;
  /** Part 1: what the paper itself says about limits and future work. */
  stated: { status: "found" | "not_stated"; text_ko: string; evidence: CheckedEvidence[] };
  /** Part 2: publication counts and key works from OpenAlex, or why they are missing. */
  trends: TrendResult | null;
  trendsError: string | null;
  /** Part 3: AI-proposed directions, built on parts 1 and 2. */
  suggestions: z.infer<typeof suggestionSchema>[];
  /** Part 4: connection to the user's earlier papers. */
  history: { related: RelatedPaper[]; themes: string[]; suggestion: string; usedPapers: number };
  provider: string;
  model: string;
  notes: string[];
};

export const FUTURE_PROMPT_VERSION = "future-1";
