import { z } from "zod";

export const SCRIPT_KINDS = ["ko", "zh", "en", "other", "none"] as const;
export type ScriptKind = (typeof SCRIPT_KINDS)[number];

/** A piece of text with its position on the page, in PDF points, origin at the top-left. */
export const textBoxSchema = z.object({
  str: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
});
export type TextBox = z.infer<typeof textBoxSchema>;

export const pageResultSchema = z.object({
  page: z.number().int().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
  /** "text" = read from the PDF text layer, "ocr" = recognised from the rendered page image. */
  source: z.enum(["text", "ocr"]),
  text: z.string(),
  charCount: z.number().int().min(0),
  script: z.enum(SCRIPT_KINDS),
  boxes: z.array(textBoxSchema).max(30000),
  ms: z.number().min(0),
  ocrLang: z.string().max(60).optional(),
  /** Tesseract's mean confidence, 0-100. Only for OCR pages. */
  ocrConfidence: z.number().min(0).max(100).optional(),
});
export type PageResult = z.infer<typeof pageResultSchema>;

export const extractionSchema = z
  .object({
    fileName: z.string().min(1).max(255),
    /** "Sensitive" switch from the upload form. Later steps never send such papers to external services. */
    sensitive: z.boolean(),
    pageCount: z.number().int().min(1).max(2000),
    pages: z.array(pageResultSchema).min(1).max(2000),
    totalMs: z.number().min(0),
  })
  .refine((e) => e.pages.length === e.pageCount && e.pages.every((p, i) => p.page === i + 1), {
    message: "pages must be numbered 1..pageCount in order",
  });
export type Extraction = z.infer<typeof extractionSchema>;
