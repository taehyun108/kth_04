export type JpegPage = { width: number; height: number; jpeg: Buffer };

/**
 * Builds a PDF whose pages are nothing but JPEG images, i.e. a "scanned" PDF with no text layer.
 * `dpi` is the resolution the images were rendered at; it sets the page size in points.
 */
export function buildJpegPdf(pages: JpegPage[], dpi: number): Buffer {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Buffer | string) => {
    const buf = typeof data === "string" ? Buffer.from(data, "latin1") : data;
    chunks.push(buf);
    length += buf.length;
  };
  const obj = (n: number, body: Buffer | string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    push(body);
    push("\nendobj\n");
  };
  const stream = (dict: string, data: Buffer | string) => {
    const buf = typeof data === "string" ? Buffer.from(data, "latin1") : data;
    return Buffer.concat([Buffer.from(`<< ${dict} /Length ${buf.length} >>\nstream\n`, "latin1"), buf, Buffer.from("\nendstream", "latin1")]);
  };

  // Object numbers: 1 = catalog, 2 = page tree, then three per page (page, content, image).
  const pageObj = (i: number) => 3 + i * 3;
  push("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  pages.forEach((p, i) => {
    const w = ((p.width * 72) / dpi).toFixed(2);
    const h = ((p.height * 72) / dpi).toFixed(2);
    obj(pageObj(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${pageObj(i) + 1} 0 R /Resources << /XObject << /Im0 ${pageObj(i) + 2} 0 R >> >> >>`);
    obj(pageObj(i) + 1, stream("", `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`));
    obj(
      pageObj(i) + 2,
      stream(`/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, p.jpeg),
    );
  });

  const objectCount = 2 + pages.length * 3;
  const xref = length;
  push(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= objectCount; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}
