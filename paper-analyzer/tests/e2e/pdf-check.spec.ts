import { expect, test } from "@playwright/test";
import path from "node:path";

test("pdf.js reads text from a PDF in the browser", async ({ page }) => {
  await page.goto("/dev/pdf-check");
  await page.getByTestId("file").setInputFiles(path.join(__dirname, "../../fixtures/hello.pdf"));
  await expect(page.getByTestId("status")).toHaveText("완료 (1쪽)");
  await expect(page.getByTestId("text")).toContainText("Hello Paper 123");
});
