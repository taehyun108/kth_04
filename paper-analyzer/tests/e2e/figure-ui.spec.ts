import { expect } from "@playwright/test";
import { fixture, hasFixture } from "./fixtures";
import { run, test } from "./helpers";

test.describe("figure gallery and editor", () => {
  test.setTimeout(150_000);
  test.skip(!hasFixture("2505.04722.pdf"), "run npm run fetch:papers");

  test("shows, edits, adds, deletes and re-detects figures without losing manual work", async ({ page, request }) => {
    const { id } = await run(page, fixture("2505.04722.pdf"), {}, 120_000);
    await page.getByTestId("open-paper").click();
    await expect(page).toHaveURL(new RegExp(`/papers/${id}$`));
    await page.waitForLoadState("networkidle");
    await page.getByTestId("tab-figures").click();
    await expect(page.getByTestId("figure-count")).toHaveText("(8개)");
    const cards = page.locator('[data-testid^="figure-fig-"], [data-testid^="figure-tab-"]');
    await expect(cards).toHaveCount(8);
    await page.getByTestId("figure-fig-02").scrollIntoViewIfNeeded(); // images are lazy: they have no size until they come near the viewport
    await expect(page.getByTestId("figure-fig-02").locator("img")).toBeVisible();
    // every image really loaded
    for (const img of await page.locator('[data-testid^="figure-"] img').all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 20)).toBe(true);
    }

    // --- adjust a region by dragging on the page view
    await page.getByTestId("edit-fig-02").click();
    await expect(page.getByTestId("figure-editor")).toBeVisible();
    const overlay = page.getByTestId("editor-overlay");
    await expect(overlay).toBeVisible();
    const box = (await overlay.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.08);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.3, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId("editor-rect")).toBeVisible();
    await page.getByTestId("editor-save").click();
    await expect(page.getByTestId("figure-editor")).toBeHidden();
    await expect(page.getByTestId("figure-fig-02")).toHaveAttribute("data-source", "manual");
    const edited = (await (await request.get(`/api/papers/${id}/figures`)).json()).figures.find((f: { id: string }) => f.id === "fig-02");
    expect(edited.source).toBe("manual");
    expect(edited.w).toBeGreaterThan(100);
    expect(edited.w).toBeLessThan(400); // the dragged box (about half the page width), not the original full-width region

    // --- add a figure by hand
    await page.getByTestId("add-figure").click();
    await page.getByTestId("editor-page").selectOption("3");
    await page.getByTestId("editor-number").fill("9");
    const o2 = (await page.getByTestId("editor-overlay").boundingBox())!;
    await page.mouse.move(o2.x + o2.width * 0.2, o2.y + o2.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(o2.x + o2.width * 0.7, o2.y + o2.height * 0.4, { steps: 5 });
    await page.mouse.up();
    await page.getByTestId("editor-save").click();
    await expect(page.getByTestId("figure-editor")).toBeHidden();
    await expect(page.getByTestId("figure-count")).toHaveText("(9개)");
    await expect(page.getByTestId("figure-man-1")).toHaveAttribute("data-page", "3");

    // --- delete one automatic figure
    page.once("dialog", (d) => void d.accept());
    await page.getByTestId("delete-fig-06").click();
    await expect(page.getByTestId("figure-count")).toHaveText("(8개)");
    await expect(page.getByTestId("figure-fig-06")).toHaveCount(0);

    // --- find again: automatic ones come back, manual ones stay as they were
    await page.getByTestId("redetect").click();
    await expect(page.getByTestId("figure-busy")).toBeHidden({ timeout: 90_000 });
    await expect(page.getByTestId("figure-fig-06")).toHaveCount(1);
    await expect(page.getByTestId("figure-fig-02")).toHaveAttribute("data-source", "manual");
    await expect(page.getByTestId("figure-man-1")).toHaveCount(1);
    const after = (await (await request.get(`/api/papers/${id}/figures`)).json()).figures.find((f: { id: string }) => f.id === "fig-02");
    expect(after.w).toBeCloseTo(edited.w, 0);
    // The same PDF is uploaded by other specs and would inherit these manual edits; remove the paper.
    await request.delete(`/api/papers/${id}`);
  });

  test("the paper page shows the saved text and rejects unknown ids", async ({ page, request }) => {
    const { id } = await run(page, fixture("hello.pdf"), {}, 60_000);
    await page.goto(`/papers/${id}`);
    await expect(page.getByTestId("paper-title")).toContainText("hello.pdf");
    // the page text is not part of the page itself; it is fetched when the screen opens
    expect(await (await request.get(`/papers/${id}`)).text()).not.toContain("Hello");
    await expect(page.getByTestId("page-text-1")).toContainText("Hello");
    await page.getByTestId("tab-figures").click();
    await expect(page.getByTestId("no-figures")).toBeVisible();
    await page.getByTestId("tab-pdf").click();
    await expect(page.getByTestId("reader-pdf")).toHaveAttribute("src", `/api/papers/${id}/pdf`);
    expect((await request.get("/papers/ffffffffffffffffffffffff")).status()).toBe(404);
    expect((await request.get("/api/papers/not-an-id/pdf")).status()).toBe(404);
    expect((await request.get(`/api/papers/${id}/figures/..%2F..%2Fx/image`)).status()).toBe(404);
  });
});
