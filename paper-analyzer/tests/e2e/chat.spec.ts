import { expect } from "@playwright/test";
import { fixture } from "./fixtures";
import { run, test } from "./helpers";

test.describe("floating chat (mock model)", () => {
  test.setTimeout(120_000);

  test("opens over the paper, answers with checked evidence, keeps the talk while open, and is off for sensitive papers", async ({ page, request }) => {
    const { id } = await run(page, fixture("hello.pdf"), {}, 60_000);
    await page.goto(`/papers/${id}`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("chat-panel")).toHaveCount(0);
    await page.getByTestId("chat-open").click();
    await expect(page.getByTestId("chat-panel")).toBeVisible();

    await page.getByTestId("chat-input").fill("이 논문은 무엇을 다루나요?");
    await page.getByTestId("chat-send").click();
    await expect(page.getByTestId("chat-msg-assistant")).toHaveAttribute("data-verification", "verified", { timeout: 30_000 });
    await expect(page.getByTestId("chat-msg-assistant")).toContainText("모의 답변");
    await expect(page.getByTestId("chat-msg-user")).toHaveCount(1);

    await page.getByTestId("chat-input").fill("없는내용 질문");
    await page.getByTestId("chat-input").press("Enter"); // Enter sends
    await expect(page.getByTestId("chat-msg-assistant")).toHaveCount(2, { timeout: 30_000 });
    await expect(page.getByTestId("chat-msg-assistant").nth(1)).toContainText("논문에 명시 없음");

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("chat-panel")).toHaveCount(0);
    await page.getByTestId("chat-open").click();
    await expect(page.getByTestId("chat-msg-user")).toHaveCount(2); // still there
    await page.getByTestId("chat-clear").click();
    await expect(page.getByTestId("chat-msg-user")).toHaveCount(0);

    // nothing about the paper left except through the mock door, and the log says so
    const log = (await (await request.get("/api/egress")).json()).rows as { paperId: string; allowed: boolean }[];
    expect(log.filter((r) => r.paperId === id).every((r) => r.allowed)).toBe(true);

    await request.patch(`/api/papers/${id}`, { data: { sensitive: true } });
    expect((await request.post(`/api/papers/${id}/chat`, { data: { question: "q", history: [] } })).status()).toBe(403);
    await page.reload();
    await page.getByTestId("chat-open").click();
    await expect(page.getByTestId("chat-disabled")).toBeVisible();
    await expect(page.getByTestId("chat-send")).toBeDisabled();
    expect((await request.post(`/api/papers/${id}/chat`, { data: { nope: 1 } })).status()).toBe(400);
  });
});
