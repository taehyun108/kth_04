import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { bigramScores } from "../helpers/similarity";
import { pageTexts } from "../helpers/truth";
import { fixture, hasFixture, SCANS } from "./fixtures";

const DATA_DIR = path.join(__dirname, "..", "..", ".e2e-data");
const manifest = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "fixtures", "papers.manifest.json"), "utf8")) as {
  papers: { id: string; lang: string; pages: number }[];
};

// Step 1 promises that reading a PDF never leaves this machine: fail any test that makes a non-local request.
const test = base.extend<{ external: string[] }>({
  external: [
    async ({ context }, use) => {
      const hits: string[] = [];
      await context.route(
        (url) => !["localhost", "127.0.0.1", ""].includes(url.hostname),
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

type Row = { page: number; source: string; script: string; chars: number; method: string; confidence: string };
type RunOptions = { ocr?: "auto" | "all" | "off"; ocrLang?: string; sensitive?: boolean };

async function openAndUpload(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }, opts: RunOptions = {}) {
  await page.goto("/");
  if (opts.ocr) await page.getByTestId("ocr-mode").selectOption(opts.ocr);
  if (opts.ocrLang) await page.getByTestId("ocr-lang").selectOption(opts.ocrLang);
  if (opts.sensitive) await page.getByTestId("sensitive").check();
  await page.getByTestId("file").setInputFiles(file);
}

async function run(page: Page, file: string, opts: RunOptions = {}, timeout = 60_000) {
  await openAndUpload(page, file, opts);
  await page.getByTestId("start").click();
  await page.locator('[data-testid="saved"], [data-testid="error"]').first().waitFor({ timeout });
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

test.describe("text-layer PDFs", () => {
  test("hello.pdf: reads the text layer, saves it, and lists it through the API", async ({ page, request }) => {
    const { rows, id, saved } = await run(page, fixture("hello.pdf"), { sensitive: true });
    expect(rows).toHaveLength(1);
    // 14 characters: below the OCR threshold, but its exact text layer must survive the OCR attempt.
    expect(rows[0]).toMatchObject({ page: 1, source: "text" });
    await expect(page.getByTestId("preview")).toContainText("Hello Paper 123");
    expect(saved.pages[0].text).toContain("Hello Paper 123");
    await expect(page.getByTestId("ocr-warning")).toHaveCount(0);

    const list = await (await request.get("/api/papers")).json();
    const meta = list.papers.find((p: { id: string }) => p.id === id);
    expect(meta).toMatchObject({ fileName: "hello.pdf", pageCount: 1, ocrPages: 0, sensitive: true });
  });

  test("rejects a file that is not a PDF", async ({ page }) => {
    await openAndUpload(page, { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await expect(page.getByTestId("error")).toContainText("PDF 파일만");
    await expect(page.getByTestId("start")).toBeDisabled();
  });

  for (const paper of manifest.papers) {
    test(`${paper.id} (${paper.lang}): all ${paper.pages} pages are read without OCR`, async ({ page }) => {
      test.skip(!hasFixture(`${paper.id}.pdf`), "run npm run fetch:papers");
      const { rows } = await run(page, fixture(`${paper.id}.pdf`), { ocr: "auto" }, 80_000);
      expect(rows).toHaveLength(paper.pages);
      const ocr = rows.filter((r) => r.source === "ocr").map((r) => r.page);
      test.info().annotations.push({ type: "ocr-pages", description: ocr.join(",") || "none" });
      expect(ocr, "pages that fell back to OCR").toEqual([]);
      const scripts = rows.reduce<Record<string, number>>((a, r) => ({ ...a, [r.script]: (a[r.script] ?? 0) + 1 }), {});
      test.info().annotations.push({ type: "scripts", description: JSON.stringify(scripts) });

      if (paper.lang === "ko") expect(scripts.ko ?? 0).toBeGreaterThanOrEqual(Math.floor(paper.pages * 0.75));
      if (paper.lang === "en") expect(scripts.en ?? 0).toBeGreaterThanOrEqual(Math.floor(paper.pages * 0.8));
    });
  }

  test("Chinese halves of the bilingual PDFs are read (needs pdf.js character maps)", async ({ page }) => {
    test.skip(!hasFixture("2611.27506.pdf"), "run npm run fetch:papers");
    const { rows } = await run(page, fixture("2611.27506.pdf"));
    const zh = rows.filter((r) => r.script === "zh").map((r) => r.page);
    test.info().annotations.push({ type: "zh-pages", description: zh.join(",") });
    // Pages 13-20 are Chinese. At most one boundary page may be classified differently.
    for (const n of [14, 15, 16, 17, 18, 19]) expect(zh).toContain(n);
    expect(rows.filter((r) => r.page <= 11 && r.script === "zh")).toEqual([]);
  });
});

test.describe("scanned PDFs (OCR)", () => {
  test.setTimeout(300_000);

  for (const scan of SCANS) {
    test(`${scan.out}: OCR with ${scan.lang} matches the original text layer`, async ({ page }) => {
      test.skip(!hasFixture(scan.out), "scan not generated");
      const { rows, saved } = await run(page, fixture(scan.out), { ocr: "auto", ocrLang: scan.lang }, 280_000);
      expect(rows).toHaveLength(scan.pages.length);
      for (const r of rows) {
        expect(r.source).toBe("ocr");
        expect(r.method).toContain(scan.lang);
      }
      await expect(page.getByTestId("ocr-warning")).toBeVisible();

      const truth = (await pageTexts(fixture(scan.source), [...scan.pages])).join("");
      const ocrText = saved.pages.map((p) => p.text).join("");
      const score = bigramScores(truth, ocrText);
      const conf = Math.round(saved.pages.reduce((s, p) => s + (p.ocrConfidence ?? 0), 0) / saved.pages.length);
      const note = `${scan.out}: ${JSON.stringify(score)} conf=${conf}% totalMs=${saved.totalMs}`;
      console.log("OCR-RESULT", note);
      test.info().annotations.push({ type: "ocr", description: note });
      expect(score.f1, note).toBeGreaterThan(scan.minF1);
    });
  }

  test("automatic language detection picks Korean after probing the first page", async ({ page }) => {
    test.skip(!hasFixture("scan-ko.pdf"), "scan not generated");
    const { rows, saved } = await run(page, fixture("scan-ko.pdf"), { ocr: "auto", ocrLang: "auto" }, 280_000);
    console.log("AUTO-RESULT", JSON.stringify(rows.map((r) => [r.page, r.method, r.script])), `totalMs=${saved.totalMs}`);
    expect(rows[0].method).toContain("kor+eng+chi_sim"); // probe set
    expect(rows[0].script).toBe("ko");
    expect(rows[1].method).toContain("OCR (kor+eng)");
    expect(rows[2].method).toContain("OCR (kor+eng)");
  });

  test("cancelling during OCR stops cleanly and saves nothing", async ({ page, request }) => {
    test.skip(!hasFixture("scan-ko.pdf"), "scan not generated");
    const before = (await (await request.get("/api/papers")).json()).papers.length;
    await openAndUpload(page, fixture("scan-ko.pdf"), { ocr: "auto", ocrLang: "kor+eng" });
    await page.getByTestId("start").click();
    await expect(page.getByTestId("progress")).toContainText("OCR", { timeout: 60_000 });
    await page.getByTestId("cancel").click();
    await expect(page.getByTestId("error")).toContainText("취소했습니다");
    await expect(page.getByTestId("start")).toBeEnabled();
    await expect(page.getByTestId("saved")).toHaveCount(0);
    const after = (await (await request.get("/api/papers")).json()).papers.length;
    expect(after).toBe(before);
  });
});
