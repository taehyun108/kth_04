import { expect } from "@playwright/test";
import { fixture, hasFixture } from "./fixtures";
import { run, test } from "./helpers";

test.describe("records, categories, notes and settings", () => {
  test.setTimeout(150_000);

  test("organises papers: category, relevance, memo, search, filters, grouping and deletion", async ({ page, request }) => {
    // earlier specs leave their papers behind; this one counts records, so start from an empty list
    for (const p of (await (await request.get("/api/papers")).json()).papers as { id: string }[]) await request.delete(`/api/papers/${p.id}`);
    // two papers: a real one and the tiny fixture
    const small = await run(page, fixture("hello.pdf"), {}, 60_000);
    test.skip(!hasFixture("2505.04722.pdf"), "run npm run fetch:papers");
    const big = await run(page, fixture("2505.04722.pdf"), {}, 120_000);

    // categories are created in the settings screen
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("new-category").fill("협동 로봇");
    await page.getByTestId("add-category").click();
    await expect(page.getByTestId("category-list")).toContainText("협동 로봇");
    await page.getByTestId("new-category").fill("신호 처리");
    await page.getByTestId("add-category").click();
    await expect(page.getByTestId("category-list")).toContainText("신호 처리");

    // organise the big paper from its page
    await page.goto(`/papers/${big.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("category-select").selectOption({ label: "협동 로봇" });
    // the confirmation message is transient (the page refreshes), so check what was stored
    await expect.poll(async () => (await (await request.get(`/api/papers/${big.id}`)).json()).paper.categoryId).not.toBeNull();
    await page.getByTestId("relevant").check();
    await page.getByTestId("memo").fill("향후 연구에 꼭 참고");
    await page.getByTestId("memo").blur();
    await expect.poll(async () => (await (await request.get(`/api/papers/${big.id}`)).json()).note).toEqual({ relevant: true, memo: "향후 연구에 꼭 참고" });
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("relevant")).toBeChecked();
    await expect(page.getByTestId("memo")).toHaveValue("향후 연구에 꼭 참고");

    // the list is grouped by category and searchable
    await page.goto("/papers");
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("records-count")).toHaveText("2편");
    await expect(page.getByTestId("group-협동 로봇")).toContainText("2505.04722.pdf");
    await expect(page.getByTestId("group-미분류")).toContainText("hello.pdf");
    await page.getByTestId("records-q").fill("꼭 참고");
    await expect(page.getByTestId("records-count")).toHaveText("1편");
    await page.getByTestId("records-q").fill("zzz-no-match");
    await expect(page.getByTestId("records-empty")).toBeVisible();
    await page.getByTestId("records-q").fill("");
    await page.getByTestId("records-relevant").check();
    await expect(page.getByTestId("records-count")).toHaveText("1편");
    await page.getByTestId("records-relevant").uncheck();
    await page.getByTestId("records-category").selectOption("none");
    await expect(page.getByTestId(`record-${small.id}`)).toBeVisible();
    await expect(page.getByTestId("records-count")).toHaveText("1편");

    // the sensitive switch can be changed afterwards and takes effect
    await page.goto(`/papers/${small.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("sensitive-toggle").check();
    await expect.poll(async () => (await (await request.get(`/api/papers/${small.id}`)).json()).paper.sensitive).toBe(true);
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("sensitive-notice")).toBeVisible();
    expect((await request.post(`/api/papers/${small.id}/analyze`)).status()).toBe(409);

    // deleting a category keeps the paper, uncategorised
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    page.once("dialog", (d) => void d.accept());
    await page.getByTestId("del-cat-협동 로봇").click();
    await expect(page.getByTestId("category-list")).not.toContainText("협동 로봇");
    const after = (await (await request.get(`/api/papers/${big.id}`)).json()).paper;
    expect(after.categoryId).toBeNull();

    // deleting a paper removes it and its files
    await page.goto(`/papers/${small.id}`);
    await page.waitForLoadState("networkidle");
    page.once("dialog", (d) => void d.accept());
    await page.getByTestId("delete-paper").click();
    await expect(page).toHaveURL(/\/papers$/);
    expect((await request.get(`/api/papers/${small.id}/pdf`)).status()).toBe(404);
    await expect(page.getByTestId("records-count")).toHaveText("1편");
  });

  test("settings: saves the model choice, shows the AI status and the egress log, and never asks for a key", async ({ page, request }) => {
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("ai-status")).toContainText("모의 모델");
    await page.getByTestId("model").fill("vendor/test-model");
    await page.getByTestId("years").selectOption("5");
    await page.getByTestId("save-settings").click();
    await expect(page.getByTestId("settings-msg")).toBeVisible();
    const saved = await (await request.get("/api/settings")).json();
    expect(saved).toMatchObject({ model: "vendor/test-model", trendYears: 5 });
    await expect(page.getByTestId("egress-table")).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.getByTestId("model").fill("bad model!");
    await page.getByTestId("save-settings").click();
    await expect(page.getByTestId("settings-error")).toBeVisible();
    await request.put("/api/settings", { data: { model: "", trendYears: 3 } });
  });
});
