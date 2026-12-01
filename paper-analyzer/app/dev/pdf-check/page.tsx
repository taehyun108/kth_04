"use client";

import { useState } from "react";

// Step 0 smoke check: proves pdfjs-dist 6.x bundles under Next 16 and can read a PDF in the browser.
// Replaced by the real upload flow in step 1.
export default function PdfCheck() {
  const [status, setStatus] = useState("대기 중");
  const [text, setText] = useState("");

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatus("읽는 중");
    try {
      // pdf.js touches browser globals at import time, so load it only in the browser.
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const page = await doc.getPage(1);
      const content = await page.getTextContent();
      setText(content.items.map((i) => ("str" in i ? i.str : "")).join(" "));
      setStatus(`완료 (${doc.numPages}쪽)`);
    } catch (err) {
      setStatus(`오류: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return (
    <main>
      <h1>PDF 읽기 확인</h1>
      <input type="file" accept="application/pdf" onChange={onFile} data-testid="file" />
      <p data-testid="status">{status}</p>
      <pre data-testid="text">{text}</pre>
    </main>
  );
}
