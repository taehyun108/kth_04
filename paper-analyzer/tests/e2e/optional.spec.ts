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
    await expect(page.getByTestId("figure-fig-01")).toBeVisible();
    await expect(page.getByTestId("describe-fig-01")).toHaveCount(0); // off by default
    expect((await request.post(`/api/papers/${id}/figures/fig-01/describe`)).status()).toBe(409);

    try {
      await request.put("/api/settings", { data: { visionModel: "mock-vision" } });
      await page.reload();
      await page.waitForLoadState("networkidle");
      await page.getByTestId("figure-fig-01").scrollIntoViewIfNeeded();
      await page.getByTestId("describe-fig-01").click();
      await expect(page.getByTestId("desc-fig-01")).toContainText("AI 해석");
      await expect(page.getByTestId("desc-fig-01")).toContainText("모의 그림 설명");
      await page.reload(); // stored
      await expect(page.getByTestId("desc-fig-01")).toContainText("모의 그림 설명");

      await request.patch(`/api/papers/${id}`, { data: { sensitive: true } });
      expect((await request.post(`/api/papers/${id}/figures/fig-01/describe`)).status()).toBe(403);
      await page.reload();
      await expect(page.getByTestId("describe-fig-01")).toHaveCount(0);
    } finally {
      await request.put("/api/settings", { data: { visionModel: "" } });
    }
  });
});
