import Database from "better-sqlite3";
import path from "node:path";
import { expect } from "@playwright/test";
import { fixture, hasFixture } from "./fixtures";
import { DATA_DIR, run, test } from "./helpers";

test.describe("three-pane workspace (mock model)", () => {
  test.setTimeout(150_000);
  test.skip(!hasFixture("2505.04722.pdf"), "run npm run fetch:papers");

  test("categories on the left, the paper in the middle, the summary on the right; quotations jump to the page", async ({ page, request }) => {
    for (const p of (await (await request.get("/api/papers")).json()).papers as { id: string }[]) await request.delete(`/api/papers/${p.id}`);
    const { id } = await run(page, fixture("2505.04722.pdf"), {}, 120_000);
    await page.setViewportSize({ width: 1400, height: 800 });
    await page.goto(`/papers/${id}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("analyze").click();
    await expect(page.getByTestId("analysis-meta")).toBeVisible({ timeout: 60_000 });

    // side by side, left to right, from the same top edge
    const side = await page.getByTestId("sidebar").boundingBox();
    const reader = await page.getByRole("region", { name: "논문 본문" }).boundingBox();
    const summary = await page.getByRole("complementary", { name: "요약" }).boundingBox();
    expect(side && reader && summary).toBeTruthy();
    expect(side!.x).toBeLessThan(reader!.x);
    expect(reader!.x).toBeLessThan(summary!.x);
    expect(Math.abs(side!.y - reader!.y)).toBeLessThan(2);
    expect(Math.abs(reader!.y - summary!.y)).toBeLessThan(2);
    expect(reader!.width).toBeGreaterThan(480); // the paper gets the room
    // each pane scrolls on its own: the page itself does not
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);

    // the text of every page is in the middle, and a quotation in the summary opens its page and marks it
    await expect(page.getByTestId("page-text-8")).toBeAttached();
    await page.getByTestId("section-abstract").locator("summary").click();
    await page.getByTestId("section-abstract").getByTestId("goto-page").first().click();
    await expect(page.getByTestId("quote-mark")).toBeVisible();
    await expect(page.getByTestId("page-text-1")).toBeInViewport();

    // the original PDF has its own tab, and going back keeps the text
    await page.getByTestId("tab-pdf").click();
    await expect(page.getByTestId("reader-pdf")).toBeVisible();
    await page.getByTestId("tab-text").click();
    await expect(page.getByTestId("page-text-1")).toBeVisible();

    // jumping while another tab is open switches to the text
    await page.getByTestId("tab-figures").click();
    await page.getByTestId("section-result").locator("summary").click();
    await page.getByTestId("section-result").getByTestId("goto-page").first().click();
    await expect(page.getByTestId("reader-text")).toBeVisible();
  });

  test("a narrow window stacks the panes in one column", async ({ page, request }) => {
    const id = ((await (await request.get("/api/papers")).json()).papers as { id: string }[])[0].id;
    await page.setViewportSize({ width: 760, height: 900 });
    await page.goto(`/papers/${id}`);
    await page.waitForLoadState("networkidle");
    const side = await page.getByTestId("sidebar").boundingBox();
    const reader = await page.getByRole("region", { name: "논문 본문" }).boundingBox();
    const summary = await page.getByRole("complementary", { name: "요약" }).boundingBox();
    expect(side!.y).toBeLessThan(reader!.y);
    expect(reader!.y).toBeLessThan(summary!.y);
    expect(Math.abs(reader!.x - summary!.x)).toBeLessThan(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true); // no sideways scroll
  });

  test("the text is revalidated instead of downloaded again, and a long paper list is shown in pieces", async ({ page, request }) => {
    const id = ((await (await request.get("/api/papers")).json()).papers as { id: string }[])[0].id;
    const url = `/api/papers/${id}/pages?view=text`;
    const first = await request.get(url);
    const etag = first.headers()["etag"];
    expect(etag).toBeTruthy();
    expect(first.headers()["cache-control"]).toContain("no-cache");
    const again = await request.get(url, { headers: { "If-None-Match": etag } });
    expect(again.status()).toBe(304);
    expect((await again.body()).length).toBe(0);
    expect((await request.get(url, { headers: { "If-None-Match": '"other"' } })).status()).toBe(200);

    // 70 more papers (database rows only), so the list is longer than one piece
    const db = new Database(path.join(DATA_DIR, "app.db"));
    try {
      const ins = db.prepare("INSERT INTO papers (id, sha256, file_name, size_bytes, page_count, title, keywords, created_at, updated_at) VALUES (?, ?, ?, 1, 3, ?, '[]', 'x', ?)");
      for (let i = 0; i < 70; i++) {
        const hex = (0xabc000 + i).toString(16).padStart(24, "0");
        ins.run(hex, hex, `bulk${i}.pdf`, `Bulk paper ${i}`, `2020-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`);
      }
      await page.setViewportSize({ width: 1400, height: 800 });
      await page.goto("/papers");
      await page.waitForLoadState("networkidle");
      await page.getByTestId("cat-all").click();
      await expect(page.getByTestId("sb-count")).toHaveText("71");
      await expect(page.getByTestId("sb-papers").locator("li a")).toHaveCount(60);
      await page.getByTestId("sb-more").click();
      await expect(page.getByTestId("sb-papers").locator("li a")).toHaveCount(71);
      await expect(page.getByTestId("sb-more")).toHaveCount(0);
      // a search shows its results from the start again
      await page.getByTestId("sb-q").fill("Bulk paper 6");
      await expect(page.getByTestId("sb-count")).toHaveText("11"); // 6, 60..69
    } finally {
      db.prepare("DELETE FROM papers WHERE file_name LIKE 'bulk%'").run();
      db.close();
    }
  });
});
