import { expect } from "@playwright/test";
import { fixture, hasFixture } from "./fixtures";
import { run, test } from "./helpers";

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
});
