import { expect } from "@playwright/test";
import { run, test } from "./helpers";
import { fixture } from "./fixtures";

const FAKE = "http://localhost:3101";

test.describe("future research panel (mock model, fake OpenAlex)", () => {
  test.setTimeout(150_000);

  test("builds four labelled parts, sends only keywords to OpenAlex, and keeps sensitive papers out", async ({ page, request }) => {
    await request.get(`${FAKE}/__reset`);
    const { id } = await run(page, fixture("hello.pdf"), {}, 60_000);
    await page.getByTestId("open-paper").click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("analyze")).toBeEnabled();
    await page.getByTestId("analyze").click();
    await expect(page.getByTestId("analysis-meta")).toBeVisible({ timeout: 60_000 });

    await expect(page.getByTestId("make-future")).toBeEnabled({ timeout: 30_000 }); // the page refreshes (and the panel is rebuilt) once the analysis is saved
    await page.getByTestId("future-keywords").fill("soft robots, tactile sensing");
    await page.getByTestId("make-future").click();
    await expect(page.getByTestId("future-report")).toBeVisible({ timeout: 60_000 });
    for (const n of [1, 2, 3, 4]) await expect(page.getByTestId(`future-part-${n}`)).toBeVisible();
    await expect(page.getByTestId("trend-soft robots")).toBeVisible();
    await expect(page.getByTestId("trend-tactile sensing")).toBeVisible();

    // only the typed keywords reached OpenAlex, never paper text
    const log = (await (await request.get(`${FAKE}/__log`)).json()).requests as { search: string }[];
    expect(new Set(log.map((r) => r.search))).toEqual(new Set(['"soft robots"', '"tactile sensing"']));

    // it is stored, and a reload shows it again
    const saved = await (await request.get(`/api/papers/${id}/future`)).json();
    expect(saved.latest.report.suggestions.length).toBeGreaterThan(0);
    await page.reload();
    await expect(page.getByTestId("future-report")).toBeVisible();

    // a sensitive paper is refused by the server
    await request.patch(`/api/papers/${id}`, { data: { sensitive: true } });
    const refused = await request.post(`/api/papers/${id}/future`, { data: { keywords: ["x y"] } });
    expect(refused.ok()).toBe(false);
  });
});
