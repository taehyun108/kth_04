import JSZip from "jszip";
import { expect } from "@playwright/test";
import { fixture, hasFixture } from "./fixtures";
import { run, test } from "./helpers";

test.describe("AI analysis (mock model)", () => {
  test.setTimeout(150_000);

  test("analyses a paper, shows verified sections with their figures, and exports Markdown and Word", async ({ page, request }) => {
    test.skip(!hasFixture("2505.04722.pdf"), "run npm run fetch:papers");
    const { id } = await run(page, fixture("2505.04722.pdf"), {}, 120_000);
    await page.getByTestId("open-paper").click();
    await page.waitForLoadState("networkidle"); // the dev server compiles a new page on first visit; clicks before hydration are ignored
    await expect(page.getByTestId("analyze")).toBeEnabled();
    await page.getByTestId("analyze").click();
    await expect(page.getByTestId("analysis-meta")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("analysis-meta")).toContainText("mock-1");
    await expect(page.getByTestId("analysis-meta")).toContainText("전송 전 정리");

    for (const key of ["abstract", "intro", "method", "measure", "result"]) {
      await expect(page.getByTestId(`section-${key}`)).toHaveAttribute("data-verification", "verified");
    }
    await expect(page.getByTestId("section-future")).toHaveAttribute("data-verification", "none");
    await expect(page.getByTestId("section-future")).toContainText("논문에 명시 없음");

    // sections show the figures and tables they refer to
    await expect(page.getByTestId("figures-intro").locator("img")).toHaveCount(1); // Figure 1
    await expect(page.getByTestId("figures-method").locator("img")).toHaveCount(2); // Figure 2, Table 1
    await expect(page.getByTestId("figures-result").locator("img")).toHaveCount(1); // Figure 3
    for (const img of await page.getByTestId("figures-method").locator("img").all()) {
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 20)).toBe(true);
    }

    // what was sent is on record, and nothing else
    const log = (await (await request.get("/api/egress")).json()).rows as { destination: string; paperId: string; allowed: boolean; kind: string }[];
    expect(log.filter((r) => r.paperId === id)).toEqual([expect.objectContaining({ destination: "mock.invalid", kind: "ai-chat", allowed: true })]);

    // exports
    const md = await (await request.get(`/api/papers/${id}/export?format=md`)).text();
    expect(md).toContain("## 초록");
    expect((md.match(/!\[[^\]]+\]\(data:image\/png;base64,/g) ?? []).length).toBeGreaterThanOrEqual(4);
    const docxRes = await request.get(`/api/papers/${id}/export?format=docx`);
    expect(docxRes.headers()["content-disposition"]).toContain("filename*=UTF-8''");
    const zip = await JSZip.loadAsync(await docxRes.body());
    expect(await zip.file("word/document.xml")!.async("string")).toContain("실험방법");
    expect((await request.get(`/api/papers/${id}/export?format=pdf`)).status()).toBe(400);

    // analysing again keeps the history
    await page.getByTestId("analyze").click();
    await expect(page.getByTestId("analyze-busy")).toBeHidden({ timeout: 60_000 });
    const hist = (await (await request.get(`/api/papers/${id}/analysis`)).json()).history as unknown[];
    expect(hist).toHaveLength(2);
    // the record now carries the title and keywords the model found
    const paper = (await (await request.get(`/api/papers/${id}`)).json()).paper;
    expect(paper.keywords).toEqual(["human-robot collaboration", "function allocation"]);
    expect(paper.title).toBeTruthy();
  });

  test("a paper marked sensitive is never sent: the button is off and the server refuses", async ({ page, request }) => {
    const { id } = await run(page, fixture("hello.pdf"), { sensitive: true }, 60_000);
    await page.goto(`/papers/${id}`);
    await expect(page.getByTestId("sensitive-notice")).toBeVisible();
    await expect(page.getByTestId("analyze")).toBeDisabled();
    const res = await request.post(`/api/papers/${id}/analyze`);
    expect(res.status()).toBe(409);
    expect((await res.json()).code).toBe("sensitive");
    const log = (await (await request.get("/api/egress")).json()).rows as { paperId: string | null }[];
    expect(log.filter((r) => r.paperId === id)).toEqual([]); // not even an attempt reached the egress door
  });

  test("evidence from OCR pages is flagged", async ({ page }) => {
    test.skip(!hasFixture("scan-en.pdf"), "scan not generated");
    const { id } = await run(page, fixture("scan-en.pdf"), { ocr: "auto", ocrLang: "eng" }, 140_000);
    await page.goto(`/papers/${id}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("analyze").click();
    await expect(page.getByTestId("ocr-evidence-note")).toBeVisible({ timeout: 60_000 });
  });

  test("analysis of an unknown paper is a 404, not a crash", async ({ request }) => {
    expect((await request.post(`/api/papers/${"0".repeat(24)}/analyze`)).status()).toBe(404);
    expect((await request.post("/api/papers/not-an-id/analyze")).status()).toBe(404);
  });

  test("settings and status never expose the API key", async ({ request }) => {
    expect((await (await request.put("/api/settings", { data: { model: "vendor/some-model:1", trendYears: 5 } })).json())).toMatchObject({ model: "vendor/some-model:1", trendYears: 5 });
    expect((await request.put("/api/settings", { data: { model: "bad model name!" } })).status()).toBe(400);
    await request.put("/api/settings", { data: { model: "" } });
    const status = await (await request.get("/api/ai/status")).json();
    expect(status).toMatchObject({ provider: "mock", configured: true });
    expect(JSON.stringify(status)).not.toMatch(/apiKey|nvapi/);
  });
});
