import { expect } from "@playwright/test";
import { fixture, hasFixture } from "./fixtures";
import { run, test } from "./helpers";

test.describe("optional features (mock model)", () => {
  test.setTimeout(150_000);
  test.skip(!hasFixture("2505.04722.pdf"), "run npm run fetch:papers");

  test("figure description is off by default, works once a vision model is chosen, and is never offered for sensitive papers", async ({ page, request }) => {
    const { id } = await run(page, fixture("2505.04722.pdf"), {}, 120_000);
    await page.goto(`/papers/${id}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("tab-figures").click();
    await expect(page.getByTestId("figure-fig-01")).toBeVisible();
    await expect(page.getByTestId("describe-fig-01")).toHaveCount(0); // off by default

    // one URL per crop: the browser may keep it, because an edited crop gets a new URL
    const figs = (await (await request.get(`/api/papers/${id}/figures`)).json()).figures as { id: string; page: number; x: number; y: number; w: number; h: number }[];
    const f1 = figs.find((f) => f.id === "fig-01")!;
    const url = `/api/papers/${id}/figures/fig-01/image?v=${f1.page}_${f1.x}_${f1.y}_${f1.w}_${f1.h}`;
    await expect(page.getByTestId("figure-fig-01").locator("img")).toHaveAttribute("src", url);
    expect((await request.get(url)).headers()["cache-control"]).toContain("immutable");
    expect((await request.get(`/api/papers/${id}/figures/fig-01/image`)).headers()["cache-control"]).toBe("no-store");
    expect((await request.get(`/api/papers/${id}/figures/fig-01/image?v=1_2_3_4_5`)).headers()["cache-control"]).toBe("no-store");
    expect((await request.post(`/api/papers/${id}/figures/fig-01/describe`)).status()).toBe(409);

    try {
      await request.put("/api/settings", { data: { visionModel: "mock-vision" } });
      await page.reload();
      await page.waitForLoadState("networkidle");
      await page.getByTestId("tab-figures").click();
      await page.getByTestId("figure-fig-01").scrollIntoViewIfNeeded();
      await page.getByTestId("describe-fig-01").click();
      await expect(page.getByTestId("desc-fig-01")).toContainText("AI 해석");
      await expect(page.getByTestId("desc-fig-01")).toContainText("모의 그림 설명");
      await page.reload(); // stored
      await page.getByTestId("tab-figures").click();
      await expect(page.getByTestId("desc-fig-01")).toContainText("모의 그림 설명");

      await request.patch(`/api/papers/${id}`, { data: { sensitive: true } });
      expect((await request.post(`/api/papers/${id}/figures/fig-01/describe`)).status()).toBe(403);
      expect((await request.get(url)).headers()["cache-control"]).toBe("no-store"); // sensitive papers are never cached
      await page.reload();
      await page.getByTestId("tab-figures").click();
      await expect(page.getByTestId("describe-fig-01")).toHaveCount(0);
    } finally {
      await request.put("/api/settings", { data: { visionModel: "" } });
    }
  });
});
