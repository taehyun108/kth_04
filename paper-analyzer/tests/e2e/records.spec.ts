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

    // categories form a tree; a whole route can be typed at once in the settings screen
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("new-category").fill("배터리 > 양극재 > 삼원계");
    await page.getByTestId("add-category").click();
    await expect(page.getByTestId("category-list")).toContainText("삼원계");
    await page.getByTestId("new-category").fill("신호 처리");
    await page.getByTestId("add-category").click();
    await expect(page.getByTestId("category-list")).toContainText("신호 처리");
    const cats = (await (await request.get("/api/categories")).json()).categories as { id: number; name: string; path: string }[];
    expect(cats.map((c) => c.path)).toEqual(["배터리", "배터리 › 양극재", "배터리 › 양극재 › 삼원계", "신호 처리"]);
    const idOf = (name: string) => cats.find((c) => c.name === name)!.id;

    // file the big paper under the most specific level
    await page.goto(`/papers/${big.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("category-select").selectOption({ label: "배터리 › 양극재 › 삼원계" });
    // the confirmation message is transient (the page refreshes), so check what was stored
    await expect.poll(async () => (await (await request.get(`/api/papers/${big.id}`)).json()).paper.categoryId).toBe(idOf("삼원계"));
    await page.getByTestId("relevant").check();
    await page.getByTestId("memo").fill("향후 연구에 꼭 참고");
    await page.getByTestId("memo").blur();
    await expect.poll(async () => (await (await request.get(`/api/papers/${big.id}`)).json()).note).toEqual({ relevant: true, memo: "향후 연구에 꼭 참고" });
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("relevant")).toBeChecked();
    await expect(page.getByTestId("memo")).toHaveValue("향후 연구에 꼭 참고");
    await expect(page.getByTestId("paper-category")).toHaveText("배터리 › 양극재 › 삼원계");

    // left pane: the tree opens on the paper's category; a parent shows the papers of everything below it
    await expect(page.getByTestId("sb-count")).toHaveText("1");
    await expect(page.getByTestId(`sb-paper-${big.id}`)).toBeVisible();
    await expect(page.getByTestId(`sb-paper-${big.id}`)).toContainText("내 연구와 관련");
    await page.getByTestId("cat-all").click();
    await expect(page.getByTestId("sb-count")).toHaveText("2");
    await page.getByTestId(`cat-node-${idOf("배터리")}`).click();
    await expect(page.getByTestId("sb-count")).toHaveText("1");
    await page.getByTestId(`cat-node-${idOf("신호 처리")}`).click();
    await expect(page.getByTestId("sb-count")).toHaveText("0");
    await page.getByTestId("cat-none").click();
    await expect(page.getByTestId(`sb-paper-${small.id}`)).toBeVisible();
    await expect(page.getByTestId("sb-count")).toHaveText("1");
    // collapsing a level hides what is below it
    await page.getByTestId(`cat-toggle-${idOf("양극재")}`).click();
    await expect(page.getByTestId(`cat-node-${idOf("삼원계")}`)).toHaveCount(0);
    await page.getByTestId(`cat-toggle-${idOf("양극재")}`).click();
    await expect(page.getByTestId(`cat-node-${idOf("삼원계")}`)).toBeVisible();

    // search looks through titles, memos and summaries; an empty box brings the category back
    await page.getByTestId("sb-q").fill("꼭 참고");
    await expect(page.getByTestId("sb-count")).toHaveText("1");
    await expect(page.getByTestId(`sb-paper-${big.id}`)).toBeVisible();
    await page.getByTestId("sb-q").fill("zzz-no-match");
    await expect(page.getByTestId("sb-count")).toHaveText("0");
    await page.getByTestId("sb-q").fill("");
    await expect(page.getByTestId("sb-list-head")).toContainText("미분류");

    // a category can be added from the left pane, under the chosen one
    await page.getByTestId("sb-open-add").click();
    await page.getByTestId("sb-new-cat").fill("음극재");
    await page.getByTestId("sb-new-cat-parent").selectOption(String(idOf("배터리")));
    await page.getByTestId("sb-add-cat").click();
    await expect.poll(async () => ((await (await request.get("/api/categories")).json()).categories as { path: string }[]).map((c) => c.path)).toContain("배터리 › 음극재");
    await expect(page.getByText("음극재", { exact: true })).toBeVisible();

    // the sensitive switch can be changed afterwards and takes effect
    await page.goto(`/papers/${small.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("sensitive-toggle").check();
    await expect.poll(async () => (await (await request.get(`/api/papers/${small.id}`)).json()).paper.sensitive).toBe(true);
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("sensitive-notice")).toBeVisible();
    expect((await request.post(`/api/papers/${small.id}/analyze`)).status()).toBe(409);

    // a category with sub-categories is not deleted; deleting a leaf keeps its papers, uncategorised
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    page.once("dialog", (d) => void d.accept());
    await page.getByTestId("del-cat-배터리").click();
    await expect(page.getByTestId("settings-error")).toContainText("하위 카테고리");
    await expect(page.getByTestId("category-list")).toContainText("양극재");
    page.once("dialog", (d) => void d.accept());
    await page.getByTestId("del-cat-삼원계").click();
    await expect(page.getByTestId("category-list")).not.toContainText("삼원계");
    expect((await (await request.get(`/api/papers/${big.id}`)).json()).paper.categoryId).toBeNull();

    // deleting a paper removes it and its files
    await page.goto(`/papers/${small.id}`);
    await page.waitForLoadState("networkidle");
    page.once("dialog", (d) => void d.accept());
    await page.getByTestId("delete-paper").click();
    await expect(page).toHaveURL(/\/papers$/);
    expect((await request.get(`/api/papers/${small.id}/pdf`)).status()).toBe(404);
    await expect(page.getByTestId("workspace-empty")).toContainText("논문 1편"); // the left pane and this page no longer count it
    await expect(page.getByTestId("cat-all")).toContainText("1");
  });

  test("settings: saves the model choice, shows the AI status and the egress log, and never asks for a key", async ({ page, request }) => {
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("ai-status")).toContainText("모의 모델");
    expect(await page.getByTestId("provider").inputValue()).toBe(""); // opening the screen does not pick a provider
    await page.getByTestId("model").fill("vendor/test-model");
    await page.getByTestId("years").selectOption("5");
    await page.getByTestId("save-settings").click();
    await expect(page.getByTestId("settings-msg")).toBeVisible();
    const saved = await (await request.get("/api/settings")).json();
    expect(saved).toMatchObject({ provider: "", model: "vendor/test-model", trendYears: 5 }); // saving did not switch the provider
    await expect(page.getByTestId("egress-table")).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.getByTestId("model").fill("bad model!");
    await page.getByTestId("save-settings").click();
    await expect(page.getByTestId("settings-error")).toBeVisible();
    await request.put("/api/settings", { data: { model: "", trendYears: 3 } });
  });
});
