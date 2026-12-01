/**
 * Section names and labels. Kept apart from schema.ts (which uses zod) so client components can import them
 * without pulling the validator into the browser bundle.
 */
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

export type Verification = "verified" | "partial" | "unverified" | "none";
