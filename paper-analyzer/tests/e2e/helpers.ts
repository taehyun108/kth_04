import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test as base, type Page } from "@playwright/test";

export const DATA_DIR = path.join(__dirname, "..", "..", ".e2e-data");
export const manifest = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "fixtures", "papers.manifest.json"), "utf8")) as {
  papers: { id: string; lang: string; pages: number }[];
};

// Step 1 promises that reading a PDF never leaves this machine: fail any test that makes a non-local request.
export const test = base.extend<{ external: string[] }>({
  external: [
    async ({ context }, use) => {
      const hits: string[] = [];
      await context.route(
        // Only real network requests count; the browser's own PDF viewer uses chrome:// and chrome-extension:// addresses.
        (url) => /^(https?|wss?):$/.test(url.protocol) && !["localhost", "127.0.0.1", ""].includes(url.hostname),
        (route) => {
          hits.push(route.request().url());
          void route.abort();
        },
      );
      await use(hits);
      expect(hits, "requests that left localhost").toEqual([]);
    },
    { auto: true },
  ],
});

export type Row = { page: number; source: string; script: string; chars: number; method: string; confidence: string };
export type RunOptions = { ocr?: "auto" | "all" | "off"; ocrLang?: string; sensitive?: boolean };

export async function openAndUpload(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }, opts: RunOptions = {}) {
  await page.goto("/");
  if (opts.ocr) await page.getByTestId("ocr-mode").selectOption(opts.ocr);
  if (opts.ocrLang) await page.getByTestId("ocr-lang").selectOption(opts.ocrLang);
  if (opts.sensitive) await page.getByTestId("sensitive").check();
  await page.getByTestId("file").setInputFiles(file);
}

export async function run(page: Page, file: string, opts: RunOptions = {}, timeout = 60_000) {
  await openAndUpload(page, file, opts);
  await page.getByTestId("start").click();
  // "figures-summary" appears once the figure step has finished too, so the server is idle when a test ends.
  await page.locator('[data-testid="figures-summary"], [data-testid="error"]').first().waitFor({ timeout });
  await expect(page.getByTestId("error")).toHaveCount(0);
  const rows: Row[] = await page.locator("tbody tr").evaluateAll((trs) =>
    (trs as HTMLTableRowElement[]).map((tr) => ({
      page: Number(tr.children[0].textContent),
      source: tr.dataset.source ?? "",
      script: tr.dataset.script ?? "",
      chars: Number(tr.dataset.chars),
      method: tr.children[1].textContent ?? "",
      confidence: tr.children[4].textContent ?? "",
    })),
  );
  const id = (await page.getByTestId("saved-id").textContent()) ?? "";
  const saved = JSON.parse(readFileSync(path.join(DATA_DIR, "papers", id, "pages.json"), "utf8")) as {
    pages: { page: number; text: string; source: string; ocrConfidence?: number; ocrLang?: string }[];
    totalMs: number;
  };
  return { rows, id, saved };
}

