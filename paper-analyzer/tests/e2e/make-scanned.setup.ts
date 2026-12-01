import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { buildJpegPdf } from "../helpers/jpegPdf";
import { fixture, hasFixture, SCANS } from "./fixtures";

const DPI = 200;

// Generates image-only PDFs ("scans") from pages of the downloaded papers, by rendering them with pdf.js in the
// browser. A slight blur and tilt make them a little harder than a perfect render.
for (const scan of SCANS) {
  test(`generate ${scan.out}`, async ({ page }) => {
    test.setTimeout(180_000);
    test.skip(existsSync(fixture(scan.out)), "already generated");
    test.skip(!hasFixture(scan.source), `${scan.source} not downloaded (npm run fetch:papers)`);

    const pdfBytes = readFileSync(fixture(scan.source));
    await page.route("**/__fixture.pdf", (route) => route.fulfill({ body: pdfBytes, contentType: "application/pdf" }));
    await page.goto("/");

    const rendered = await page.evaluate(
      async ({ pageNumbers, dpi }) => {
        // @ts-expect-error served by the dev server from public/vendor, not resolvable by TypeScript
        const pdfjs = await import(/* webpackIgnore: true */ "/vendor/pdfjs/pdf.min.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
        const data = new Uint8Array(await (await fetch("/__fixture.pdf")).arrayBuffer());
        const task = pdfjs.getDocument({
          data,
          cMapUrl: "/vendor/pdfjs/cmaps/",
          cMapPacked: true,
          standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
          wasmUrl: "/vendor/pdfjs/wasm/",
          verbosity: 0,
        });
        const doc = await task.promise;
        const out: { width: number; height: number; jpeg: string }[] = [];
        for (const n of pageNumbers) {
          const p = await doc.getPage(n);
          const vp = p.getViewport({ scale: dpi / 72 });
          const sharp = document.createElement("canvas");
          sharp.width = Math.ceil(vp.width);
          sharp.height = Math.ceil(vp.height);
          const sctx = sharp.getContext("2d")!;
          sctx.fillStyle = "#fff";
          sctx.fillRect(0, 0, sharp.width, sharp.height);
          await p.render({ canvas: sharp, viewport: vp }).promise;

          const scan = document.createElement("canvas");
          scan.width = sharp.width;
          scan.height = sharp.height;
          const ctx = scan.getContext("2d")!;
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, scan.width, scan.height);
          ctx.filter = "blur(0.6px) grayscale(1)";
          ctx.translate(scan.width / 2, scan.height / 2);
          ctx.rotate(((n % 2 === 0 ? 0.5 : -0.5) * Math.PI) / 180);
          ctx.translate(-scan.width / 2, -scan.height / 2);
          ctx.drawImage(sharp, 0, 0);
          out.push({ width: scan.width, height: scan.height, jpeg: scan.toDataURL("image/jpeg", 0.7).split(",")[1] });
        }
        await task.destroy();
        return out;
      },
      { pageNumbers: [...scan.pages], dpi: DPI },
    );

    expect(rendered).toHaveLength(scan.pages.length);
    const pdf = buildJpegPdf(
      rendered.map((r) => ({ width: r.width, height: r.height, jpeg: Buffer.from(r.jpeg, "base64") })),
      DPI,
    );
    writeFileSync(fixture(scan.out), pdf);
  });
}
